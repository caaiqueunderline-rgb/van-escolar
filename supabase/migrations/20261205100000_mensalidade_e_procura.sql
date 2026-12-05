-- Mensalidade por aluno, horário das escolas, busca pública de vans e pedidos de interesse (leads).
alter table public.students add column monthly_fee numeric(10,2) check (monthly_fee is null or monthly_fee >= 0);
alter table public.schools add column entry_time time, add column exit_time time;

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  company_id uuid not null references public.companies(id) on delete cascade,
  route_id uuid references public.routes(id) on delete set null,
  guardian_name text not null,
  phone text not null,
  email text,
  student_name text not null,
  grade text,
  home_address text,
  home_lat float8 not null,
  home_lng float8 not null,
  school_name text,
  school_lat float8 not null,
  school_lng float8 not null,
  est_pickup text,
  quoted_price numeric(10,2),
  status text not null default 'novo' check (status in ('novo','contatado','matriculado','descartado'))
);
create index on public.leads (company_id, status);
alter table public.leads enable row level security;
grant select, update, delete on public.leads to authenticated;
grant select on public.leads to service_role;
create policy "empresa vê interessados" on public.leads for select to authenticated using (private.is_company_owner(company_id));
create policy "empresa atualiza interessados" on public.leads for update to authenticated
  using (private.is_company_owner(company_id)) with check (private.is_company_owner(company_id));
create policy "empresa apaga interessados" on public.leads for delete to authenticated using (private.is_company_owner(company_id));
create policy "admin vê interessados" on public.leads for select to authenticated using (private.is_platform_admin());

-- Busca pública: vans que levam à escola informada e passam perto da casa.
-- Devolve só dados agregados (nunca endereço de aluno): preço mín/médio/máx e horário estimado de busca.
create or replace function public.find_vans(home_lat float8, home_lng float8, school_lat float8, school_lng float8)
returns table (route_id uuid, company_id uuid, company_name text, company_phone text, van_name text, school_name text,
               detour_km numeric, price_min numeric, price_avg numeric, price_max numeric, pickup_time text, entry_time text, riders int)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  vlat float8; vlng float8;
  r record; stop jsonb; i int; k int; n int;
  lats float8[]; lngs float8[]; kinds text[];
  sch record; sidx int; best_i int; best_d float8; d float8; mins float8; entry time;
begin
  if home_lat is null or school_lat is null then return; end if;
  for r in select rt.*, c.name cname, c.phone cphone from public.routes rt join public.companies c on c.id = rt.company_id
           where c.active and rt.plan_ida is not null and rt.start_lat is not null loop
    -- Escola da rota perto da escola pedida (até 1,5 km).
    select sc.* into sch from public.schools sc
      where sc.id in (select (x->>'school_id')::uuid from jsonb_array_elements(r.plan_ida) x where x->>'type' = 'school')
        and sc.lat is not null and private.km(sc.lat, sc.lng, school_lat, school_lng) <= 1.5
      order by private.km(sc.lat, sc.lng, school_lat, school_lng) limit 1;
    continue when sch.id is null;
    -- Pontos da ida: garagem + paradas.
    lats := array[r.start_lat]; lngs := array[r.start_lng]; kinds := array['garage']; sidx := null;
    for stop in select value from jsonb_array_elements(r.plan_ida) loop
      vlat := null; vlng := null;
      if stop->>'type' = 'pickup' then
        select s.lat, s.lng into vlat, vlng from public.students s where s.id = (stop->>'student_id')::uuid;
      else
        select s.lat, s.lng into vlat, vlng from public.schools s where s.id = (stop->>'school_id')::uuid;
      end if;
      continue when vlat is null;
      lats := lats || vlat; lngs := lngs || vlng; kinds := kinds || (stop->>'type');
      if stop->>'type' = 'school' and (stop->>'school_id')::uuid = sch.id then sidx := array_length(kinds, 1); end if;
    end loop;
    continue when sidx is null;
    -- Melhor ponto para encaixar a casa antes de chegar à escola.
    best_d := null;
    for i in 1..sidx - 1 loop
      d := private.km(lats[i], lngs[i], home_lat, home_lng) + private.km(home_lat, home_lng, lats[i+1], lngs[i+1])
           - private.km(lats[i], lngs[i], lats[i+1], lngs[i+1]);
      if best_d is null or d < best_d then best_d := d; best_i := i; end if;
    end loop;
    continue when best_d is null or best_d > 4;
    -- Tempo da casa até a escola seguindo a rota (fator de via 1,35, 25 km/h, 1,5 min por parada).
    mins := private.km(home_lat, home_lng, lats[best_i+1], lngs[best_i+1]);
    n := 0;
    for k in best_i + 1 .. sidx - 1 loop
      mins := mins + private.km(lats[k], lngs[k], lats[k+1], lngs[k+1]);
      if kinds[k] = 'pickup' then n := n + 1; end if;
    end loop;
    mins := mins * 1.35 / 25 * 60 + n * 1.5 + 1.5;
    entry := coalesce(sch.entry_time, time '07:00');
    route_id := r.id; company_id := r.company_id; company_name := r.cname; company_phone := r.cphone;
    van_name := r.name; school_name := sch.name; detour_km := round(best_d::numeric, 1);
    entry_time := to_char(entry, 'HH24:MI');
    pickup_time := to_char(entry - interval '10 minutes' - make_interval(mins => ceil(mins)::int), 'HH24:MI');
    select min(s.monthly_fee), round(avg(s.monthly_fee), 2), max(s.monthly_fee), count(*)::int
      into price_min, price_avg, price_max, riders
      from public.students s where s.route_id = r.id;
    return next;
  end loop;
end $$;
revoke all on function public.find_vans(float8, float8, float8, float8) from public;
grant execute on function public.find_vans(float8, float8, float8, float8) to anon, authenticated;

-- Pedido de interesse, aberto ao público (sem login).
create or replace function public.submit_lead(p jsonb)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare rid uuid := nullif(p->>'route_id', '')::uuid; cid uuid; lid uuid;
begin
  select rt.company_id into cid from public.routes rt join public.companies c on c.id = rt.company_id where rt.id = rid and c.active;
  if cid is null then raise exception 'Van não encontrada'; end if;
  if length(coalesce(p->>'guardian_name', '')) not between 2 and 120 or length(coalesce(p->>'student_name', '')) not between 2 and 120
     or length(regexp_replace(coalesce(p->>'phone', ''), '\D', '', 'g')) not between 10 and 13 then
    raise exception 'Preencha nome, telefone com DDD e nome do aluno';
  end if;
  if coalesce(p->>'email', '') <> '' and (p->>'email') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'E-mail inválido'; end if;
  -- Evita repetição: mesmo telefone na mesma van em 24 h.
  if exists (select 1 from public.leads l where l.route_id = rid and l.phone = p->>'phone' and l.created_at > now() - interval '1 day') then
    raise exception 'Você já mandou interesse nesta van hoje';
  end if;
  insert into public.leads (company_id, route_id, guardian_name, phone, email, student_name, grade, home_address, home_lat, home_lng,
                            school_name, school_lat, school_lng, est_pickup, quoted_price)
  values (cid, rid, left(p->>'guardian_name', 120), left(p->>'phone', 30), nullif(lower(trim(p->>'email')), ''), left(p->>'student_name', 120),
          nullif(left(p->>'grade', 60), ''), left(p->>'home_address', 300), (p->>'home_lat')::float8, (p->>'home_lng')::float8,
          left(p->>'school_name', 200), (p->>'school_lat')::float8, (p->>'school_lng')::float8, left(p->>'est_pickup', 10),
          nullif(p->>'quoted_price', '')::numeric)
  returning id into lid;
  return lid;
end $$;
revoke all on function public.submit_lead(jsonb) from public;
grant execute on function public.submit_lead(jsonb) to anon, authenticated;
