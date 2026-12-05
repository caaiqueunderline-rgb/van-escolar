-- Motoristas viram cadastro da empresa; uma van pode ter vários motoristas, cada um em seus turnos.
create table public.drivers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null,
  email text not null check (email = lower(email)),
  phone text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, email)
);
create index on public.drivers (email);

create table public.route_drivers (
  route_id uuid not null references public.routes(id) on delete cascade,
  driver_id uuid not null references public.drivers(id) on delete cascade,
  periods text[] not null default '{manha,tarde,noite}'
    check (periods <@ array['manha','tarde','noite'] and cardinality(periods) > 0),
  primary key (route_id, driver_id)
);
create index on public.route_drivers (driver_id);

alter table public.trips add column driver_name text;

-- Leva os motoristas que estavam direto na rota para o cadastro novo.
insert into public.drivers (company_id, name, email)
select distinct on (company_id, lower(driver_email)) company_id, coalesce(nullif(driver_name, ''), driver_email), lower(driver_email)
from public.routes where driver_email is not null and driver_email <> ''
on conflict do nothing;
insert into public.route_drivers (route_id, driver_id)
select r.id, d.id from public.routes r join public.drivers d on d.company_id = r.company_id and d.email = lower(r.driver_email)
on conflict do nothing;
update public.trips t set driver_name = d.name
from public.routes r, public.drivers d
where r.id = t.route_id and d.company_id = r.company_id and d.email = lower(r.driver_email);

create or replace function private.is_route_driver(rid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.route_drivers rd join public.drivers d on d.id = rd.driver_id
    where rd.route_id = rid and d.active and d.email = public.my_email() and public.my_email() <> '')
$$;

drop policy "ver rotas" on public.routes;
create policy "ver rotas" on public.routes for select to authenticated
  using (private.is_company_owner(company_id) or private.is_route_driver(id) or private.is_route_guardian(id));


alter table public.drivers enable row level security;
alter table public.route_drivers enable row level security;
grant select, insert, update, delete on public.drivers, public.route_drivers to authenticated;
grant select on public.drivers, public.route_drivers to service_role;

create policy "empresa gerencia motoristas" on public.drivers for all to authenticated
  using (private.is_company_owner(company_id)) with check (private.is_company_owner(company_id));
create policy "motorista vê o próprio cadastro" on public.drivers for select to authenticated
  using (email = (select public.my_email()));
create policy "admin vê motoristas" on public.drivers for select to authenticated
  using (private.is_platform_admin());

create policy "empresa gerencia escala" on public.route_drivers for all to authenticated
  using (private.is_route_owner(route_id)) with check (private.is_route_owner(route_id)
    and exists (select 1 from public.drivers d join public.routes r on r.company_id = d.company_id
                where d.id = driver_id and r.id = route_id));
create policy "motorista vê a própria escala" on public.route_drivers for select to authenticated
  using (private.is_route_driver(route_id));
create policy "admin vê escala" on public.route_drivers for select to authenticated
  using (private.is_platform_admin());

-- Números da plataforma para o admin geral.
create or replace function public.platform_stats()
returns table (company_id uuid, vans int, drivers int, students int, schools int, guardians int, active_trips int)
language sql stable security definer set search_path = '' as $$
  select c.id,
    (select count(*)::int from public.routes r where r.company_id = c.id),
    (select count(*)::int from public.drivers d where d.company_id = c.id and d.active),
    (select count(*)::int from public.students s where s.company_id = c.id),
    (select count(*)::int from public.schools sc where sc.company_id = c.id),
    (select count(distinct g.email)::int from public.student_guardians g join public.students s on s.id = g.student_id where s.company_id = c.id),
    (select count(*)::int from public.trips t join public.routes r on r.id = t.route_id where r.company_id = c.id and t.status = 'active')
  from public.companies c
  where private.is_platform_admin()
$$;
revoke all on function public.platform_stats() from public, anon;
grant execute on function public.platform_stats() to authenticated;

-- Simulador: usa o primeiro motorista ativo da van e grava o nome dele na viagem.
create or replace function private.demo_build_and_start(p_route uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r record; drv uuid; dname text; tid uuid; stop jsonb; plat float8; plng float8; nlat float8; nlng float8;
  path jsonb; marks jsonb := '{}'::jsonb; steps int; i int;
begin
  if exists (select 1 from public.trips t where t.route_id = p_route and t.status = 'active'
             and not exists (select 1 from private.sim s where s.trip_id = t.id)) then return; end if;
  select * into r from public.routes where id = p_route;
  select u.id, d.name into drv, dname from public.route_drivers rd
    join public.drivers d on d.id = rd.driver_id and d.active
    join auth.users u on lower(u.email) = d.email
    where rd.route_id = p_route order by rd.periods @> '{manha}' desc, d.name limit 1;
  if drv is null or r.start_lat is null then return; end if;
  update public.trips set status = 'finished', ended_at = now() where route_id = p_route and status = 'active';
  insert into public.trips (route_id, driver_id, driver_name, direction, last_lat, last_lng, last_at)
    values (p_route, drv, dname, 'ida', r.start_lat, r.start_lng, now()) returning id into tid;
  insert into public.trip_events (trip_id, type, lat, lng) values (tid, 'started', r.start_lat, r.start_lng);
  plat := r.start_lat; plng := r.start_lng; path := jsonb_build_array(jsonb_build_array(plat, plng));
  for stop in select value from jsonb_array_elements(coalesce(r.plan_ida, '[]'::jsonb)) loop
    if stop->>'type' = 'pickup' then select lat, lng into nlat, nlng from public.students where id = (stop->>'student_id')::uuid;
    else select lat, lng into nlat, nlng from public.schools where id = (stop->>'school_id')::uuid; end if;
    if nlat is null then continue; end if;
    steps := greatest(1, ceil(private.km(plat, plng, nlat, nlng) * 1000 / 50)::int);
    for i in 1..steps loop
      path := path || jsonb_build_array(jsonb_build_array(plat + (nlat - plat) * i / steps, plng + (nlng - plng) * i / steps));
    end loop;
    marks := marks || jsonb_build_object((jsonb_array_length(path) - 1)::text, stop);
    plat := nlat; plng := nlng;
  end loop;
  insert into private.sim (trip_id, path, marks, wait) values (tid, path, marks, 2 + floor(random() * 6)::int);
end $$;
