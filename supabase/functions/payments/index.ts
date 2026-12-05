// Cobranças Pix pelo Asaas com split (a plataforma retém a taxa; o resto vai para a subconta da empresa).
// Segredos (Supabase → Edge Functions → Secrets): ASAAS_API_KEY, ASAAS_ENV ('production' ou sandbox), ASAAS_WEBHOOK_TOKEN.
import { createClient } from 'npm:@supabase/supabase-js@2';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const KEY = Deno.env.get('ASAAS_API_KEY') ?? '';
const PROD = Deno.env.get('ASAAS_ENV') === 'production';
const BASE = PROD ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3';
const HOOK = Deno.env.get('ASAAS_WEBHOOK_TOKEN') ?? '';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '');

async function asaas(path: string, init: RequestInit = {}) {
  if (!KEY) throw new Error('Pagamentos ainda não configurados: falta a chave do Asaas (ASAAS_API_KEY).');
  const r = await fetch(BASE + path, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'van-escolar', access_token: KEY, ...(init.headers ?? {}) }
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body?.errors?.[0]?.description ?? `Asaas respondeu ${r.status}`);
  return body;
}

function spDate(d = new Date()) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d); }

async function canManage(userId: string, companyId: string) {
  const { data: a } = await db.from('platform_admins').select('user_id').eq('user_id', userId).maybeSingle();
  if (a) return true;
  const { data: c } = await db.from('companies').select('owner_id').eq('id', companyId).maybeSingle();
  return c?.owner_id === userId;
}

async function refreshPix(inv: any) {
  const q = await asaas(`/payments/${inv.asaas_payment_id}/pixQrCode`);
  const upd = { pix_payload: q.payload, pix_qr: q.encodedImage, pix_expires_at: q.expirationDate ? new Date(q.expirationDate.replace(' ', 'T') + '-03:00').toISOString() : null, updated_at: new Date().toISOString() };
  await db.from('invoices').update(upd).eq('id', inv.id);
  return { ...inv, ...upd };
}

async function ensureCustomer(g: any) {
  if (g.asaas_customer_id) return g.asaas_customer_id;
  const c = await asaas('/customers', { method: 'POST', body: JSON.stringify({
    name: g.name ?? 'Responsável', cpfCnpj: g.cpf, email: g.email ?? undefined, mobilePhone: digits(g.phone) || undefined,
    externalReference: g.id, notificationDisabled: true
  }) });
  await db.from('student_guardians').update({ asaas_customer_id: c.id }).eq('id', g.id);
  return c.id;
}

async function generate(companyId: string, month: string) {
  const { data: co } = await db.from('companies').select('*').eq('id', companyId).single();
  if (!co?.asaas_wallet_id) throw new Error('A empresa ainda não tem conta de recebimento no Asaas. Cadastre em Mensalidades → Conta de recebimento.');
  const { data: cfg } = await db.from('platform_settings').select('platform_fee_percent').eq('id', 1).single();
  const fee = Number(cfg?.platform_fee_percent ?? 10);
  const monthStart = `${month}-01`;
  const [y, m] = month.split('-').map(Number);
  let due = `${month}-${String(co.due_day ?? 10).padStart(2, '0')}`;
  const today = spDate();
  if (due < today) { const d = new Date(); d.setDate(d.getDate() + 3); due = spDate(d); }
  const label = new Date(y, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });

  const { data: students } = await db.from('students').select('id, name, monthly_fee, route_id, student_guardians(*)').eq('company_id', companyId).gt('monthly_fee', 0);
  const { data: existing } = await db.from('invoices').select('*').eq('company_id', companyId).eq('month', monthStart);
  const out = { created: 0, skipped: 0, errors: 0 };
  for (const s of students ?? []) {
    const prev = (existing ?? []).find((i) => i.student_id === s.id);
    if (prev && prev.status !== 'erro') { out.skipped++; continue; }
    const gs = (s.student_guardians ?? []) as any[];
    const g = gs.find((x) => x.payer && x.cpf) ?? gs.find((x) => x.cpf) ?? gs.find((x) => x.payer) ?? gs[0];
    const base = { company_id: companyId, student_id: s.id, route_id: s.route_id ?? null, paid_method: null, guardian_id: g?.id ?? null, student_name: s.name, guardian_name: g?.name ?? null,
      guardian_phone: g?.phone ?? null, month: monthStart, due_date: due, amount: s.monthly_fee, fee_percent: fee, updated_at: new Date().toISOString() };
    const { data: inv } = await db.from('invoices').upsert({ ...base, status: 'pendente', error: null }, { onConflict: 'student_id,month' }).select().single();
    try {
      if (!g?.cpf) throw new Error('Responsável financeiro sem CPF');
      const customer = await ensureCustomer(g);
      const p = await asaas('/payments', { method: 'POST', body: JSON.stringify({
        customer, billingType: 'PIX', value: Number(s.monthly_fee), dueDate: due,
        description: `Van escolar – ${s.name} – ${label}`, externalReference: inv.id,
        split: fee < 100 ? [{ walletId: co.asaas_wallet_id, percentualValue: Number((100 - fee).toFixed(2)) }] : undefined
      }) });
      await db.from('invoices').update({ asaas_payment_id: p.id }).eq('id', inv.id);
      await refreshPix({ ...inv, asaas_payment_id: p.id });
      out.created++;
    } catch (e) {
      await db.from('invoices').update({ status: 'erro', error: (e as Error).message }).eq('id', inv.id);
      out.errors++;
      if ((e as Error).message.includes('ASAAS_API_KEY')) throw e;
    }
  }
  return out;
}

async function webhook(req: Request) {
  if (!HOOK || req.headers.get('asaas-access-token') !== HOOK) return new Response('forbidden', { status: 403 });
  const ev = await req.json();
  const p = ev?.payment;
  if (!p?.id) return json({ ok: true });
  const map: Record<string, string> = {
    PAYMENT_RECEIVED: 'pago', PAYMENT_CONFIRMED: 'pago', PAYMENT_RECEIVED_IN_CASH: 'pago',
    PAYMENT_OVERDUE: 'vencido', PAYMENT_DELETED: 'cancelado', PAYMENT_REFUNDED: 'cancelado', PAYMENT_RESTORED: 'pendente'
  };
  const status = map[ev.event];
  if (status) {
    await db.from('invoices').update({
      status, updated_at: new Date().toISOString(),
      ...(status === 'pago' ? { paid_method: 'pix_asaas', paid_at: p.clientPaymentDate || p.paymentDate ? new Date(p.clientPaymentDate ?? p.paymentDate).toISOString() : new Date().toISOString(), net_value: p.netValue ?? null } : {})
    }).eq('asaas_payment_id', p.id);
  }
  return json({ ok: true });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    if (req.headers.get('asaas-access-token') !== null) return await webhook(req);
    const token = (req.headers.get('Authorization') ?? '').replace('Bearer ', '');
    const { data: who } = await db.auth.getUser(token);
    if (!who?.user) return json({ error: 'Faça login novamente.' }, 401);
    const uid = who.user.id;
    const p = await req.json();

    if (p.action === 'status') return json({ configured: !!KEY, env: PROD ? 'produção' : 'testes (sandbox)', webhook: !!HOOK });

    if (p.action === 'create_subaccount') {
      if (!(await canManage(uid, p.company_id))) return json({ error: 'Sem permissão.' }, 403);
      const doc = digits(p.cpfCnpj);
      if (doc.length !== 11 && doc.length !== 14) return json({ error: 'CPF ou CNPJ inválido.' }, 400);
      const acc = await asaas('/accounts', { method: 'POST', body: JSON.stringify({
        name: p.name, email: p.email, cpfCnpj: doc, birthDate: doc.length === 11 ? p.birthDate : undefined,
        companyType: doc.length === 14 ? (p.companyType || 'LIMITED') : undefined,
        mobilePhone: digits(p.mobilePhone), incomeValue: Number(p.incomeValue) || 10000,
        address: p.address, addressNumber: p.addressNumber, complement: p.complement || undefined,
        province: p.province, postalCode: digits(p.postalCode)
      }) });
      await db.from('companies').update({ asaas_account_id: acc.id, asaas_wallet_id: acc.walletId, asaas_status: 'em análise', cpf_cnpj: doc }).eq('id', p.company_id);
      return json({ ok: true, walletId: acc.walletId });
    }

    if (p.action === 'generate') {
      if (!(await canManage(uid, p.company_id))) return json({ error: 'Sem permissão.' }, 403);
      if (!/^\d{4}-\d{2}$/.test(p.month ?? '')) return json({ error: 'Mês inválido.' }, 400);
      return json(await generate(p.company_id, p.month));
    }

    if (p.action === 'pix' || p.action === 'cancel') {
      const { data: inv } = await db.from('invoices').select('*').eq('id', p.invoice_id).single();
      if (!inv) return json({ error: 'Cobrança não encontrada.' }, 404);
      const manager = await canManage(uid, inv.company_id);
      if (p.action === 'cancel') {
        if (!manager) return json({ error: 'Sem permissão.' }, 403);
        if (inv.asaas_payment_id) await asaas(`/payments/${inv.asaas_payment_id}`, { method: 'DELETE' });
        await db.from('invoices').update({ status: 'cancelado', updated_at: new Date().toISOString() }).eq('id', inv.id);
        return json({ ok: true });
      }
      if (!manager) {
        const email = (who.user.email ?? '').toLowerCase();
        const { data: g } = await db.from('student_guardians').select('id').eq('student_id', inv.student_id).eq('email', email).eq('subscriber', true).limit(1);
        if (!g?.length) return json({ error: 'Sem permissão.' }, 403);
      }
      if (!inv.asaas_payment_id) return json({ error: inv.error ?? 'Cobrança ainda não gerada.' }, 400);
      const fresh = !inv.pix_payload || (inv.pix_expires_at && new Date(inv.pix_expires_at) < new Date()) ? await refreshPix(inv) : inv;
      return json({ payload: fresh.pix_payload, qr: fresh.pix_qr, expires_at: fresh.pix_expires_at });
    }
    return json({ error: 'Ação inválida.' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message ?? 'Erro.' }, 500);
  }
});
