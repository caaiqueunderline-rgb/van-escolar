-- Escolas por aluno e plano de paradas por rota (já aplicado no projeto).
create table public.schools (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null,
  address text,
  lat double precision,
  lng double precision,
  created_at timestamptz not null default now()
);
create index on public.schools (company_id);

alter table public.students add column school_id uuid references public.schools(id) on delete set null;
create index on public.students (school_id);

alter table public.routes
  add column start_address text,
  add column start_lat double precision,
  add column start_lng double precision,
  add column plan_ida jsonb,
  add column plan_volta jsonb;
alter table public.routes alter column school_name drop not null;

create or replace function private.can_see_school(sid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.students s
    where s.school_id = sid and (
      exists (select 1 from public.student_guardians g where g.student_id = s.id and g.email = public.my_email() and public.my_email() <> '')
      or exists (select 1 from public.routes r where r.id = s.route_id and r.driver_email = public.my_email() and public.my_email() <> '')
    )
  )
$$;
revoke execute on function private.can_see_school(uuid) from public, anon;
grant execute on function private.can_see_school(uuid) to authenticated;

alter table public.schools enable row level security;
create policy "ver escolas" on public.schools for select to authenticated
  using (private.is_company_owner(company_id) or private.can_see_school(id));
create policy "dono cria escola" on public.schools for insert to authenticated with check (private.is_company_owner(company_id));
create policy "dono edita escola" on public.schools for update to authenticated using (private.is_company_owner(company_id)) with check (private.is_company_owner(company_id));
create policy "dono apaga escola" on public.schools for delete to authenticated using (private.is_company_owner(company_id));
grant select, insert, update, delete on public.schools to authenticated;
grant select on public.schools to service_role;
