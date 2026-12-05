-- Responsável assinante acompanha a van pelo app (precisa de e-mail de login).
-- Não assinante fica só como contato da empresa: e-mail opcional e nenhum acesso.
alter table public.student_guardians
  add column subscriber boolean not null default true,
  alter column email drop not null;
alter table public.student_guardians
  add constraint guardian_subscriber_email check (not subscriber or (email is not null and email <> '')),
  add constraint guardian_identified check (coalesce(email, '') <> '' or coalesce(name, '') <> '' or coalesce(phone, '') <> '');

create or replace function private.is_student_guardian(sid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.student_guardians g
                 where g.student_id = sid and g.subscriber and g.email = public.my_email() and public.my_email() <> '')
$$;

create or replace function private.is_route_guardian(rid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.students s join public.student_guardians g on g.student_id = s.id
                 where s.route_id = rid and g.subscriber and g.email = public.my_email() and public.my_email() <> '')
$$;

create or replace function private.can_see_school(sid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.students s
    where s.school_id = sid and (private.is_student_guardian(s.id) or private.is_route_driver(s.route_id)))
$$;

drop policy "ver responsáveis" on public.student_guardians;
create policy "ver responsáveis" on public.student_guardians for select to authenticated
  using ((subscriber and email = (select public.my_email()))
         or private.is_company_owner(private.student_company(student_id))
         or private.is_route_driver(private.student_route(student_id)));

-- Painel: adesão à assinatura.
drop function if exists public.dashboard();
create function public.dashboard()
returns table (
  company_id uuid, company_name text, active boolean,
  vans int, drivers int, students int, schools int, guardians int, guardians_login int, guardians_push int,
  guardians_non_subscribers int, students_subscribed int,
  trips_today int, active_trips int, gps_stale int, boarded_today int, dropped_today int, absent_today int, absences_notified int,
  trips_7d int, vans_no_driver int, vans_no_plan int, vans_no_garage int, students_no_route int, students_no_school int,
  students_no_guardian int, students_no_location int, drivers_unassigned int, drivers_no_login int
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
    (select count(*)::int from public.drivers d where d.company_id = c.id and d.active and not exists (select 1 from auth.users u where lower(u.email) = d.email))
  from c order by c.name
$$;
revoke all on function public.dashboard() from public, anon;
grant execute on function public.dashboard() to authenticated;

-- Diz ao próprio usuário se ele está cadastrado como responsável sem assinatura (para a mensagem certa no login).
create or replace function public.guardian_without_subscription()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.my_email() <> ''
     and exists (select 1 from public.student_guardians g where g.email = public.my_email() and not g.subscriber)
     and not exists (select 1 from public.student_guardians g where g.email = public.my_email() and g.subscriber)
$$;
revoke all on function public.guardian_without_subscription() from public, anon;
grant execute on function public.guardian_without_subscription() to authenticated;
