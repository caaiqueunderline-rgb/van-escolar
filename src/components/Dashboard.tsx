import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../supabase';
import { NpsBadge, npsLabel } from './Nps';

export type DashRow = {
  company_id: string; company_name: string; active: boolean;
  vans: number; drivers: number; students: number; schools: number; guardians: number; guardians_login: number; guardians_push: number;
  guardians_non_subscribers: number; students_subscribed: number;
  trips_today: number; active_trips: number; gps_stale: number; boarded_today: number; dropped_today: number; absent_today: number; absences_notified: number;
  trips_7d: number; vans_no_driver: number; vans_no_plan: number; vans_no_garage: number; students_no_route: number; students_no_school: number;
  students_no_guardian: number; students_no_location: number; drivers_unassigned: number; drivers_no_login: number;
  fees_total: number; fees_avg: number | null; students_no_fee: number; leads_new: number; leads_total: number;
  nps: number | null; nps_answers: number; reviews_month: number;
};
type K = Exclude<keyof DashRow, 'company_id' | 'company_name' | 'active' | 'fees_avg' | 'nps'>;
const sum = (l: DashRow[], k: K) => l.reduce((a, x) => a + Number(x[k] ?? 0), 0);
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '–');
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// Faturamento estimado das assinaturas (só o admin geral). Ticket médio editável, salvo no banco.
function Revenue({ rows, price, setPrice }: { rows: DashRow[]; price: number | null; setPrice: (v: number) => void }) {
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (price != null) setDraft(price.toFixed(2).replace('.', ',')); }, [price]);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const v = Number(draft.replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(v) || v < 0) return;
    setSaving(true);
    await supabase.from('platform_settings').update({ subscription_price: v, updated_at: new Date().toISOString() }).eq('id', 1);
    setPrice(v); setSaving(false);
  }
  if (price == null) return null;
  const students = sum(rows, 'students');
  const subs = sum(rows, 'guardians');
  const non = sum(rows, 'guardians_non_subscribers');
  const mrr = subs * price;
  const potential = (subs + non) * price;
  return (
    <>
      <div className="eyebrow">Faturamento das assinaturas</div>
      <div className="stats" role="list">
        <Tile label="Alunos (total)" value={students} hint={`${sum(rows, 'students_subscribed')} com assinatura`} />
        <Tile label="Assinantes" value={subs} hint={`${non} não assinantes`} />
        <div className="stat" role="listitem">
          <form onSubmit={save} className="row" style={{ gap: 6 }}>
            <span style={{ fontWeight: 700 }}>R$</span>
            <input aria-label="Ticket médio por assinante" inputMode="decimal" value={draft} onChange={(e) => setDraft(e.target.value)}
              style={{ minHeight: 40, padding: '4px 10px', fontSize: 20, fontWeight: 700, width: 110 }} />
            {draft !== price.toFixed(2).replace('.', ',') && <button className="btn sm" disabled={saving}>{saving ? '…' : 'Salvar'}</button>}
          </form>
          <span>Ticket médio por assinante / mês</span>
        </div>
        <Tile label="Faturamento mensal" value={brl(mrr)} hint={`${brl(mrr * 12)} por ano`} tone="ok" />
        <Tile label="Se todos assinassem" value={brl(potential)} hint={`${brl(potential - mrr)} ainda não capturados`} />
      </div>
      <PixFees />
    </>
  );
}

// Taxa da plataforma sobre as mensalidades pagas por Pix (split do Asaas).
function PixFees() {
  const [fee, setFee] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const [inv, setInv] = useState<{ amount: number; fee_percent: number; status: string }[]>([]);
  useEffect(() => {
    supabase.from('platform_settings').select('platform_fee_percent').eq('id', 1).single().then(({ data }) => {
      const v = Number(data?.platform_fee_percent ?? 10); setFee(v); setDraft(String(v).replace('.', ','));
    });
    const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
    const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
    supabase.from('invoices').select('amount, fee_percent, status').eq('month', m).then(({ data }) => setInv((data ?? []) as any[]));
  }, []);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const v = Number(draft.replace(',', '.'));
    if (!Number.isFinite(v) || v < 0 || v > 100) return;
    await supabase.from('platform_settings').update({ platform_fee_percent: v, updated_at: new Date().toISOString() }).eq('id', 1);
    setFee(v);
  }
  if (fee == null) return null;
  const paid = inv.filter((i) => i.status === 'pago');
  const open = inv.filter((i) => i.status === 'pendente' || i.status === 'vencido');
  const take = (l: typeof inv) => l.reduce((a, i) => a + Number(i.amount) * Number(i.fee_percent) / 100, 0);
  return (
    <>
      <div className="eyebrow">Taxa sobre mensalidades (Pix)</div>
      <div className="stats" role="list">
        <div className="stat" role="listitem">
          <form onSubmit={save} className="row" style={{ gap: 6 }}>
            <input aria-label="Taxa da plataforma em %" inputMode="decimal" value={draft} onChange={(e) => setDraft(e.target.value)}
              style={{ minHeight: 40, padding: '4px 10px', fontSize: 20, fontWeight: 700, width: 80 }} />
            <span style={{ fontWeight: 700 }}>%</span>
            {draft !== String(fee).replace('.', ',') && <button className="btn sm">Salvar</button>}
          </form>
          <span>Retido pela plataforma em cada Pix</span><small>vale para as próximas cobranças</small>
        </div>
        <Tile label="Recebido pela plataforma (mês)" value={brl(take(paid))} hint={`${paid.length} mensalidades pagas`} tone="ok" />
        <Tile label="A receber (mês)" value={brl(take(open))} hint={`${open.length} cobranças em aberto`} />
        <Tile label="Mensalidades pagas (mês)" value={brl(paid.reduce((a, i) => a + Number(i.amount), 0))} />
      </div>
    </>
  );
}


// O que precisa de atenção, com onde resolver.
const ISSUES: { k: K; one: string; many: string; where: string; urgent?: boolean }[] = [
  { k: 'gps_stale', one: 'van em rota sem sinal de GPS há mais de 2 min', many: 'vans em rota sem sinal de GPS há mais de 2 min', where: 'Ligar para o motorista', urgent: true },
  { k: 'leads_new', one: 'família interessada aguardando contato', many: 'famílias interessadas aguardando contato', where: 'Interessados', urgent: true },
  { k: 'students_no_fee', one: 'aluno sem mensalidade cadastrada', many: 'alunos sem mensalidade cadastrada', where: 'Alunos → Editar' },
  { k: 'vans_no_driver', one: 'van sem motorista na escala', many: 'vans sem motorista na escala', where: 'Vans → Editar' },
  { k: 'vans_no_plan', one: 'van com alunos e paradas não planejadas', many: 'vans com alunos e paradas não planejadas', where: 'Vans → Planejar paradas' },
  { k: 'vans_no_garage', one: 'van sem ponto de partida', many: 'vans sem ponto de partida', where: 'Vans → Editar' },
  { k: 'students_no_route', one: 'aluno sem van', many: 'alunos sem van', where: 'Alunos' },
  { k: 'students_no_school', one: 'aluno sem escola', many: 'alunos sem escola', where: 'Alunos' },
  { k: 'students_no_location', one: 'aluno sem endereço no mapa', many: 'alunos sem endereço no mapa', where: 'Alunos' },
  { k: 'students_no_guardian', one: 'aluno sem responsável cadastrado', many: 'alunos sem responsável cadastrado', where: 'Alunos' },
  { k: 'drivers_unassigned', one: 'motorista ativo fora da escala', many: 'motoristas ativos fora da escala', where: 'Vans → Editar' },
  { k: 'drivers_no_login', one: 'motorista sem login', many: 'motoristas sem login', where: 'Motoristas → Editar' }
];

// Últimos comentários das avaliações (sem identificar o responsável).
function Comments() {
  const [list, setList] = useState<{ route_id: string; month: string; score: number; comment: string; updated_at: string }[]>([]);
  const [vans, setVans] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  useEffect(() => {
    supabase.rpc('company_reviews', { p_limit: 30 }).then(({ data }) => setList((data ?? []) as any[]));
    supabase.from('routes').select('id, name, companies(name)').then(({ data }) => setVans(Object.fromEntries(((data ?? []) as any[]).map((r) => [r.id, `${r.companies?.name ? r.companies.name + ' · ' : ''}${r.name}`]))));
  }, []);
  if (!list.length) return null;
  const shown = open ? list : list.slice(0, 4);
  return (
    <div className="stack" style={{ gap: 8 }}>
      {shown.map((c, i) => (
        <div key={i} className="list-item">
          <span className={`num ${c.score <= 6 ? 'det' : c.score <= 8 ? 'pas' : 'pro'}`}>{c.score}</span>
          <div style={{ flex: 1 }}>
            <div className="small">“{c.comment}”</div>
            <div className="muted small">{vans[c.route_id] ?? 'Van'} · {new Date(c.updated_at).toLocaleDateString('pt-BR')}</div>
          </div>
        </div>
      ))}
      {list.length > 4 && <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(!open)}>{open ? 'Mostrar menos' : `Ver todos os ${list.length} comentários`}</button>}
    </div>
  );
}

function Tile({ label, value, hint, tone }: { label: string; value: string | number; hint?: string; tone?: 'alert' | 'ok' }) {
  return (
    <div className={`stat${tone ? ` ${tone}` : ''}`} role="listitem">
      <b>{value}</b><span>{label}</span>{hint && <small>{hint}</small>}
    </div>
  );
}

export default function Dashboard({ scope }: { scope: 'platform' | 'company' }) {
  const [rows, setRows] = useState<DashRow[] | null>(null);
  const [at, setAt] = useState<Date | null>(null);
  const [price, setPrice] = useState<number | null>(null);
  useEffect(() => {
    if (scope !== 'platform') return;
    supabase.from('platform_settings').select('subscription_price').eq('id', 1).single()
      .then(({ data }) => setPrice(Number(data?.subscription_price ?? 50)));
  }, [scope]);
  const load = useCallback(async () => {
    const { data } = await supabase.rpc('dashboard');
    setRows((data ?? []) as DashRow[]); setAt(new Date());
  }, []);
  useEffect(() => {
    load();
    const iv = setInterval(load, 30000);
    let t: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(t); t = setTimeout(load, 1500); };
    const ch = supabase.channel(`dash-${scope}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trips' }, soon)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'trip_events' }, soon)
      .subscribe();
    return () => { clearInterval(iv); clearTimeout(t); supabase.removeChannel(ch); };
  }, [load, scope]);

  if (!rows) return <div className="card muted">Carregando indicadores…</div>;
  const all = rows;
  const s = (k: K) => sum(all, k);
  const issues = ISSUES.flatMap((i) => all.filter((r) => r[i.k] > 0).map((r) => ({ ...i, n: r[i.k], company: r.company_name })));
  const absent = s('absent_today') + s('absences_notified');

  return (
    <section className="stack" aria-label="Painel de controle">
      <div className="row between wrap">
        <h2>Painel de controle</h2>
        <span className="muted small">Atualizado às {at?.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
      </div>

      <div className="eyebrow">Agora</div>
      <div className="stats" role="list">
        <Tile label="Vans em rota" value={s('active_trips')} hint={`de ${s('vans')} vans`} />
        <Tile label="Sem sinal de GPS" value={s('gps_stale')} tone={s('gps_stale') ? 'alert' : 'ok'} hint="em rota, sem posição há 2 min" />
        <Tile label="Embarcaram hoje" value={s('boarded_today')} hint={`de ${s('students')} alunos`} />
        <Tile label="Entregues na escola" value={s('dropped_today')} />
        <Tile label="Faltas hoje" value={absent} hint={`${s('absences_notified')} avisadas pelos pais`} />
        <Tile label="Viagens hoje" value={s('trips_today')} hint={`${s('trips_7d')} nos últimos 7 dias`} />
      </div>

      {scope === 'platform' && <Revenue rows={all} price={price} setPrice={setPrice} />}

      <div className="eyebrow">Satisfação das famílias (NPS)</div>
      <div className="stats" role="list">
        {(() => {
          const n = s('nps_answers');
          const v = n ? Math.round(all.reduce((a, r) => a + (r.nps ?? 0) * r.nps_answers, 0) / n) : null;
          return <Tile label={`NPS · ${npsLabel(v).text}`} value={v == null ? '–' : v > 0 ? `+${v}` : v} hint={`${n} avaliações nos últimos 3 meses`} tone={v != null && v < 0 ? 'alert' : v != null && v >= 50 ? 'ok' : undefined} />;
        })()}
        <Tile label="Avaliaram este mês" value={pct(s('reviews_month'), s('guardians'))} hint={`${s('reviews_month')} de ${s('guardians')} assinantes`} />
      </div>
      <Comments />

      <div className="eyebrow">Mensalidades das vans</div>
      <div className="stats" role="list">
        <Tile label={scope === 'platform' ? 'Pago às vans por mês (todas)' : 'Mensalidades por mês'} value={brl(s('fees_total'))} hint={`${brl(s('fees_total') * 12)} por ano`} tone="ok" />
        <Tile label="Mensalidade média" value={s('students') - s('students_no_fee') ? brl(s('fees_total') / (s('students') - s('students_no_fee'))) : '–'}
          hint={s('students_no_fee') ? `${s('students_no_fee')} alunos sem valor` : 'por aluno'} />
        <Tile label="Interessados" value={s('leads_total')} hint={`${s('leads_new')} aguardando contato`} tone={s('leads_new') ? 'alert' : undefined} />
      </div>

      <div className="eyebrow">Cadastro</div>
      <div className="stats" role="list">
        {scope === 'platform' && <Tile label="Empresas ativas" value={all.filter((r) => r.active).length} hint={`${all.length} no total`} />}
        <Tile label="Vans" value={s('vans')} />
        <Tile label="Motoristas" value={s('drivers')} hint={s('vans') ? `${(s('drivers') / s('vans')).toFixed(1).replace('.', ',')} por van` : undefined} />
        <Tile label="Alunos" value={s('students')} hint={s('vans') ? `${Math.round(s('students') / s('vans'))} por van` : undefined} />
        <Tile label="Escolas" value={s('schools')} />
        <Tile label="Alunos com assinatura" value={pct(s('students_subscribed'), s('students'))} hint={`${s('students_subscribed')} de ${s('students')} alunos`} />
        <Tile label="Responsáveis assinantes" value={s('guardians')} hint={`${s('guardians_non_subscribers')} não assinantes`} />
        <Tile label="Notificações ativas" value={pct(s('guardians_push'), s('guardians'))} hint={`${s('guardians_push')} de ${s('guardians')} assinantes`} />
      </div>

      <div className="eyebrow">Pendências</div>
      {issues.length === 0
        ? <div className="notice">Nenhuma pendência de cadastro ou operação.</div>
        : (
          <div className="stack" style={{ gap: 8 }}>
            {issues.map((i) => (
              <div key={`${i.k}-${i.company}`} className="list-item">
                <div className="dot" style={{ background: i.urgent ? 'var(--danger)' : 'var(--amber)' }} />
                <div style={{ flex: 1 }}>
                  <b>{i.n} {i.n === 1 ? i.one : i.many}</b>
                  <div className="muted small">{scope === 'platform' ? `${i.company} · ` : ''}{i.where}</div>
                </div>
              </div>
            ))}
          </div>
        )}

      {scope === 'platform' && all.length > 0 && (
        <>
          <div className="eyebrow">Por empresa</div>
          <div className="table-wrap">
            <table className="dash">
              <thead>
                <tr><th>Empresa</th><th>Vans</th><th>Motoristas</th><th>Alunos</th><th>Escolas</th><th>Assinantes</th><th>Faturamento/mês</th><th>Alunos c/ assinatura</th><th>Mensalidades/mês</th><th>Mensalidade média</th><th>Interessados</th><th>NPS</th><th>Em rota</th><th>Viagens hoje</th><th>7 dias</th><th>Notificações</th><th>Pendências</th></tr>
              </thead>
              <tbody>
                {all.map((r) => {
                  const p = ISSUES.reduce((a, i) => a + (r[i.k] > 0 ? 1 : 0), 0);
                  return (
                    <tr key={r.company_id} className={r.active ? '' : 'off'}>
                      <th scope="row">{r.company_name}{!r.active && <span className="muted small"> · inativa</span>}</th>
                      <td>{r.vans}</td><td>{r.drivers}</td><td>{r.students}</td><td>{r.schools}</td>
                      <td>{r.guardians}</td><td>{price != null ? brl(r.guardians * price) : '–'}</td><td>{pct(r.students_subscribed, r.students)}</td><td>{brl(Number(r.fees_total))}</td><td>{r.fees_avg != null ? brl(Number(r.fees_avg)) : '–'}</td><td>{r.leads_total}{r.leads_new ? ` (${r.leads_new} novos)` : ''}</td><td><NpsBadge nps={r.nps} count={r.nps_answers} small /></td><td>{r.active_trips}</td><td>{r.trips_today}</td><td>{r.trips_7d}</td>
                      <td>{pct(r.guardians_push, r.guardians)}</td>
                      <td>{p ? <span className="pill warn">{p}</span> : <span className="pill ok">ok</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
