-- Pagamento por Pix manual (chave da empresa ou do motorista da van) com comprovante, e controle de inadimplência.
alter table public.companies add column pix_key text, add column pix_key_type text check (pix_key_type in ('cpf','cnpj','email','telefone','aleatoria')), add column pix_holder text;
alter table public.routes add column pix_key text, add column pix_key_type text check (pix_key_type in ('cpf','cnpj','email','telefone','aleatoria')), add column pix_holder text;

alter table public.invoices drop constraint invoices_status_check;
alter table public.invoices add constraint invoices_status_check check (status in ('pendente','em_analise','pago','vencido','cancelado','erro'));
alter table public.invoices
  add column route_id uuid references public.routes(id) on delete set null,
  add column pix_key text, add column pix_key_type text, add column pix_holder text,
  add column proof_path text, add column proof_at timestamptz,
  add column paid_method text check (paid_method in ('pix_asaas','pix_manual','dinheiro','outro')),
  add column review_note text, add column reviewed_by uuid;

-- Motorista da van também acompanha e confirma pagamentos dos seus alunos.
create policy "motorista vê cobranças da van" on public.invoices for select to authenticated
  using (route_id is not null and private.is_route_driver(route_id));

create or replace function private.can_manage_invoice(inv public.invoices) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_platform_admin() or private.is_company_owner(inv.company_id) or (inv.route_id is not null and private.is_route_driver(inv.route_id))
$$;

-- Gera as cobranças do mês sem gateway (Pix manual). Não duplica.
create or replace function public.generate_invoices(p_company uuid, p_month date)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare co record; m date := date_trunc('month', p_month)::date; due date; n int;
begin
  if not (private.is_platform_admin() or private.is_company_owner(p_company)) then raise exception 'Sem permissão'; end if;
  select * into co from public.companies where id = p_company;
  due := m + (coalesce(co.due_day, 10) - 1);
  if due < (now() at time zone 'America/Sao_Paulo')::date then due := (now() at time zone 'America/Sao_Paulo')::date + 3; end if;
  insert into public.invoices (company_id, student_id, route_id, guardian_id, student_name, guardian_name, guardian_phone, month, due_date, amount, fee_percent,
                               pix_key, pix_key_type, pix_holder)
  select s.company_id, s.id, s.route_id, g.id, s.name, g.name, g.phone, m, due, s.monthly_fee, 0,
         coalesce(r.pix_key, co.pix_key), case when r.pix_key is not null then r.pix_key_type else co.pix_key_type end, coalesce(r.pix_holder, co.pix_holder)
  from public.students s
  left join public.routes r on r.id = s.route_id
  left join lateral (select * from public.student_guardians x where x.student_id = s.id order by x.payer desc, x.subscriber desc limit 1) g on true
  where s.company_id = p_company and s.monthly_fee > 0
  on conflict (student_id, month) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Responsável anexa o comprovante (o arquivo vai para o storage em <invoice_id>/...).
create or replace function public.submit_proof(p_invoice uuid, p_path text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare inv public.invoices;
begin
  select * into inv from public.invoices where id = p_invoice;
  if inv.id is null or inv.student_id is null or not private.is_student_guardian(inv.student_id) then raise exception 'Sem permissão'; end if;
  if inv.status not in ('pendente','vencido','em_analise') then raise exception 'Esta mensalidade não está em aberto'; end if;
  if split_part(p_path, '/', 1) <> p_invoice::text then raise exception 'Arquivo inválido'; end if;
  update public.invoices set status = 'em_analise', proof_path = p_path, proof_at = now(), review_note = null, updated_at = now() where id = p_invoice;
end $$;

-- Empresa ou motorista confirma/recusa o comprovante, ou dá baixa manual (dinheiro etc.).
create or replace function public.review_invoice(p_invoice uuid, p_action text, p_note text default null)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare inv public.invoices; today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  select * into inv from public.invoices where id = p_invoice;
  if inv.id is null or not private.can_manage_invoice(inv) then raise exception 'Sem permissão'; end if;
  if p_action in ('aprovar','pix_manual','dinheiro','outro') then
    update public.invoices set status = 'pago', paid_at = now(), reviewed_by = auth.uid(), review_note = nullif(p_note, ''),
      paid_method = case when p_action = 'aprovar' then 'pix_manual' else p_action end, updated_at = now() where id = p_invoice;
  elsif p_action = 'recusar' then
    update public.invoices set status = case when inv.due_date < today then 'vencido' else 'pendente' end, reviewed_by = auth.uid(),
      review_note = coalesce(nullif(p_note, ''), 'Comprovante não confirmado'), updated_at = now() where id = p_invoice;
  elsif p_action = 'reabrir' then
    update public.invoices set status = case when inv.due_date < today then 'vencido' else 'pendente' end, paid_at = null, paid_method = null, updated_at = now() where id = p_invoice;
  else raise exception 'Ação inválida'; end if;
end $$;
revoke all on function public.generate_invoices(uuid, date), public.submit_proof(uuid, text), public.review_invoice(uuid, text, text) from public, anon;
grant execute on function public.generate_invoices(uuid, date), public.submit_proof(uuid, text), public.review_invoice(uuid, text, text) to authenticated;

-- Comprovantes: bucket privado. Pasta = id da cobrança.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comprovantes', 'comprovantes', false, 5242880, array['image/jpeg','image/png','image/webp','image/heic','application/pdf'])
on conflict (id) do nothing;

create or replace function private.proof_invoice(path text) returns public.invoices language sql stable security definer set search_path = '' as $$
  select i from public.invoices i where i.id::text = split_part(path, '/', 1)
$$;
create policy "responsável envia comprovante" on storage.objects for insert to authenticated
  with check (bucket_id = 'comprovantes' and (private.proof_invoice(name)).student_id is not null
              and private.is_student_guardian((private.proof_invoice(name)).student_id));
create policy "ver comprovante" on storage.objects for select to authenticated
  using (bucket_id = 'comprovantes' and (
    private.can_manage_invoice(private.proof_invoice(name))
    or ((private.proof_invoice(name)).student_id is not null and private.is_student_guardian((private.proof_invoice(name)).student_id))));
