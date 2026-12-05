-- Avaliação mensal (NPS) do serviço da van pelos responsáveis assinantes.
create table public.van_reviews (
  id uuid primary key default gen_random_uuid(),
  route_id uuid not null references public.routes(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  student_id uuid references public.students(id) on delete set null,
  guardian_email text not null,
  month date not null,
  score int not null check (score between 0 and 10),
  comment text check (length(comment) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (route_id, guardian_email, month)
);
create index on public.van_reviews (route_id, month);
create index on public.van_reviews (company_id, month);
alter table public.van_reviews enable row level security;
grant select on public.van_reviews to authenticated;
grant select on public.van_reviews to service_role;
-- O responsável vê só as próprias avaliações. A empresa lê por company_reviews() (anônimo).
create policy "responsável vê as próprias avaliações" on public.van_reviews for select to authenticated
  using (guardian_email = (select public.my_email()));

create or replace function private.current_month() returns date language sql stable set search_path = '' as $$
  select date_trunc('month', now() at time zone 'America/Sao_Paulo')::date
$$;

-- NPS da van: últimos 3 meses (inclui o atual).
create or replace function private.route_nps(rid uuid, out nps int, out n int)
language sql stable security definer set search_path = '' as $$
  select case when count(*) = 0 then null
              else round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*))::int end,
         count(*)::int
  from public.van_reviews where route_id = rid and month >= (private.current_month() - interval '2 months')
$$;

create or replace function private.company_nps(cid uuid, out nps int, out n int)
language sql stable security definer set search_path = '' as $$
  select case when count(*) = 0 then null
              else round(100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*))::int end,
         count(*)::int
  from public.van_reviews where company_id = cid and month >= (private.current_month() - interval '2 months')
$$;

-- Responsável assinante avalia a van do filho no mês atual (pode trocar a nota dentro do mês).
create or replace function public.submit_review(p_student uuid, p_score int, p_comment text default null)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare st record;
begin
  if not private.is_student_guardian(p_student) then raise exception 'Sem permissão'; end if;
  if p_score is null or p_score not between 0 and 10 then raise exception 'Nota de 0 a 10'; end if;
  select s.route_id, s.company_id into st from public.students s where s.id = p_student;
  if st.route_id is null then raise exception 'Aluno sem van'; end if;
  insert into public.van_reviews (route_id, company_id, student_id, guardian_email, month, score, comment)
  values (st.route_id, st.company_id, p_student, public.my_email(), private.current_month(), p_score, nullif(left(trim(p_comment), 1000), ''))
  on conflict (route_id, guardian_email, month)
  do update set score = excluded.score, comment = excluded.comment, student_id = excluded.student_id, updated_at = now();
end $$;
revoke all on function public.submit_review(uuid, int, text) from public, anon;
grant execute on function public.submit_review(uuid, int, text) to authenticated;

-- NPS por van para a empresa (e admin).
create or replace function public.route_scores()
returns table (route_id uuid, company_id uuid, nps int, answers int, answers_month int, avg_score numeric)
language sql stable security definer set search_path = '' as $$
  select r.id, r.company_id, (private.route_nps(r.id)).nps, (private.route_nps(r.id)).n,
    (select count(*)::int from public.van_reviews v where v.route_id = r.id and v.month = private.current_month()),
    (select round(avg(v.score), 1) from public.van_reviews v where v.route_id = r.id and v.month >= private.current_month() - interval '2 months')
  from public.routes r
  where private.is_platform_admin() or private.is_company_owner(r.company_id)
$$;
revoke all on function public.route_scores() from public, anon;
grant execute on function public.route_scores() to authenticated;

-- Comentários recentes, sem identificar o responsável.
create or replace function public.company_reviews(p_limit int default 20)
returns table (route_id uuid, company_id uuid, month date, score int, comment text, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select v.route_id, v.company_id, v.month, v.score, v.comment, v.updated_at from public.van_reviews v
  where (private.is_platform_admin() or private.is_company_owner(v.company_id)) and v.comment is not null
  order by v.updated_at desc limit least(greatest(p_limit, 1), 100)
$$;
revoke all on function public.company_reviews(int) from public, anon;
grant execute on function public.company_reviews(int) to authenticated;

-- Busca pública com NPS da van.
drop function if exists public.find_vans(float8, float8, float8, float8);
create function public.find_vans(home_lat float8, home_lng float8, school_lat float8, school_lng float8)
returns table (route_id uuid, company_id uuid, company_name text, company_phone text, van_name text, school_name text,
               detour_km numeric, price_min numeric, price_avg numeric, price_max numeric, pickup_time text, entry_time text, riders int, nps int, nps_count int)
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
    select x.nps, x.n into nps, nps_count from private.route_nps(r.id) x;
    return next;
  end loop;
end $$;
revoke all on function public.find_vans(float8, float8, float8, float8) from public;
grant execute on function public.find_vans(float8, float8, float8, float8) to anon, authenticated;

-- Painel com NPS.
drop function if exists public.dashboard();
create function public.dashboard()
returns table (
  company_id uuid, company_name text, active boolean,
  vans int, drivers int, students int, schools int, guardians int, guardians_login int, guardians_push int,
  guardians_non_subscribers int, students_subscribed int,
  trips_today int, active_trips int, gps_stale int, boarded_today int, dropped_today int, absent_today int, absences_notified int,
  trips_7d int, vans_no_driver int, vans_no_plan int, vans_no_garage int, students_no_route int, students_no_school int,
  students_no_guardian int, students_no_location int, drivers_unassigned int, drivers_no_login int,
  fees_total numeric, fees_avg numeric, students_no_fee int, leads_new int, leads_total int,
  nps int, nps_answers int, reviews_month int
)
language sql stable security definer set search_path = '' as $$
  with today as (select (now() at time zone 'America/Sao_Paulo')::date d,
                        ((now() at time zone 'America/Sao_Paulo')::date::timestamp at time zone 'America/Sao_Paulo') t0),
  c as (select * from public.companies c where private.is_platform_admin() or c.owner_id = auth.uid()),
  g as (select distinct s.company_id, g.email from public.student_guardians g join public.students s on s.id = g.student_id where g.subscriber),
  ev as (select r.company_id, e.type, e.student_id from public.trip_events e join public.trips t on t.id = e.trip_id
         join public.routes r on r.id = t.route_id, today where e.created_at >= today.t0)
  select c.id, c.name, c.active,
    (select count(*)::int from public.routes r where r.company_id = c.id),
    (select count(*)::int from public.drivers d where d.company_id = c.id and d.active),
    (select count(*)::int from public.students s where s.company_id = c.id),
    (select count(*)::int from public.schools sc where sc.company_id = c.id),
    (select count(*)::int from g where g.company_id = c.id),
    (select count(*)::int from g where g.company_id = c.id and exists (select 1 from auth.users u where lower(u.email) = g.email)),
    (select count(*)::int from g where g.company_id = c.id and exists (select 1 from public.push_subscriptions p where lower(p.email) = g.email)),
    (select count(*)::int from public.student_guardians x join public.students s on s.id = x.student_id where s.company_id = c.id and not x.subscriber),
    (select count(*)::int from public.students s where s.company_id = c.id
       and exists (select 1 from public.student_guardians x where x.student_id = s.id and x.subscriber)),
    (select count(*)::int from public.trips t join public.routes r on r.id = t.route_id, today where r.company_id = c.id and t.started_at >= today.t0),
    (select count(*)::int from public.trips t join public.routes r on r.id = t.route_id where r.company_id = c.id and t.status = 'active'),
    (select count(*)::int from public.trips t join public.routes r on r.id = t.route_id where r.company_id = c.id and t.status = 'active'
       and (t.last_at is null or t.last_at < now() - interval '2 minutes')),
    (select count(distinct student_id)::int from ev where ev.company_id = c.id and ev.type = 'boarded'),
    (select count(distinct student_id)::int from ev where ev.company_id = c.id and ev.type = 'dropped'),
    (select count(distinct student_id)::int from ev where ev.company_id = c.id and ev.type = 'absent'),
    (select count(*)::int from public.absences a join public.students s on s.id = a.student_id, today where s.company_id = c.id and a.date = today.d),
    (select count(*)::int from public.trips t join public.routes r on r.id = t.route_id, today where r.company_id = c.id and t.started_at >= today.t0 - interval '6 days'),
    (select count(*)::int from public.routes r where r.company_id = c.id
       and not exists (select 1 from public.route_drivers rd join public.drivers d on d.id = rd.driver_id and d.active where rd.route_id = r.id)),
    (select count(*)::int from public.routes r where r.company_id = c.id and r.plan_ida is null and r.plan_volta is null
       and exists (select 1 from public.students s where s.route_id = r.id)),
    (select count(*)::int from public.routes r where r.company_id = c.id and r.start_lat is null),
    (select count(*)::int from public.students s where s.company_id = c.id and s.route_id is null),
    (select count(*)::int from public.students s where s.company_id = c.id and s.school_id is null),
    (select count(*)::int from public.students s where s.company_id = c.id and not exists (select 1 from public.student_guardians x where x.student_id = s.id)),
    (select count(*)::int from public.students s where s.company_id = c.id and s.lat is null),
    (select count(*)::int from public.drivers d where d.company_id = c.id and d.active and not exists (select 1 from public.route_drivers rd where rd.driver_id = d.id)),
    (select count(*)::int from public.drivers d where d.company_id = c.id and d.active and not exists (select 1 from auth.users u where lower(u.email) = d.email)),
    (select coalesce(sum(s.monthly_fee), 0) from public.students s where s.company_id = c.id),
    (select round(avg(s.monthly_fee), 2) from public.students s where s.company_id = c.id and s.monthly_fee is not null),
    (select count(*)::int from public.students s where s.company_id = c.id and s.monthly_fee is null),
    (select count(*)::int from public.leads l where l.company_id = c.id and l.status = 'novo'),
    (select count(*)::int from public.leads l where l.company_id = c.id),
    (private.company_nps(c.id)).nps,
    (private.company_nps(c.id)).n,
    (select count(*)::int from public.van_reviews v where v.company_id = c.id and v.month = private.current_month())
  from c order by c.name
$$;
revoke all on function public.dashboard() from public, anon;
grant execute on function public.dashboard() to authenticated;
