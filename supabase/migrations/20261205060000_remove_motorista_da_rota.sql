-- Depois que o app passou a usar drivers/route_drivers, as colunas antigas saem.
alter table public.routes drop column if exists driver_email, drop column if exists driver_name, drop column if exists shift;
drop function if exists public.platform_stats();
