import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabase';
import { payments } from '../api';
import { KEY_TYPES, pixCode } from '../pix';
import type { Invoice, InvoiceStatus, PixInfo, PixKeyType, Route } from '../types';

export const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const dmy = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
export const monthShort = (iso: string) => new Date(iso.slice(0, 7) + '-15T12:00').toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
export const INV_STATUS: Record<InvoiceStatus, { label: string; cls: string }> = {
  pendente: { label: 'A vencer', cls: 'pending' }, em_analise: { label: 'Comprovante enviado', cls: 'info' }, pago: { label: 'Pago', cls: 'ok' },
  vencido: { label: 'Em atraso', cls: 'warn' }, cancelado: { label: 'Cancelada', cls: 'pending' }, erro: { label: 'Não gerada', cls: 'warn' }
};
const METHOD: Record<string, string> = { pix_asaas: 'Pix pelo app', pix_manual: 'Pix com comprovante', dinheiro: 'dinheiro', outro: 'outro meio' };

// Código Pix da cobrança: Asaas (dinâmico) ou chave da empresa/van (estático).
export async function invoicePix(inv: Invoice): Promise<string | null> {
  if (inv.asaas_payment_id) { const r = await payments({ action: 'pix', invoice_id: inv.id }); return r.error ? null : r.payload; }
  if (!inv.pix_key) return null;
  return pixCode({ key: inv.pix_key, type: inv.pix_key_type, holder: inv.pix_holder, amount: Number(inv.amount), txid: inv.id });
}

export async function whatsappCharge(inv: Invoice, companyName: string) {
  const code = inv.status === 'erro' ? null : await invoicePix(inv);
  const first = (inv.guardian_name ?? '').split(' ')[0];
  const late = inv.status === 'vencido';
  const text = `Olá${first ? `, ${first}` : ''}! Aqui é da ${companyName}. ` +
    (late ? `A mensalidade da van de ${inv.student_name} (${brl(Number(inv.amount))}) venceu em ${dmy(inv.due_date)} e ainda não identificamos o pagamento.`
          : `A mensalidade da van de ${inv.student_name} (${brl(Number(inv.amount))}) vence em ${dmy(inv.due_date)}.`) +
    (code ? ` Para pagar, use o Pix copia e cola abaixo${inv.asaas_payment_id ? '' : ' e anexe o comprovante no app'}:\n\n${code}` : '') +
    `\n\nSe já pagou, por favor desconsidere. Obrigado!`;
  const d = (inv.guardian_phone ?? '').replace(/\D/g, '');
  window.open(`https://wa.me/${d ? (d.length <= 11 ? '55' + d : d) : ''}?text=${encodeURIComponent(text)}`, '_blank');
}

export function PixKeyFields({ value, onChange, optional }: { value: PixInfo; onChange: (v: PixInfo) => void; optional?: boolean }) {
  return (
    <div className="grid2 resp">
      <label>Tipo de chave
        <select value={value.pix_key_type ?? ''} onChange={(e) => onChange({ ...value, pix_key_type: (e.target.value || null) as PixKeyType | null })}>
          <option value="">{optional ? 'Usar a da empresa' : 'Escolha'}</option>
          {KEY_TYPES.map((k) => <option key={k.v} value={k.v}>{k.label}</option>)}
        </select>
      </label>
      <label>Chave Pix<input value={value.pix_key ?? ''} onChange={(e) => onChange({ ...value, pix_key: e.target.value })} /></label>
      <label>Nome de quem recebe<input value={value.pix_holder ?? ''} onChange={(e) => onChange({ ...value, pix_holder: e.target.value })} placeholder="Como aparece no banco" /></label>
    </div>
  );
}

export async function openProof(path: string) {
  const w = window.open('', '_blank');
  const { data, error } = await supabase.storage.from('comprovantes').createSignedUrl(path, 300);
  if (error || !data) { w?.close(); alert('Não foi possível abrir o comprovante.'); return; }
  if (w) w.location.href = data.signedUrl; else window.location.href = data.signedUrl;
}

// Ações de conferência: empresa e motorista da van.
export function ReviewButtons({ inv, onDone }: { inv: Invoice; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  async function act(action: string, note?: string | null) {
    setBusy(true);
    const { error } = await supabase.rpc('review_invoice', { p_invoice: inv.id, p_action: action, p_note: note ?? null });
    setBusy(false);
    if (error) alert(error.message); else onDone();
  }
  if (inv.status === 'em_analise') return (
    <div className="row wrap">
      {inv.proof_path && <button className="btn ghost sm" onClick={() => openProof(inv.proof_path!)}>Ver comprovante</button>}
      <button className="btn sm" disabled={busy} onClick={() => act('aprovar')}>Confirmar pagamento</button>
      <button className="btn ghost sm" disabled={busy} onClick={() => { const n = prompt('Motivo para o responsável (ex.: valor diferente, comprovante ilegível):'); if (n !== null) act('recusar', n); }}>Recusar</button>
    </div>
  );
  if (inv.status === 'pendente' || inv.status === 'vencido') return (
    <button className="btn ghost sm" disabled={busy} onClick={() => confirm(`Marcar a mensalidade de ${inv.student_name} como recebida em dinheiro?`) && act('dinheiro')}>Recebi em dinheiro</button>
  );
  if (inv.status === 'pago' && inv.paid_method !== 'pix_asaas') return (
    <button className="btn ghost sm" disabled={busy} onClick={() => confirm('Desfazer a baixa desta mensalidade?') && act('reabrir')}>Desfazer baixa</button>
  );
  return null;
}

const monthsBack = (n: number) => {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  return Array.from({ length: n }, (_, i) => { const x = new Date(d.getFullYear(), d.getMonth() - (n - 1 - i), 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-01`; });
};

type Family = { student_id: string; student_name: string; guardian: string | null; route_id: string | null; byMonth: Record<string, Invoice>; late: number; owed: number; lastPaid: string | null; open: Invoice[] };

// CRM de mensalidades: quem pagou, quem deve e há quantos meses, por família e por van.
export function PaymentsCrm({ companyId, routeIds, routes, companyName }: { companyId?: string; routeIds?: string[]; routes: Pick<Route, 'id' | 'name'>[]; companyName: string }) {
  const months = useMemo(() => monthsBack(6), []);
  const [list, setList] = useState<Invoice[] | null>(null);
  const [filter, setFilter] = useState<'devendo' | 'conferir' | 'todos'>('devendo');
  const [van, setVan] = useState('');
  const key = routeIds?.join(',') ?? '';
  const load = useCallback(async () => {
    let q = supabase.from('invoices').select('*').neq('status', 'cancelado').gte('month', months[0]).order('month');
    if (companyId) q = q.eq('company_id', companyId);
    else if (routeIds?.length) q = q.in('route_id', routeIds);
    else { setList([]); return; }
    const { data } = await q;
    setList((data ?? []) as Invoice[]);
  }, [companyId, key, months]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const ch = supabase.channel(`crm-${companyId ?? key}`).on('postgres_changes', { event: '*', schema: 'public', table: 'invoices' }, () => load()).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load, companyId, key]);

  const all = (list ?? []).filter((i) => !van || i.route_id === van);
  const families = useMemo(() => {
    const m = new Map<string, Family>();
    all.forEach((i) => {
      if (!i.student_id) return;
      const f = m.get(i.student_id) ?? { student_id: i.student_id, student_name: i.student_name, guardian: i.guardian_name, route_id: i.route_id, byMonth: {}, late: 0, owed: 0, lastPaid: null, open: [] };
      f.byMonth[i.month] = i;
      if (i.status === 'vencido') { f.late++; f.owed += Number(i.amount); }
      if (['pendente', 'vencido', 'em_analise'].includes(i.status)) f.open.push(i);
      if (i.status === 'pago' && i.paid_at && (!f.lastPaid || i.paid_at > f.lastPaid)) f.lastPaid = i.paid_at;
      m.set(i.student_id, f);
    });
    return [...m.values()].sort((a, b) => b.late - a.late || b.owed - a.owed || a.student_name.localeCompare(b.student_name));
  }, [all]);

  if (!list) return <p className="muted">Carregando…</p>;
  const cur = months[5];
  const thisMonth = all.filter((i) => i.month === cur);
  const paidM = thisMonth.filter((i) => i.status === 'pago');
  const dueM = thisMonth.reduce((a, i) => a + Number(i.amount), 0);
  const paidSum = paidM.reduce((a, i) => a + Number(i.amount), 0);
  const lateAll = all.filter((i) => i.status === 'vencido');
  const review = all.filter((i) => i.status === 'em_analise');
  const bucket = (n: number) => families.filter((f) => (n === 3 ? f.late >= 3 : f.late === n)).length;
  const byVan = routes.map((r) => {
    const inv = all.filter((i) => i.route_id === r.id);
    const m = inv.filter((i) => i.month === cur);
    const due = m.reduce((a, i) => a + Number(i.amount), 0);
    const paid = m.filter((i) => i.status === 'pago').reduce((a, i) => a + Number(i.amount), 0);
    return { r, due, paid, late: inv.filter((i) => i.status === 'vencido').reduce((a, i) => a + Number(i.amount), 0), families: new Set(inv.filter((i) => i.status === 'vencido').map((i) => i.student_id)).size };
  }).filter((x) => x.due || x.late);
  const shown = filter === 'devendo' ? families.filter((f) => f.late > 0) : filter === 'conferir' ? families.filter((f) => f.open.some((i) => i.status === 'em_analise')) : families;
  const routeName = (id: string | null) => routes.find((r) => r.id === id)?.name ?? '';

  return (
    <div className="stack">
      <div className="stats" role="list">
        <div className={`stat${dueM && paidSum / dueM >= 0.9 ? ' ok' : ''}`} role="listitem"><b>{dueM ? Math.round((paidSum / dueM) * 100) : 0}%</b><span>Adimplência do mês</span><small>{paidM.length} de {thisMonth.length} pagas</small></div>
        <div className="stat ok" role="listitem"><b>{brl(paidSum)}</b><span>Recebido no mês</span><small>de {brl(dueM)}</small></div>
        <div className={`stat${lateAll.length ? ' alert' : ''}`} role="listitem"><b>{brl(lateAll.reduce((a, i) => a + Number(i.amount), 0))}</b><span>Em atraso</span><small>{families.filter((f) => f.late).length} famílias</small></div>
        <div className="stat" role="listitem"><b>{bucket(1)} · {bucket(2)} · {bucket(3)}</b><span>Devendo 1 · 2 · 3+ meses</span></div>
        <div className={`stat${review.length ? ' alert' : ''}`} role="listitem"><b>{review.length}</b><span>Comprovantes para conferir</span></div>
      </div>
      {byVan.length > 1 && (
        <div className="table-wrap">
          <table className="dash">
            <thead><tr><th>Van</th><th>Recebido no mês</th><th>Adimplência</th><th>Em atraso</th><th>Famílias devendo</th></tr></thead>
            <tbody>{byVan.map((x) => (
              <tr key={x.r.id}><th scope="row">{x.r.name}</th><td>{brl(x.paid)}</td><td>{x.due ? Math.round((x.paid / x.due) * 100) : 0}%</td><td>{brl(x.late)}</td><td>{x.families}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <div className="row wrap">
        <div className="seg" role="radiogroup" aria-label="Mostrar">
          {([['devendo', `Devendo (${families.filter((f) => f.late).length})`], ['conferir', `Conferir (${review.length})`], ['todos', 'Todas as famílias']] as const).map(([v, l]) => (
            <button key={v} type="button" role="radio" aria-checked={filter === v} className={filter === v ? 'on' : ''} onClick={() => setFilter(v)}>{l}</button>
          ))}
        </div>
        {routes.length > 1 && <select value={van} onChange={(e) => setVan(e.target.value)} aria-label="Van" style={{ width: 'auto' }}><option value="">Todas as vans</option>{routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}
      </div>
      {shown.length === 0 && <div className="card muted">{filter === 'devendo' ? 'Ninguém em atraso. 🎉' : filter === 'conferir' ? 'Nenhum comprovante esperando conferência.' : 'Nenhuma mensalidade gerada nos últimos meses.'}</div>}
      {shown.map((f) => (
        <div key={f.student_id} className={`card${f.late ? ' late' : ''}`} style={{ gap: 8 }}>
          <div className="row between wrap">
            <div>
              <b>{f.student_name}</b>
              <div className="muted small">{f.guardian ?? 'Responsável'}{routeName(f.route_id) ? ` · ${routeName(f.route_id)}` : ''}</div>
            </div>
            <div style={{ textAlign: 'right' }}>
              {f.late ? <><b style={{ color: 'var(--danger)' }}>{f.late} {f.late === 1 ? 'mês' : 'meses'} em atraso</b><div className="muted small">{brl(f.owed)}</div></>
                : <span className="small" style={{ color: 'var(--success)', fontWeight: 700 }}>Em dia</span>}
              <div className="muted small">{f.lastPaid ? `último pagamento ${dmy(f.lastPaid)}` : 'nenhum pagamento registrado'}</div>
            </div>
          </div>
          <div className="months" aria-label="Últimos 6 meses">
            {months.map((m) => { const i = f.byMonth[m]; return (
              <span key={m} className={`mchip ${i ? i.status : 'none'}`} title={i ? `${INV_STATUS[i.status].label}${i.paid_method ? ` · ${METHOD[i.paid_method]}` : ''}` : 'Sem cobrança'}>{monthShort(m)}</span>
            ); })}
          </div>
          {f.open.map((i) => (
            <div key={i.id} className="row between wrap" style={{ borderTop: '1px solid var(--hairline)', paddingTop: 8 }}>
              <span className="small"><b>{monthShort(i.month)}</b> · {brl(Number(i.amount))} · <span className={`pill ${INV_STATUS[i.status].cls}`}>{INV_STATUS[i.status].label}</span>
                {i.status === 'em_analise' && i.proof_at ? <span className="muted"> em {dmy(i.proof_at)}</span> : null}</span>
              <div className="row wrap">
                {i.status !== 'em_analise' && <button className="btn sm" onClick={() => whatsappCharge(i, companyName)}>{i.status === 'vencido' ? 'Cobrar no WhatsApp' : 'Lembrar no WhatsApp'}</button>}
                <ReviewButtons inv={i} onDone={load} />
              </div>
            </div>
          ))}
        </div>
      ))}
      <p className="muted small">Cada quadradinho é um mês: verde pago, azul comprovante enviado, cinza a vencer, vermelho em atraso. A mensalidade vira "em atraso" no dia seguinte ao vencimento.</p>
    </div>
  );
}
