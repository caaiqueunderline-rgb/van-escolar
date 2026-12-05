-- Admin da plataforma: cria empresas e o login do dono (já aplicado no projeto).
create table public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.platform_admins enable row level security;
create policy "admin vê a si mesmo" on public.platform_admins for select to authenticated using (user_id = (select auth.uid()));
grant select on public.platform_admins to authenticated, service_role;

alter table public.companies add column owner_email text, add column owner_name text, add column phone text, add column active boolean not null default true;

create or replace function private.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid())
$$;
grant execute on function private.is_platform_admin() to authenticated;

drop policy "cria empresa" on public.companies;
drop policy "dono apaga" on public.companies;
create policy "admin vê empresas" on public.companies for select to authenticated using (private.is_platform_admin());
create policy "admin cria empresa" on public.companies for insert to authenticated with check (private.is_platform_admin());
create policy "admin edita empresa" on public.companies for update to authenticated using (private.is_platform_admin()) with check (private.is_platform_admin());
create policy "admin apaga empresa" on public.companies for delete to authenticated using (private.is_platform_admin());
grant select, insert, update on public.companies to service_role;

-- Para tornar alguém admin:
-- insert into public.platform_admins (user_id) select id from auth.users where email = 'EMAIL';
