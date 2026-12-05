-- Cobrança mensal por Pix (Asaas) com split: a plataforma retém a taxa e o resto vai para a subconta da empresa.
alter table public.platform_settings add column platform_fee_percent numeric(5,2) not null default 10 check (platform_fee_percent between 0 and 100);

alter table public.companies
  add column due_day int not null default 10 check (due_day between 1 and 28),
  add column cpf_cnpj text,
  add column asaas_account_id text,
  add column asaas_wallet_id text,
  add column asaas_status text;

alter table public.student_guardians
  add column cpf text check (cpf is null or cpf ~ '^\d{11}$'),
  add column payer boolean not null default false,
  add column asaas_customer_id text;

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  student_id uuid references public.students(id) on delete set null,
  guardian_id uuid references public.student_guardians(id) on delete set null,
  student_name text not null,
  guardian_name text,
  guardian_phone text,
  month date not null,
  due_date date not null,
  amount numeric(10,2) not null check (amount > 0),
  fee_percent numeric(5,2) not null,
  status text not null default 'pendente' check (status in ('pendente','pago','vencido','cancelado','erro')),
  error text,
  asaas_payment_id text unique,
  pix_payload text,
  pix_qr text,
  pix_expires_at timestamptz,
  paid_at timestamptz,
  net_value numeric(10,2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_id, month)
);
create index on public.invoices (company_id, month);
create index on public.invoices (status, due_date);
alter table public.invoices enable row level security;
grant select on public.invoices to authenticated;
grant select, insert, update on public.invoices to service_role;
grant select, update on public.companies, public.student_guardians, public.students, public.platform_settings to service_role;
create policy "empresa vê cobranças" on public.invoices for select to authenticated using (private.is_company_owner(company_id));
create policy "admin vê cobranças" on public.invoices for select to authenticated using (private.is_platform_admin());
create policy "responsável vê cobranças do filho" on public.invoices for select to authenticated
  using (student_id is not null and private.is_student_guardian(student_id));

-- Marca como vencidas as pendentes que passaram do vencimento (o Asaas também avisa por webhook).
create or replace function private.mark_overdue() returns void language sql security definer set search_path = '' as $$
  update public.invoices set status = 'vencido', updated_at = now()
  where status = 'pendente' and due_date < (now() at time zone 'America/Sao_Paulo')::date
$$;
select cron.schedule('invoices-overdue', '15 3 * * *', 'select private.mark_overdue()');

-- O dono só altera nome, telefone, responsável e dia de vencimento. Status, dono e dados do Asaas só o admin ou o servidor.
create or replace function private.guard_company_update() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if current_user in ('authenticated') and not private.is_platform_admin() then
    if new.active is distinct from old.active or new.owner_id is distinct from old.owner_id or new.owner_email is distinct from old.owner_email
       or new.asaas_account_id is distinct from old.asaas_account_id or new.asaas_wallet_id is distinct from old.asaas_wallet_id
       or new.asaas_status is distinct from old.asaas_status or new.cpf_cnpj is distinct from old.cpf_cnpj then
      raise exception 'Campo só pode ser alterado pelo administrador';
    end if;
  end if;
  return new;
end $$;
create trigger guard_company_update before update on public.companies for each row execute function private.guard_company_update();
alter function private.guard_company_update() security invoker; -- precisa ver o papel de quem chamou
alter publication supabase_realtime add table public.invoices;
