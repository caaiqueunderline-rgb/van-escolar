-- Configurações da plataforma (uma linha só). Ticket médio da assinatura para o faturamento do painel.
create table public.platform_settings (
  id int primary key default 1 check (id = 1),
  subscription_price numeric(10,2) not null default 50 check (subscription_price >= 0),
  updated_at timestamptz not null default now()
);
insert into public.platform_settings (id) values (1);
alter table public.platform_settings enable row level security;
grant select, update on public.platform_settings to authenticated;
create policy "admin vê configurações" on public.platform_settings for select to authenticated using (private.is_platform_admin());
create policy "admin altera configurações" on public.platform_settings for update to authenticated
  using (private.is_platform_admin()) with check (private.is_platform_admin());
