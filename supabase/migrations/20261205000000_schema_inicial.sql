-- Estado do banco aplicado no projeto Supabase "Van" (jgwpcsttkfvjzzbvvkim).
-- Já foi aplicado: este arquivo serve de registro e para recriar o banco em outro projeto.

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.routes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null,
  shift text not null default 'ida' check (shift in ('ida','volta')), -- obsoleto: ver trips.direction
  school_name text not null,
  school_lat double precision,
  school_lng double precision,
  driver_name text,
  driver_email text check (driver_email is null or driver_email = lower(driver_email)),
  van_plate text,
  created_at timestamptz not null default now()
);
create index on public.routes (company_id);
create index on public.routes (driver_email);

create table public.students (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  route_id uuid references public.routes(id) on delete set null,
  name text not null,
  grade text,
  address text,
  lat double precision,
  lng double precision,
  stop_order int not null default 0,
  created_at timestamptz not null default now()
);
create index on public.students (company_id);
create index on public.students (route_id);

create table public.student_guardians (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  email text not null check (email = lower(email)),
  name text,
  phone text,
  unique (student_id, email)
);
create index on public.student_guardians (email);

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  route_id uuid not null references public.routes(id) on delete cascade,
  driver_id uuid not null default auth.uid() references auth.users(id),
  status text not null default 'active' check (status in ('active','finished')),
  direction text not null default 'ida' check (direction in ('ida','volta')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  last_lat double precision,
  last_lng double precision,
  last_at timestamptz
);
create index on public.trips (route_id, started_at desc);

create table public.trip_events (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  student_id uuid references public.students(id) on delete cascade,
  type text not null check (type in ('started','boarded','absent','dropped','finished')),
  lat double precision,
  lng double precision,
  created_at timestamptz not null default now()
);
create index on public.trip_events (trip_id, created_at);
create index on public.trip_events (student_id);

create table public.absences (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  date date not null,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  unique (student_id, date)
);

-- Funções auxiliares
create or replace function public.my_email() returns text
language sql stable set search_path = '' as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''))
$$;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.is_company_owner(cid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.companies c where c.id = cid and c.owner_id = auth.uid())
$$;
create or replace function private.is_route_driver(rid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.routes r where r.id = rid and r.driver_email = public.my_email() and public.my_email() <> '')
$$;
create or replace function private.is_route_owner(rid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.routes r join public.companies c on c.id = r.company_id where r.id = rid and c.owner_id = auth.uid())
$$;
create or replace function private.is_student_guardian(sid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.student_guardians g where g.student_id = sid and g.email = public.my_email() and public.my_email() <> '')
$$;
create or replace function private.is_route_guardian(rid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.students s join public.student_guardians g on g.student_id = s.id
                 where s.route_id = rid and g.email = public.my_email() and public.my_email() <> '')
$$;
create or replace function private.student_company(sid uuid) returns uuid
language sql stable security definer set search_path = '' as $$ select company_id from public.students where id = sid $$;
create or replace function private.student_route(sid uuid) returns uuid
language sql stable security definer set search_path = '' as $$ select route_id from public.students where id = sid $$;
create or replace function private.trip_route(tid uuid) returns uuid
language sql stable security definer set search_path = '' as $$ select route_id from public.trips where id = tid $$;

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;

-- Permissões de tabela (só usuários logados)
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.companies, public.routes, public.students, public.student_guardians, public.absences to authenticated;
grant select, insert, update on public.trips to authenticated;
grant select, insert on public.trip_events to authenticated;

-- RLS
alter table public.companies enable row level security;
alter table public.routes enable row level security;
alter table public.students enable row level security;
alter table public.student_guardians enable row level security;
alter table public.trips enable row level security;
alter table public.trip_events enable row level security;
alter table public.absences enable row level security;

create policy "dono vê sua empresa" on public.companies for select to authenticated using (owner_id = (select auth.uid()));
create policy "cria empresa" on public.companies for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "dono edita" on public.companies for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "dono apaga" on public.companies for delete to authenticated using (owner_id = (select auth.uid()));

create policy "ver rotas" on public.routes for select to authenticated
  using (private.is_company_owner(company_id) or driver_email = (select public.my_email()) or private.is_route_guardian(id));
create policy "dono cria rota" on public.routes for insert to authenticated with check (private.is_company_owner(company_id));
create policy "dono edita rota" on public.routes for update to authenticated using (private.is_company_owner(company_id)) with check (private.is_company_owner(company_id));
create policy "dono apaga rota" on public.routes for delete to authenticated using (private.is_company_owner(company_id));

create policy "ver alunos" on public.students for select to authenticated
  using (private.is_company_owner(company_id) or private.is_route_driver(route_id) or private.is_student_guardian(id));
create policy "dono cria aluno" on public.students for insert to authenticated with check (private.is_company_owner(company_id));
create policy "dono edita aluno" on public.students for update to authenticated using (private.is_company_owner(company_id)) with check (private.is_company_owner(company_id));
create policy "dono apaga aluno" on public.students for delete to authenticated using (private.is_company_owner(company_id));

create policy "ver responsáveis" on public.student_guardians for select to authenticated
  using (email = (select public.my_email()) or private.is_company_owner(private.student_company(student_id)) or private.is_route_driver(private.student_route(student_id)));
create policy "dono cria responsável" on public.student_guardians for insert to authenticated with check (private.is_company_owner(private.student_company(student_id)));
create policy "dono edita responsável" on public.student_guardians for update to authenticated using (private.is_company_owner(private.student_company(student_id))) with check (private.is_company_owner(private.student_company(student_id)));
create policy "dono apaga responsável" on public.student_guardians for delete to authenticated using (private.is_company_owner(private.student_company(student_id)));

create policy "ver viagens" on public.trips for select to authenticated
  using (private.is_route_owner(route_id) or private.is_route_driver(route_id) or private.is_route_guardian(route_id));
create policy "motorista inicia" on public.trips for insert to authenticated
  with check (driver_id = (select auth.uid()) and private.is_route_driver(route_id));
create policy "motorista atualiza" on public.trips for update to authenticated
  using (driver_id = (select auth.uid()) and private.is_route_driver(route_id))
  with check (driver_id = (select auth.uid()) and private.is_route_driver(route_id));

create policy "ver eventos" on public.trip_events for select to authenticated
  using (
    private.is_route_owner(private.trip_route(trip_id))
    or private.is_route_driver(private.trip_route(trip_id))
    or (private.is_route_guardian(private.trip_route(trip_id)) and (student_id is null or private.is_student_guardian(student_id)))
  );
create policy "motorista registra" on public.trip_events for insert to authenticated
  with check (
    private.is_route_driver(private.trip_route(trip_id))
    and (student_id is null or private.student_route(student_id) = private.trip_route(trip_id))
  );

create policy "ver ausências" on public.absences for select to authenticated
  using (private.is_student_guardian(student_id) or private.is_company_owner(private.student_company(student_id)) or private.is_route_driver(private.student_route(student_id)));
create policy "pais avisam" on public.absences for insert to authenticated
  with check (created_by = (select auth.uid()) and private.is_student_guardian(student_id));
create policy "pais desfazem" on public.absences for delete to authenticated
  using (private.is_student_guardian(student_id));

alter publication supabase_realtime add table public.trips, public.trip_events, public.absences;
