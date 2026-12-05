-- Leitura de frota pelo admin + cenário de apresentação e simulador de vans.
-- (Registro do que foi aplicado no projeto.)

create policy "admin vê rotas" on public.routes for select to authenticated using (private.is_platform_admin());
create policy "admin vê alunos" on public.students for select to authenticated using (private.is_platform_admin());
create policy "admin vê escolas" on public.schools for select to authenticated using (private.is_platform_admin());
create policy "admin vê viagens" on public.trips for select to authenticated using (private.is_platform_admin());

-- Cria login de demonstração (senha 123456) se ainda não existir.
create or replace function private.demo_user(p_email text, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  select id into uid from auth.users where email = p_email;
  if uid is not null then return uid; end if;
  uid := gen_random_uuid();
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', p_email,
    extensions.crypt('123456', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}',
    jsonb_build_object('name', p_name), now(), now(), '', '', '', '');
  insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), uid::text, uid, jsonb_build_object('sub', uid::text, 'email', p_email, 'email_verified', true), 'email', now(), now(), now());
  return uid;
end $$;

-- Plano guloso (vizinho mais próximo) respeitando a regra das escolas; usado para semear o cenário.
create or replace function private.greedy_plan(p_route uuid, p_dir text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  cur_lat float8; cur_lng float8; plan jsonb := '[]'::jsonb; best record;
  done_students uuid[] := '{}'; done_schools uuid[] := '{}';
begin
  select start_lat, start_lng into cur_lat, cur_lng from public.routes where id = p_route;
  loop
    select * into best from (
      select 'pickup' t, s.id, s.lat, s.lng from public.students s
       where s.route_id = p_route and not s.id = any(done_students)
         and (p_dir = 'ida' or s.school_id = any(done_schools))
      union all
      select 'school', sc.id, sc.lat, sc.lng from public.schools sc
       where sc.id in (select school_id from public.students where route_id = p_route) and not sc.id = any(done_schools)
         and (p_dir = 'volta' or not exists (select 1 from public.students s2 where s2.route_id = p_route and s2.school_id = sc.id and not s2.id = any(done_students)))
    ) c order by private.km(cur_lat, cur_lng, c.lat, c.lng) limit 1;
    exit when best is null;
    if best.t = 'pickup' then plan := plan || jsonb_build_object('type','pickup','student_id',best.id); done_students := done_students || best.id;
    else plan := plan || jsonb_build_object('type','school','school_id',best.id); done_schools := done_schools || best.id; end if;
    cur_lat := best.lat; cur_lng := best.lng;
  end loop;
  return plan;
end $$;

-- Simulador: cada viagem simulada anda ~50 m por tick seguindo o plano de ida.
create table if not exists private.sim (
  trip_id uuid primary key, path jsonb, marks jsonb, idx int default 0, wait int default 0
);

create or replace function private.demo_build_and_start(p_route uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r record; drv uuid; tid uuid; stop jsonb; plat float8; plng float8; nlat float8; nlng float8;
  path jsonb; marks jsonb := '{}'::jsonb; steps int; i int;
begin
  -- Nunca mexe numa viagem real em andamento.
  if exists (select 1 from public.trips t where t.route_id = p_route and t.status = 'active'
             and not exists (select 1 from private.sim s where s.trip_id = t.id)) then return; end if;
  select * into r from public.routes where id = p_route;
  select id into drv from auth.users where email = r.driver_email;
  if drv is null or r.start_lat is null then return; end if;
  update public.trips set status = 'finished', ended_at = now() where route_id = p_route and status = 'active';
  insert into public.trips (route_id, driver_id, direction, last_lat, last_lng, last_at)
    values (p_route, drv, 'ida', r.start_lat, r.start_lng, now()) returning id into tid;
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

create or replace function private.demo_tick()
returns void language plpgsql security definer set search_path = '' as $$
declare s record; p jsonb; stop jsonb; k record;
begin
  for s in select * from private.sim for update loop
    if s.wait > 0 then update private.sim set wait = wait - 1 where trip_id = s.trip_id; continue; end if;
    if s.idx + 1 >= jsonb_array_length(s.path) then
      insert into public.trip_events (trip_id, type) values (s.trip_id, 'finished');
      update public.trips set status = 'finished', ended_at = now() where id = s.trip_id;
      delete from private.sim where trip_id = s.trip_id;
      continue;
    end if;
    p := s.path -> (s.idx + 1);
    update public.trips set last_lat = (p->>0)::float8, last_lng = (p->>1)::float8, last_at = now() where id = s.trip_id;
    update private.sim set idx = idx + 1 where trip_id = s.trip_id;
    stop := s.marks -> (s.idx + 1)::text;
    if stop is not null then
      if stop->>'type' = 'pickup' then
        if not exists (select 1 from public.absences a where a.student_id = (stop->>'student_id')::uuid
                       and a.date = (now() at time zone 'America/Sao_Paulo')::date) then
          insert into public.trip_events (trip_id, student_id, type, lat, lng)
            values (s.trip_id, (stop->>'student_id')::uuid, case when random() < 0.08 then 'absent' else 'boarded' end, (p->>0)::float8, (p->>1)::float8);
          update private.sim set wait = 3 where trip_id = s.trip_id;
        end if;
      else
        for k in
          select e.student_id from public.trip_events e join public.students st on st.id = e.student_id
          where e.trip_id = s.trip_id and st.school_id = (stop->>'school_id')::uuid
          group by e.student_id having bool_or(e.type = 'boarded') and not bool_or(e.type in ('dropped','absent'))
        loop
          insert into public.trip_events (trip_id, student_id, type, lat, lng) values (s.trip_id, k.student_id, 'dropped', (p->>0)::float8, (p->>1)::float8);
        end loop;
        update private.sim set wait = 4 where trip_id = s.trip_id;
      end if;
    end if;
  end loop;
end $$;

create or replace function public.demo_start() returns int
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  if not private.is_platform_admin() then raise exception 'Sem permissão'; end if;
  delete from private.sim;
  for r in select rt.id from public.routes rt join public.companies c on c.id = rt.company_id
           where c.name in ('Transporte Escolar Sol','Van Amiga Transportes') loop
    perform private.demo_build_and_start(r.id); n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.demo_stop() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then raise exception 'Sem permissão'; end if;
  update public.trips set status = 'finished', ended_at = now() where id in (select trip_id from private.sim);
  delete from private.sim;
end $$;

create or replace function public.demo_running() returns int
language sql security definer set search_path = '' as $$
  select case when private.is_platform_admin() then (select count(*)::int from private.sim) else 0 end
$$;

revoke all on function public.demo_start(), public.demo_stop(), public.demo_running() from public, anon;
grant execute on function public.demo_start(), public.demo_stop(), public.demo_running() to authenticated;

select cron.schedule('demo-tick', '3 seconds', 'select private.demo_tick()');
