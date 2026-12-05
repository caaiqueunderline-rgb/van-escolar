-- Web Push (já aplicado no projeto). As chaves VAPID e o segredo do gatilho ficam em public.push_config,
-- que só o service_role lê. Para recriar em outro projeto, gere novas chaves VAPID e insira a linha id=1.

create extension if not exists pg_net with schema extensions;

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  email text not null default public.my_email(),
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index on public.push_subscriptions (email);
alter table public.push_subscriptions enable row level security;
create policy "vê as próprias" on public.push_subscriptions for select to authenticated using (user_id = (select auth.uid()));
create policy "cadastra a própria" on public.push_subscriptions for insert to authenticated
  with check (user_id = (select auth.uid()) and email = (select public.my_email()));
create policy "apaga a própria" on public.push_subscriptions for delete to authenticated using (user_id = (select auth.uid()));
grant select, insert, delete on public.push_subscriptions to authenticated;

create table public.push_config (
  id int primary key default 1 check (id = 1),
  vapid_public text not null,
  vapid_private text not null,
  vapid_subject text not null,
  hook_secret text not null,
  function_url text not null
);
alter table public.push_config enable row level security;
revoke all on public.push_config from anon, authenticated;

create table private.push_near_sent (
  trip_id uuid not null references public.trips(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  primary key (trip_id, student_id)
);

create or replace function private.call_push(payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare cfg record;
begin
  select function_url, hook_secret into cfg from public.push_config where id = 1;
  if cfg is null then return; end if;
  perform net.http_post(url := cfg.function_url, body := payload,
    headers := jsonb_build_object('Content-Type','application/json','x-push-secret', cfg.hook_secret));
end $$;

create or replace function private.on_trip_event() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.type <> 'finished' then
    perform private.call_push(jsonb_build_object('kind','event','id', new.id));
  end if;
  return new;
end $$;
create trigger trip_event_push after insert on public.trip_events for each row execute function private.on_trip_event();

create or replace function private.km(a_lat float8, a_lng float8, b_lat float8, b_lng float8) returns float8
language sql immutable set search_path = '' as $$
  select 2 * 6371 * asin(sqrt(power(sin(radians(b_lat - a_lat) / 2), 2) +
    cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2)))
$$;

create or replace function private.on_trip_move() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s record;
begin
  if new.status <> 'active' or new.last_lat is null then return new; end if;
  for s in
    select st.id from public.students st
    where st.route_id = new.route_id and st.lat is not null
      and private.km(new.last_lat, new.last_lng, st.lat, st.lng) < 0.8
      and not exists (select 1 from private.push_near_sent n where n.trip_id = new.id and n.student_id = st.id)
      and not exists (select 1 from public.absences a where a.student_id = st.id and a.date = (now() at time zone 'America/Sao_Paulo')::date)
      and (
        (new.direction = 'ida' and not exists (select 1 from public.trip_events e where e.trip_id = new.id and e.student_id = st.id))
        or (new.direction = 'volta'
            and exists (select 1 from public.trip_events e where e.trip_id = new.id and e.student_id = st.id and e.type = 'boarded')
            and not exists (select 1 from public.trip_events e where e.trip_id = new.id and e.student_id = st.id and e.type in ('dropped','absent')))
      )
  loop
    insert into private.push_near_sent (trip_id, student_id) values (new.id, s.id) on conflict do nothing;
    perform private.call_push(jsonb_build_object('kind','near','trip_id', new.id, 'student_id', s.id));
  end loop;
  return new;
end $$;
create trigger trip_move_push after update of last_lat, last_lng on public.trips for each row execute function private.on_trip_move();

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;
revoke execute on function private.call_push(jsonb), private.on_trip_event(), private.on_trip_move() from authenticated;

grant usage on schema public to service_role;
grant select on public.push_config, public.trip_events, public.trips, public.students, public.student_guardians, public.absences, public.routes, public.companies to service_role;
grant select, delete on public.push_subscriptions to service_role;
