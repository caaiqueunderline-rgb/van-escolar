import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../supabase';
import { TopBar } from '../App';
import MapView, { type Pin } from '../components/MapView';
import { PERIODS, periodsText, type Company, type Driver, type Guardian, type Period, type Invoice, type InvoiceStatus, type PixInfo, type Lead, type LeadStatus, type PlanStop, type Route, type RouteDriver, type School, type Student, type Trip } from '../types';
import { buildPlan, feasible, optimize, planStats, predecessors, routeLine, stopKey, stopPoint, type Dir } from '../plan';
import { hhmm, km, startOfToday } from '../lib';
import { adminUsers, payments } from '../api';
import AddressPicker from '../components/AddressPicker';
import Dashboard from '../components/Dashboard';
import { NpsBadge } from '../components/Nps';
import { INV_STATUS, PaymentsCrm, PixKeyFields, ReviewButtons, invoicePix, whatsappCharge } from '../components/Payments';

export default function Owner({ session }: { session: Session }) {
  const [company, setCompany] = useState<Company | null | undefined>(undefined);
  const [tab, setTab] = useState<'dash' | 'live' | 'routes' | 'drivers' | 'schools' | 'students' | 'leads' | 'billing'>('dash');
  const [schools, setSchools] = useState<School[]>([]);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [guardians, setGuardians] = useState<Guardian[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [crew, setCrew] = useState<RouteDriver[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [scores, setScores] = useState<Record<string, { nps: number | null; answers: number; answers_month: number }>>({});

  useEffect(() => {
    supabase.from('companies').select('*').eq('owner_id', session.user.id).order('created_at').limit(1)
      .then(({ data }) => setCompany(data?.[0] ?? null));
  }, [session.user.id]);

  const reload = useCallback(async () => {
    if (!company) return;
    const [r, s, sc, d] = await Promise.all([
      supabase.from('routes').select('*').eq('company_id', company.id).order('name'),
      supabase.from('students').select('*').eq('company_id', company.id).order('stop_order'),
      supabase.from('schools').select('*').eq('company_id', company.id).order('name'),
      supabase.from('drivers').select('*').eq('company_id', company.id).order('name')
    ]);
    setRoutes(r.data ?? []); setStudents(s.data ?? []); setSchools(sc.data ?? []); setDrivers(d.data ?? []);
    const rids = (r.data ?? []).map((x) => x.id);
    const rd = rids.length ? await supabase.from('route_drivers').select('*').in('route_id', rids) : { data: [] };
    setCrew((rd.data ?? []) as RouteDriver[]);
    const ld = await supabase.from('leads').select('*').eq('company_id', company.id).order('created_at', { ascending: false });
    setLeads((ld.data ?? []) as Lead[]);
    const rs = await supabase.rpc('route_scores');
    setScores(Object.fromEntries(((rs.data ?? []) as any[]).map((x) => [x.route_id, x])));
    const ids = (s.data ?? []).map((x) => x.id);
    if (ids.length) {
      const g = await supabase.from('student_guardians').select('*').in('student_id', ids);
      setGuardians(g.data ?? []);
    } else setGuardians([]);
  }, [company]);
  useEffect(() => { reload(); }, [reload]);

  if (company === undefined) return <div className="center muted">Carregando…</div>;
  if (company === null) return (
    <div className="app"><TopBar /><div className="card">Sua empresa ainda não está ativa. Fale com o administrador da plataforma.</div></div>
  );

  return (
    <div className="app wide">
      <TopBar title={company.name} />
      <nav className="tabs" aria-label="Seções">
        <button className={`tab${tab === 'dash' ? ' on' : ''}`} onClick={() => setTab('dash')}>Painel</button>
        <button className={`tab${tab === 'live' ? ' on' : ''}`} onClick={() => setTab('live')}>Ao vivo</button>
        <button className={`tab${tab === 'routes' ? ' on' : ''}`} onClick={() => setTab('routes')}>Vans ({routes.length})</button>
        <button className={`tab${tab === 'drivers' ? ' on' : ''}`} onClick={() => setTab('drivers')}>Motoristas ({drivers.filter((d) => d.active).length})</button>
        <button className={`tab${tab === 'schools' ? ' on' : ''}`} onClick={() => setTab('schools')}>Escolas ({schools.length})</button>
        <button className={`tab${tab === 'students' ? ' on' : ''}`} onClick={() => setTab('students')}>Alunos ({students.length})</button>
        <button className={`tab${tab === 'billing' ? ' on' : ''}`} onClick={() => setTab('billing')}>Mensalidades</button>
        <button className={`tab${tab === 'leads' ? ' on' : ''}`} onClick={() => setTab('leads')}>Interessados{leads.some((l) => l.status === 'novo') ? ` (${leads.filter((l) => l.status === 'novo').length} novos)` : ''}</button>
      </nav>
      {tab === 'dash' && <Dashboard scope="company" />}
      {tab === 'billing' && <BillingTab company={company} routes={routes} />}
      {tab === 'leads' && <LeadsTab company={company} routes={routes} schools={schools} leads={leads} reload={reload} />}
      {tab === 'live' && <Live routes={routes} drivers={drivers} crew={crew} />}
      {tab === 'routes' && <RoutesTab company={company} routes={routes} students={students} schools={schools} drivers={drivers} crew={crew} scores={scores} reload={reload} />}
      {tab === 'drivers' && <DriversTab company={company} routes={routes} drivers={drivers} crew={crew} reload={reload} />}
      {tab === 'schools' && <SchoolsTab company={company} schools={schools} students={students} reload={reload} />}
      {tab === 'students' && <StudentsTab company={company} routes={routes} schools={schools} students={students} guardians={guardians} reload={reload} />}
    </div>
  );
}

function Live({ routes, drivers, crew }: { routes: Route[]; drivers: Driver[]; crew: RouteDriver[] }) {
  const [trips, setTrips] = useState<Trip[]>([]);
  const load = useCallback(async () => {
    if (!routes.length) return;
    const { data } = await supabase.from('trips').select('*').in('route_id', routes.map((r) => r.id))
      .gte('started_at', startOfToday()).order('started_at', { ascending: false });
    setTrips(data ?? []);
  }, [routes]);
  useEffect(() => {
    load();
    const ch = supabase.channel('owner-trips')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trips' }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load]);
  const active = trips.filter((t) => t.status === 'active');
  const vanPins: Pin[] = active.filter((t) => t.last_lat != null).map((t) => ({
    id: t.id, lat: t.last_lat!, lng: t.last_lng!, color: '#F2A900', highlight: true,
    label: routes.find((r) => r.id === t.route_id)?.name ?? 'Van'
  }));
  return (
    <div className="stack">
      <h2>Hoje</h2>
      {vanPins.length > 0 ? <MapView pins={vanPins} tall /> : <div className="card muted">Nenhuma van em rota agora.</div>}
      {routes.length === 0 && <div className="notice">Comece cadastrando uma van na aba <b>Vans</b>.</div>}
      {routes.map((r) => {
        const t = trips.find((x) => x.route_id === r.id);
        return (
          <div key={r.id} className="list-item">
            <div className="dot" style={{ background: t?.status === 'active' ? '#1E7F46' : '#CFC8B8' }} />
            <div style={{ flex: 1 }}>
              <b>{r.name}</b>
              <div className="muted small">{t?.status === 'active' && t.driver_name ? `Dirigindo: ${t.driver_name}` : crewText(r.id, drivers, crew)} · {r.van_plate ?? 'sem placa'}</div>
            </div>
            <span className="small muted">{!t ? 'Não iniciada' : t.status === 'active' ? `Em rota desde ${hhmm(t.started_at)}` : `Encerrada ${t.ended_at ? hhmm(t.ended_at) : ''}`}</span>
          </div>
        );
      })}
    </div>
  );
}

function crewText(routeId: string, drivers: Driver[], crew: RouteDriver[]) {
  const list = crew.filter((c) => c.route_id === routeId).map((c) => {
    const d = drivers.find((x) => x.id === c.driver_id);
    return d ? `${d.name.split(' ')[0]} (${periodsText(c.periods)})` : null;
  }).filter(Boolean);
  return list.length ? list.join(', ') : 'sem motorista na escala';
}

const emptyRoute = { name: '', address: '', lat: null as number | null, lng: null as number | null, van_plate: '', pix: { pix_key: '', pix_key_type: null, pix_holder: '' } as PixInfo };

function CrewEditor({ drivers, value, onChange }: { drivers: Driver[]; value: Record<string, Period[]>; onChange: (v: Record<string, Period[]>) => void }) {
  const active = drivers.filter((d) => d.active || value[d.id]);
  if (!active.length) return <p className="muted small">Cadastre os motoristas na aba <b>Motoristas</b> para montar a escala.</p>;
  function toggle(id: string, p: Period) {
    const cur = value[id] ?? [];
    const next = cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p];
    const v = { ...value };
    if (next.length) v[id] = next; else delete v[id];
    onChange(v);
  }
  return (
    <div className="stack" style={{ gap: 8 }}>
      {active.map((d) => (
        <div key={d.id} className="list-item wrap">
          <div style={{ flex: '1 1 180px' }}><b>{d.name}</b><div className="muted small">{d.email}</div></div>
          <div className="row wrap" style={{ gap: 6 }}>
            {PERIODS.map((p) => {
              const on = (value[d.id] ?? []).includes(p.id);
              return <button key={p.id} type="button" className={`btn sm ${on ? '' : 'ghost'}`} aria-pressed={on} onClick={() => toggle(d.id, p.id)}>{p.label}</button>;
            })}
          </div>
        </div>
      ))}
      <p className="muted small">Marque em quais turnos cada motorista dirige esta van. Uma van pode ter um motorista de manhã e outro à tarde ou à noite.</p>
    </div>
  );
}

function RoutesTab({ company, routes, students, schools, drivers, crew, scores, reload }: { company: Company; routes: Route[]; students: Student[]; schools: School[]; drivers: Driver[]; crew: RouteDriver[]; scores: Record<string, { nps: number | null; answers: number; answers_month: number }>; reload: () => void }) {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [planning, setPlanning] = useState<Route | null>(null);
  const [f, setF] = useState(emptyRoute);
  const [team, setTeam] = useState<Record<string, Period[]>>({});
  const [err, setErr] = useState('');
  function open(r?: Route) {
    setErr('');
    if (!r) { setF(emptyRoute); setTeam({}); setEditing('new'); return; }
    setF({ name: r.name, address: r.start_address ?? '', lat: r.start_lat, lng: r.start_lng, van_plate: r.van_plate ?? '', pix: { pix_key: r.pix_key ?? '', pix_key_type: r.pix_key_type ?? null, pix_holder: r.pix_holder ?? '' } });
    setTeam(Object.fromEntries(crew.filter((c) => c.route_id === r.id).map((c) => [c.driver_id, c.periods])));
    setEditing(r.id);
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const row: Record<string, unknown> = { company_id: company.id, name: f.name.trim(), start_address: f.address.trim() || null, start_lat: f.lat, start_lng: f.lng,
      van_plate: f.van_plate.trim().toUpperCase() || null,
      ...(f.pix.pix_key_type && f.pix.pix_key?.trim() ? { pix_key: f.pix.pix_key.trim(), pix_key_type: f.pix.pix_key_type, pix_holder: f.pix.pix_holder?.trim() || null } : { pix_key: null, pix_key_type: null, pix_holder: null }) };
    const res = editing === 'new' ? await supabase.from('routes').insert(row).select('id').single() : await supabase.from('routes').update(row).eq('id', editing!).select('id').single();
    if (res.error || !res.data) { setErr('Não foi possível salvar.'); return; }
    const rid = res.data.id;
    await supabase.from('route_drivers').delete().eq('route_id', rid);
    const rows = Object.entries(team).map(([driver_id, periods]) => ({ route_id: rid, driver_id, periods }));
    if (rows.length) {
      const { error } = await supabase.from('route_drivers').insert(rows);
      if (error) { setErr('Van salva, mas a escala de motoristas falhou.'); reload(); return; }
    }
    setEditing(null); reload();
  }
  async function remove() {
    if (!confirm('Apagar esta van? Os alunos ficam sem van.')) return;
    await supabase.from('routes').delete().eq('id', editing!); setEditing(null); reload();
  }
  if (planning) return <Planner route={planning} students={students} schools={schools} onClose={() => { setPlanning(null); reload(); }} />;
  if (editing) return (
    <form className="card" onSubmit={save}>
      <h2>{editing === 'new' ? 'Nova van' : 'Editar van'}</h2>
      <p className="muted small">Cada van tem seus alunos e vale para a ida e para a volta. Ela pode passar por várias escolas.</p>
      <div className="grid2 resp">
        <label>Nome da van<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: Van 1 – Vila Mariana" /></label>
        <label>Placa<input value={f.van_plate} onChange={(e) => setF({ ...f, van_plate: e.target.value })} placeholder="ABC1D23" /></label>
      </div>
      <h3>Motoristas e turnos</h3>
      <CrewEditor drivers={drivers} value={team} onChange={setTeam} />
      <h3>Pix desta van (opcional)</h3>
      <p className="muted small">Se o motorista desta van recebe na própria chave, informe aqui. Em branco, os pais pagam na chave da empresa.</p>
      <PixKeyFields optional value={f.pix} onChange={(pix) => setF({ ...f, pix })} />
      <h3>Ponto de partida (garagem)</h3>
      <AddressPicker value={{ address: f.address, lat: f.lat, lng: f.lng }} onChange={(v) => setF({ ...f, ...v })} />
      {err && <p className="error">{err}</p>}
      <div className="row wrap">
        <button className="btn">Salvar</button>
        <button type="button" className="btn ghost" onClick={() => setEditing(null)}>Cancelar</button>
        {editing !== 'new' && <button type="button" className="btn danger" onClick={remove}>Apagar</button>}
      </div>
    </form>
  );
  return (
    <div className="stack">
      <div className="row between"><h2>Vans</h2><button className="btn sm" onClick={() => open()}>+ Nova van</button></div>
      {routes.length === 0 && <div className="card muted">Nenhuma van ainda.</div>}
      {routes.map((r) => {
        const st = students.filter((s) => s.route_id === r.id);
        const sc = [...new Set(st.map((s) => s.school_id).filter(Boolean))].length;
        return (
          <div key={r.id} className="list-item wrap">
            <div style={{ flex: '1 1 220px' }}>
              <b>{r.name}</b>
              <div className="muted small">{st.length} alunos · {sc} escola{sc === 1 ? '' : 's'}{r.van_plate ? ` · ${r.van_plate}` : ''}</div>
              <div className="muted small">Motoristas: {crewText(r.id, drivers, crew)}</div>
              <div style={{ marginTop: 4 }}><NpsBadge nps={scores[r.id]?.nps} count={scores[r.id]?.answers ?? 0} small /></div>
              <div className="muted small">{r.plan_ida || r.plan_volta ? 'Paradas planejadas' : 'Paradas ainda não planejadas'}</div>
            </div>
            <div className="row">
              <button className="btn sm" onClick={() => setPlanning(r)}>Planejar paradas</button>
              <button className="btn ghost sm" onClick={() => open(r)}>Editar</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

const emptyDriver = { name: '', email: '', phone: '', password: '' };

function DriversTab({ company, routes, drivers, crew, reload }: { company: Company; routes: Route[]; drivers: Driver[]; crew: RouteDriver[]; reload: () => void }) {
  const [editing, setEditing] = useState<Driver | 'new' | null>(null);
  const [f, setF] = useState(emptyDriver);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  function open(d?: Driver) {
    setErr('');
    setF(d ? { name: d.name, email: d.email, phone: d.phone ?? '', password: '' } : emptyDriver);
    setEditing(d ?? 'new');
  }
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr(''); setBusy(true);
    const row = { company_id: company.id, name: f.name.trim(), email: f.email.trim().toLowerCase(), phone: f.phone.trim() || null };
    const { error } = editing === 'new' ? await supabase.from('drivers').insert(row) : await supabase.from('drivers').update(row).eq('id', (editing as Driver).id);
    if (error) { setBusy(false); setErr(error.code === '23505' ? 'Já existe um motorista com este e-mail.' : 'Não foi possível salvar.'); return; }
    if (f.password) {
      const r = await adminUsers({ action: 'create_user', company_id: company.id, email: row.email, password: f.password, name: row.name });
      if (r.error) { setBusy(false); setErr(`Motorista salvo, mas o login falhou: ${r.error}`); reload(); return; }
      if (r.user_created === false) alert(`${row.email} já tinha login. A senha não foi alterada; use "Resetar senha" se precisar.`);
    }
    setBusy(false); setEditing(null); reload();
  }
  async function resetPwd(d: Driver) {
    if (!confirm(`Resetar a senha de ${d.email} para 123456? No próximo login, o motorista terá que criar uma senha nova.`)) return;
    const r = await adminUsers({ action: 'reset_password', company_id: company.id, email: d.email });
    alert(r.error ?? `Senha de ${d.email} resetada para 123456.`);
  }
  async function toggle(d: Driver) {
    if (d.active && !confirm(`Desativar ${d.name}? Ele não consegue mais iniciar rotas, mas o histórico fica guardado.`)) return;
    await supabase.from('drivers').update({ active: !d.active }).eq('id', d.id); reload();
  }
  if (editing) return (
    <form className="card" onSubmit={save}>
      <h2>{editing === 'new' ? 'Novo motorista' : 'Editar motorista'}</h2>
      <div className="grid2 resp">
        <label>Nome<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>Telefone<input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
        <label>E-mail de login<input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label>{editing === 'new' ? 'Senha inicial' : 'Senha (só se ainda não tem login)'}<input value={f.password} minLength={6} required={editing === 'new'} onChange={(e) => setF({ ...f, password: e.target.value })} placeholder="mínimo 6 caracteres" /></label>
      </div>
      <p className="muted small">Depois de salvar, coloque o motorista na escala de uma ou mais vans (aba <b>Vans</b> → Editar).</p>
      {err && <p className="error">{err}</p>}
      <div className="row wrap">
        <button className="btn" disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button>
        <button type="button" className="btn ghost" onClick={() => setEditing(null)}>Cancelar</button>
      </div>
    </form>
  );
  return (
    <div className="stack">
      <div className="row between"><h2>Motoristas</h2><button className="btn sm" onClick={() => open()}>+ Novo motorista</button></div>
      {drivers.length === 0 && <div className="card muted">Nenhum motorista ainda.</div>}
      {drivers.map((d) => {
        const mine = crew.filter((c) => c.driver_id === d.id);
        return (
          <div key={d.id} className="list-item wrap">
            <div className="dot" style={{ background: d.active ? '#1E7F46' : '#B8B2A6' }} />
            <div style={{ flex: '1 1 220px' }}>
              <b>{d.name}</b>{!d.active && <span className="muted small"> · desativado</span>}
              <div className="muted small">Login: {d.email}{d.phone ? ` · ${d.phone}` : ''}</div>
              <div className="muted small">{mine.length ? mine.map((c) => `${routes.find((r) => r.id === c.route_id)?.name ?? 'Van'} (${periodsText(c.periods)})`).join(', ') : 'Fora da escala'}</div>
            </div>
            <div className="row wrap">
              <button className="btn ghost sm" onClick={() => open(d)}>Editar</button>
              <button className="btn ghost sm" onClick={() => resetPwd(d)}>Resetar senha</button>
              <button className="btn ghost sm" onClick={() => toggle(d)}>{d.active ? 'Desativar' : 'Ativar'}</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

const monthNow = () => { const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' })); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const dmy = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');

function BillingTab({ company, routes }: { company: Company; routes: Route[] }) {
  const [co, setCo] = useState<any>(company);
  const [month, setMonth] = useState(monthNow());
  const [list, setList] = useState<Invoice[]>([]);
  const [status, setStatus] = useState<{ configured: boolean; env: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [filter, setFilter] = useState<'todas' | 'atraso' | 'crm'>('crm');
  const [pixEdit, setPixEdit] = useState(false);
  const [acc, setAcc] = useState(false);
  const load = useCallback(async () => {
    const [c, i] = await Promise.all([
      supabase.from('companies').select('*').eq('id', company.id).single(),
      supabase.from('invoices').select('*').eq('company_id', company.id).eq('month', `${month}-01`).order('student_name')
    ]);
    if (c.data) setCo(c.data);
    setList((i.data ?? []) as Invoice[]);
  }, [company.id, month]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { payments({ action: 'status' }).then((r) => !r.error && setStatus(r)); }, []);
  // Atrasadas de qualquer mês (inadimplentes).
  const [overdue, setOverdue] = useState<Invoice[]>([]);
  useEffect(() => {
    supabase.from('invoices').select('*').eq('company_id', company.id).eq('status', 'vencido').order('due_date').then(({ data }) => setOverdue((data ?? []) as Invoice[]));
  }, [company.id, list]);

  async function generate() {
    setBusy(true); setMsg('');
    if (!co.asaas_wallet_id) {
      const { data, error } = await supabase.rpc('generate_invoices', { p_company: company.id, p_month: `${month}-01` });
      setBusy(false);
      setMsg(error ? error.message : data ? `${data} cobranças geradas. Os pais já veem a chave Pix e o valor no app.` : 'As cobranças deste mês já existiam (ou nenhum aluno tem mensalidade cadastrada).');
      load(); return;
    }
    const r = await payments({ action: 'generate', company_id: company.id, month });
    setBusy(false);
    setMsg(r.error ?? `${r.created} cobranças geradas${r.skipped ? `, ${r.skipped} já existiam` : ''}${r.errors ? `, ${r.errors} com problema (veja abaixo)` : ''}.`);
    load();
  }
  async function copyPix(inv: Invoice) {
    const code = await invoicePix(inv); if (!code) { alert('Cadastre a chave Pix da empresa primeiro.'); return; }
    try { await navigator.clipboard.writeText(code); alert('Pix copia e cola copiado.'); } catch { prompt('Copie o código Pix:', code); }
  }
  const whatsapp = (inv: Invoice) => whatsappCharge(inv, co.name);
  async function cancel(inv: Invoice) {
    if (!confirm(`Cancelar a cobrança de ${inv.student_name}?`)) return;
    const r = await payments({ action: 'cancel', invoice_id: inv.id });
    if (r.error) alert(r.error); load();
  }
  async function saveDueDay(v: number) {
    await supabase.from('companies').update({ due_day: v }).eq('id', company.id); load();
  }

  const sum = (st: InvoiceStatus[]) => list.filter((i) => st.includes(i.status)).reduce((a, i) => a + Number(i.amount), 0);
  const active = list.filter((i) => i.status !== 'cancelado');
  const fee = active[0]?.fee_percent ?? null;
  const shown = filter === 'atraso' ? overdue : list;

  return (
    <div className="stack">
      <div className="row between wrap">
        <h2>Mensalidades</h2>
        <div className="row wrap">
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Mês" style={{ width: 'auto' }} />
          <button className="btn sm" onClick={generate} disabled={busy || (!co.asaas_wallet_id && !co.pix_key)}>{busy ? 'Gerando…' : 'Gerar cobranças do mês'}</button>
        </div>
      </div>
      {!co.asaas_wallet_id && (pixEdit || !co.pix_key ? <PixKeyCard company={co} onDone={() => { setPixEdit(false); load(); }} onCancel={co.pix_key ? () => setPixEdit(false) : undefined} /> : (
        <p className="muted small">Recebimento por Pix direto: <b>{co.pix_key}</b>{co.pix_holder ? ` (${co.pix_holder})` : ''} · <button className="linkbtn" onClick={() => setPixEdit(true)}>alterar</button>
          {' '}· o pai paga, anexa o comprovante e você (ou o motorista) confirma. Cada van pode ter chave própria em Vans.</p>
      ))}
      {co.asaas_wallet_id ? (
        <p className="muted small">Recebimento automático pelo Asaas: {co.asaas_status ?? 'ativa'}{co.cpf_cnpj ? ` · documento final ${co.cpf_cnpj.slice(-4)}` : ''}</p>
      ) : status?.configured && (acc ? <SubaccountForm company={co} onDone={() => { setAcc(false); load(); }} onCancel={() => setAcc(false)} /> : (
        <details className="card">
          <summary><b>Quer baixa automática?</b> <span className="muted small">Pix pelo Asaas, sem conferir comprovante</span></summary>
          <p className="small">Os pais pagam por Pix com QR Code e o pagamento é confirmado sozinho. O dinheiro cai na conta da sua empresa no Asaas, descontada a taxa da plataforma.</p>
          <button className="btn dark" onClick={() => setAcc(true)}>Cadastrar conta de recebimento</button>
        </details>
      ))}
      {status?.configured && status.env !== 'produção' && co.asaas_wallet_id && <div className="notice">Ambiente de <b>testes</b> do Asaas: nenhum dinheiro de verdade é cobrado.</div>}
      <p className="muted small">Vencimento todo dia <select value={co.due_day ?? 10} onChange={(e) => saveDueDay(Number(e.target.value))} style={{ width: 'auto', display: 'inline-block', minHeight: 32, padding: '2px 8px' }}>
        {Array.from({ length: 28 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}</select></p>
      {msg && <div className="notice">{msg}</div>}
      <div className="stats" role="list">
        <div className="stat" role="listitem"><b>{brl(sum(['pendente', 'pago', 'vencido']))}</b><span>Total do mês</span><small>{active.length} cobranças</small></div>
        <div className="stat ok" role="listitem"><b>{brl(sum(['pago']))}</b><span>Recebido</span><small>{list.filter((i) => i.status === 'pago').length} pagas</small></div>
        <div className="stat" role="listitem"><b>{brl(sum(['pendente']))}</b><span>A vencer</span></div>
        <div className={`stat${overdue.length ? ' alert' : ''}`} role="listitem"><b>{overdue.length}</b><span>Inadimplentes</span><small>{brl(overdue.reduce((a, i) => a + Number(i.amount), 0))} em atraso (todos os meses)</small></div>
        {fee != null && <div className="stat" role="listitem"><b>{brl(sum(['pago']) * (1 - Number(fee) / 100))}</b><span>Líquido para a empresa</span><small>taxa da plataforma {String(fee).replace('.', ',')}%</small></div>}
      </div>
      <div className="seg" role="radiogroup" aria-label="Mostrar">
        <button type="button" role="radio" aria-checked={filter === 'crm'} className={filter === 'crm' ? 'on' : ''} onClick={() => setFilter('crm')}>Controle por família</button>
        <button type="button" role="radio" aria-checked={filter === 'todas'} className={filter === 'todas' ? 'on' : ''} onClick={() => setFilter('todas')}>Cobranças do mês</button>
        <button type="button" role="radio" aria-checked={filter === 'atraso'} className={filter === 'atraso' ? 'on' : ''} onClick={() => setFilter('atraso')}>Inadimplentes ({overdue.length})</button>
      </div>
      {filter === 'crm' && <PaymentsCrm companyId={company.id} routes={routes} companyName={co.name} />}
      {filter !== 'crm' && shown.length === 0 && <div className="card muted">{filter === 'atraso' ? 'Nenhuma mensalidade em atraso.' : 'Nenhuma cobrança neste mês. Toque em "Gerar cobranças do mês".'}</div>}
      {filter !== 'crm' && shown.map((i) => (
        <div key={i.id} className="list-item wrap">
          <div style={{ flex: '1 1 220px' }}>
            <b>{i.student_name}</b>
            <div className="muted small">{i.guardian_name ?? 'Responsável'}{i.guardian_phone ? ` · ${i.guardian_phone}` : ''}</div>
            <div className="muted small">{brl(Number(i.amount))} · vence {dmy(i.due_date)}{i.paid_at ? ` · pago em ${dmy(i.paid_at)}` : ''}{filter === 'atraso' ? ` · ${new Date(i.month + 'T12:00').toLocaleDateString('pt-BR', { month: 'long' })}` : ''}</div>
            {i.status === 'erro' && <div className="error small">{i.error}{i.error?.includes('CPF') ? ' — cadastre o CPF em Alunos e gere de novo.' : ''}</div>}
          </div>
          <span className={`pill ${INV_STATUS[i.status].cls}`}>{INV_STATUS[i.status].label}</span>
          {(i.status === 'pendente' || i.status === 'vencido') && (
            <div className="row wrap">
              <ReviewButtons inv={i} onDone={load} />
              <button className="btn sm" onClick={() => whatsapp(i)}>{i.status === 'vencido' ? 'Cobrar no WhatsApp' : 'Enviar no WhatsApp'}</button>
              <button className="btn ghost sm" onClick={() => copyPix(i)}>Copiar Pix</button>
              <button className="btn ghost sm" onClick={() => cancel(i)}>Cancelar</button>
            </div>
          )}
          {(i.status === 'em_analise' || i.status === 'pago') && <ReviewButtons inv={i} onDone={load} />}
        </div>
      ))}
      <p className="muted small">O botão do WhatsApp abre a conversa com o responsável e uma mensagem pronta com o valor, o vencimento e o Pix copia e cola. Nada é enviado sozinho: você confere e toca em enviar.</p>
    </div>
  );
}

function PixKeyCard({ company, onDone, onCancel }: { company: any; onDone: () => void; onCancel?: () => void }) {
  const [v, setV] = useState({ pix_key: company.pix_key ?? '', pix_key_type: company.pix_key_type ?? null, pix_holder: company.pix_holder ?? company.name ?? '' });
  const [err, setErr] = useState('');
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!v.pix_key_type || !v.pix_key.trim()) { setErr('Escolha o tipo e informe a chave.'); return; }
    const { error } = await supabase.from('companies').update({ pix_key: v.pix_key.trim(), pix_key_type: v.pix_key_type, pix_holder: v.pix_holder.trim() || null }).eq('id', company.id);
    if (error) setErr(error.message); else onDone();
  }
  return (
    <form className="card amber" onSubmit={save}>
      <b>Chave Pix para receber as mensalidades</b>
      <p className="small" style={{ margin: 0 }}>Sem custo e sem intermediário: o pai vê a chave e o valor no app, paga pelo banco dele e anexa o comprovante. Você ou o motorista conferem e confirmam.</p>
      <PixKeyFields value={v} onChange={(x) => setV({ ...x, pix_key: x.pix_key ?? '', pix_holder: x.pix_holder ?? '' })} />
      {err && <p className="error small">{err}</p>}
      <div className="row wrap"><button className="btn dark">Salvar chave</button>{onCancel && <button type="button" className="btn ghost" onClick={onCancel}>Cancelar</button>}</div>
    </form>
  );
}

function SubaccountForm({ company, onDone, onCancel }: { company: any; onDone: () => void; onCancel: () => void }) {
  const [f, setF] = useState({ name: company.name ?? '', email: company.owner_email ?? '', cpfCnpj: '', birthDate: '', companyType: 'LIMITED', mobilePhone: company.phone ?? '',
    postalCode: '', address: '', addressNumber: '', complement: '', province: '', incomeValue: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const isCpf = f.cpfCnpj.replace(/\D/g, '').length <= 11;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr('');
    const r = await payments({ action: 'create_subaccount', company_id: company.id, ...f, incomeValue: parseMoney(f.incomeValue) });
    setBusy(false);
    if (r.error) { setErr(r.error); return; }
    onDone();
  }
  return (
    <form className="card" onSubmit={submit}>
      <h3>Conta de recebimento (Asaas)</h3>
      <p className="muted small">Estes dados abrem uma conta da sua empresa no Asaas, onde caem os pagamentos. O Asaas pode pedir documentos por e-mail para liberar os saques.</p>
      <div className="grid2 resp">
        <label>Razão social ou nome<input required value={f.name} onChange={set('name')} /></label>
        <label>CNPJ ou CPF<input required inputMode="numeric" value={f.cpfCnpj} onChange={set('cpfCnpj')} /></label>
        {isCpf
          ? <label>Data de nascimento<input type="date" required value={f.birthDate} onChange={set('birthDate')} /></label>
          : <label>Tipo de empresa<select value={f.companyType} onChange={set('companyType')}><option value="MEI">MEI</option><option value="LIMITED">Limitada</option><option value="INDIVIDUAL">Individual</option><option value="ASSOCIATION">Associação</option></select></label>}
        <label>E-mail<input type="email" required value={f.email} onChange={set('email')} /></label>
        <label>Celular<input type="tel" required value={f.mobilePhone} onChange={set('mobilePhone')} /></label>
        <label>Faturamento mensal aproximado (R$)<input inputMode="decimal" required value={f.incomeValue} onChange={set('incomeValue')} /></label>
        <label>CEP<input inputMode="numeric" required value={f.postalCode} onChange={set('postalCode')} /></label>
        <label>Endereço<input required value={f.address} onChange={set('address')} /></label>
        <label>Número<input required value={f.addressNumber} onChange={set('addressNumber')} /></label>
        <label>Complemento<input value={f.complement} onChange={set('complement')} /></label>
        <label>Bairro<input required value={f.province} onChange={set('province')} /></label>
      </div>
      {err && <p className="error">{err}</p>}
      <div className="row wrap">
        <button className="btn" disabled={busy}>{busy ? 'Enviando…' : 'Criar conta de recebimento'}</button>
        <button type="button" className="btn ghost" onClick={onCancel}>Cancelar</button>
      </div>
    </form>
  );
}

const LEAD_STATUS: Record<LeadStatus, string> = { novo: 'Novo', contatado: 'Contatado', matriculado: 'Matriculado', descartado: 'Descartado' };
const waLink = (phone: string) => { const d = phone.replace(/\D/g, ''); return `https://wa.me/${d.length <= 11 ? '55' + d : d}`; };

function LeadsTab({ company, routes, schools, leads, reload }: { company: Company; routes: Route[]; schools: School[]; leads: Lead[]; reload: () => void }) {
  const [show, setShow] = useState<'abertos' | 'todos'>('abertos');
  const [enrolling, setEnrolling] = useState<Lead | null>(null);
  const [form, setForm] = useState({ route_id: '', school_id: '', fee: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function setStatus(l: Lead, status: LeadStatus) { await supabase.from('leads').update({ status }).eq('id', l.id); reload(); }
  function startEnroll(l: Lead) {
    // Escola da empresa mais perto da escola que o pai informou.
    const near = schools.filter((x) => x.lat != null).map((x) => ({ x, d: km(x.lat!, x.lng!, l.school_lat, l.school_lng) })).sort((a, b) => a.d - b.d)[0];
    setForm({ route_id: l.route_id ?? routes[0]?.id ?? '', school_id: near && near.d < 1.5 ? near.x.id : '', fee: l.quoted_price != null ? String(l.quoted_price).replace('.', ',') : '' });
    setErr(''); setEnrolling(l);
  }
  async function enroll(e: React.FormEvent) {
    e.preventDefault(); if (!enrolling) return;
    const l = enrolling; setBusy(true); setErr('');
    const { data: st, error } = await supabase.from('students').insert({
      company_id: company.id, name: l.student_name, grade: l.grade, route_id: form.route_id || null, school_id: form.school_id || null,
      address: l.home_address, lat: l.home_lat, lng: l.home_lng, monthly_fee: parseMoney(form.fee), stop_order: 99
    }).select('id').single();
    if (error || !st) { setBusy(false); setErr('Não foi possível criar o aluno.'); return; }
    const subscriber = !!l.email;
    await supabase.from('student_guardians').insert({ student_id: st.id, name: l.guardian_name, phone: l.phone, email: l.email, subscriber });
    let note = '';
    if (subscriber) {
      const r = await adminUsers({ action: 'create_user', company_id: company.id, email: l.email, password: '123456', name: l.guardian_name });
      note = r.error ? ` O login não foi criado: ${r.error}` : r.user_created ? ` Login criado: ${l.email} / senha 123456 (o app pede uma nova no primeiro acesso).` : ` ${l.email} já tinha login.`;
    }
    await supabase.from('leads').update({ status: 'matriculado' }).eq('id', l.id);
    setBusy(false); setEnrolling(null); reload();
    alert(`${l.student_name} foi matriculado.${note} Lembre de replanejar as paradas da van.`);
  }
  if (enrolling) return (
    <form className="card" onSubmit={enroll}>
      <h2>Matricular {enrolling.student_name}</h2>
      <p className="muted small">Responsável: {enrolling.guardian_name} · {enrolling.phone}{enrolling.email ? ` · ${enrolling.email}` : ''}</p>
      <div className="grid2 resp">
        <label>Van<select value={form.route_id} onChange={(e) => setForm({ ...form, route_id: e.target.value })}>
          <option value="">Sem van</option>{routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        <label>Escola<select value={form.school_id} onChange={(e) => setForm({ ...form, school_id: e.target.value })}>
          <option value="">Selecione</option>{schools.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <label>Mensalidade (R$)<input inputMode="decimal" value={form.fee} onChange={(e) => setForm({ ...form, fee: e.target.value })} /></label>
      </div>
      <p className="muted small">{enrolling.email ? 'Com e-mail: o responsável entra como assinante e o login é criado com a senha 123456.' : 'Sem e-mail: o responsável entra como não assinante (só contato). Você pode mudar depois na aba Alunos.'}</p>
      {err && <p className="error">{err}</p>}
      <div className="row wrap">
        <button className="btn" disabled={busy}>{busy ? 'Matriculando…' : 'Matricular'}</button>
        <button type="button" className="btn ghost" onClick={() => setEnrolling(null)}>Cancelar</button>
      </div>
    </form>
  );
  const list = leads.filter((l) => show === 'todos' || l.status === 'novo' || l.status === 'contatado');
  return (
    <div className="stack">
      <div className="row between wrap">
        <h2>Interessados</h2>
        <div className="seg" role="radiogroup" aria-label="Mostrar">
          <button type="button" role="radio" aria-checked={show === 'abertos'} className={show === 'abertos' ? 'on' : ''} onClick={() => setShow('abertos')}>Em aberto</button>
          <button type="button" role="radio" aria-checked={show === 'todos'} className={show === 'todos' ? 'on' : ''} onClick={() => setShow('todos')}>Todos</button>
        </div>
      </div>
      <p className="muted small">Famílias que acharam a sua van em <b>Procurar van escolar</b> e pediram contato.</p>
      {list.length === 0 && <div className="card muted">Nenhum interessado {show === 'abertos' ? 'em aberto' : 'ainda'}.</div>}
      {list.map((l) => (
        <div key={l.id} className="card" style={{ gap: 8 }}>
          <div className="row between wrap">
            <b>{l.student_name}{l.grade ? ` · ${l.grade}` : ''}</b>
            <span className={`pill ${l.status === 'novo' ? 'warn' : l.status === 'matriculado' ? 'ok' : 'pending'}`}>{LEAD_STATUS[l.status]}</span>
          </div>
          <div className="small">{l.guardian_name} · <a href={`tel:${l.phone}`}>{l.phone}</a>{l.email ? ` · ${l.email}` : ''}</div>
          <div className="muted small">{l.home_address ?? 'Endereço no mapa'} → {l.school_name ?? 'escola'}</div>
          <div className="muted small">{routes.find((r) => r.id === l.route_id)?.name ?? 'Van'}{l.est_pickup ? ` · busca estimada ${l.est_pickup}` : ''}{l.quoted_price != null ? ` · média mostrada ${brl(Number(l.quoted_price))}` : ''} · {new Date(l.created_at).toLocaleDateString('pt-BR')}</div>
          {l.status !== 'matriculado' && l.status !== 'descartado' && (
            <div className="row wrap">
              <a className="btn sm" href={waLink(l.phone)} target="_blank" rel="noreferrer" onClick={() => l.status === 'novo' && setStatus(l, 'contatado')}>WhatsApp</a>
              {l.status === 'novo' && <button className="btn ghost sm" onClick={() => setStatus(l, 'contatado')}>Marcar contatado</button>}
              <button className="btn ghost sm" onClick={() => startEnroll(l)}>Matricular</button>
              <button className="btn ghost sm" onClick={() => setStatus(l, 'descartado')}>Descartar</button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Planner({ route, students, schools, onClose }: { route: Route; students: Student[]; schools: School[]; onClose: () => void }) {
  const [dir, setDir] = useState<Dir>('ida');
  const [plans, setPlans] = useState<Record<Dir, PlanStop[]>>(() => ({ ida: buildPlan(route, students, schools, 'ida'), volta: buildPlan(route, students, schools, 'volta') }));
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const [line, setLine] = useState<[number, number][]>([]);
  const [saved, setSaved] = useState(false);
  const [suggested, setSuggested] = useState<Partial<Record<Dir, PlanStop[]>>>({});
  const plan = plans[dir];
  const start = route.start_lat != null ? { lat: route.start_lat, lng: route.start_lng! } : null;
  const preds = predecessors(plan, students, dir);
  const stats = planStats(plan, students, schools, dir === 'ida' ? start : null);

  useEffect(() => {
    const pts = [...(dir === 'ida' && start ? [start] : []), ...plan.map((s) => stopPoint(s, students, schools)).filter(Boolean) as { lat: number; lng: number }[]];
    let alive = true;
    routeLine(pts).then((l) => { if (alive) setLine(l); });
    return () => { alive = false; };
  }, [plan, dir]);

  async function run() {
    setBusy(true); setInfo(''); setSaved(false);
    const r = await optimize(plan, students, schools, dir, dir === 'ida' ? start : null);
    setPlans({ ...plans, [dir]: r.plan });
    setSuggested({ ...suggested, [dir]: r.plan });
    setInfo(`Melhor ordem encontrada: cerca de ${r.km.toFixed(1)} km e ${r.minutes} min de direção${r.real ? '' : ' (estimativa em linha reta)'}.${r.missing ? ` ${r.missing} parada(s) sem endereço ficaram no fim.` : ''}`);
    setBusy(false);
  }
  function move(i: number, d: -1 | 1) {
    const j = i + d; if (j < 0 || j >= plan.length) return;
    const order = plan.map((_, k) => k); [order[i], order[j]] = [order[j], order[i]];
    if (!feasible(order, preds)) { setInfo('Não dá: na ida a escola vem depois de buscar os alunos dela; na volta, antes de deixá-los.'); return; }
    const np = order.map((k) => plan[k]); setPlans({ ...plans, [dir]: np }); setSaved(false); setInfo('');
  }
  async function save() {
    await supabase.from('routes').update({ plan_ida: plans.ida, plan_volta: plans.volta }).eq('id', route.id);
    setSaved(true);
  }
  const label = (s: PlanStop) => {
    if (s.type === 'school') { const sc = schools.find((x) => x.id === s.school_id); const n = students.filter((x) => x.route_id === route.id && x.school_id === s.school_id).length; return { title: sc?.name ?? 'Escola', sub: `${dir === 'ida' ? 'Deixar' : 'Buscar'} ${n} aluno${n === 1 ? '' : 's'}`, school: true, ok: sc?.lat != null }; }
    const st = students.find((x) => x.id === s.student_id); const sc = schools.find((x) => x.id === st?.school_id);
    return { title: st?.name ?? 'Aluno', sub: `${dir === 'ida' ? 'Buscar em casa' : 'Deixar em casa'} · ${sc?.name ?? 'sem escola'}`, school: false, ok: st?.lat != null };
  };
  const pins: Pin[] = plan.map((s, i) => { const pt = stopPoint(s, students, schools); const l = label(s); return pt ? { id: stopKey(s), ...pt, label: `${i + 1}. ${l.title}`, num: i + 1, color: l.school ? '#1A1A18' : '#FFFFFF', square: l.school } : null; }).filter(Boolean) as Pin[];
  if (dir === 'ida' && start) pins.push({ id: 'start', ...start, label: route.start_address ?? 'Garagem', color: '#F2A900', num: 'G', square: true });

  return (
    <div className="stack">
      <div className="row between wrap">
        <div><h2>{route.name}</h2><p className="muted small">Ordem das paradas da van</p></div>
        <button className="btn ghost sm" onClick={onClose}>Voltar</button>
      </div>
      <nav className="tabs">
        <button className={`tab${dir === 'ida' ? ' on' : ''}`} onClick={() => { setDir('ida'); setInfo(''); }}>Ida (casa → escolas)</button>
        <button className={`tab${dir === 'volta' ? ' on' : ''}`} onClick={() => { setDir('volta'); setInfo(''); }}>Volta (escolas → casa)</button>
      </nav>
      {dir === 'ida' && !start && <div className="notice">Cadastre o ponto de partida (garagem) da rota para a otimização considerar de onde a van sai.</div>}
      <button className="btn big" onClick={run} disabled={busy || plan.length < 2}>{busy ? 'Calculando…' : 'Calcular melhor rota'}</button>
      {info && <div className="notice">{info}</div>}
      <MapView pins={pins} line={line} tall />
      <p className="muted small">Ordem atual: ~{stats.km.toFixed(1)} km, ~{stats.minutes} min (estimativa). A sugestão é só um ponto de partida: a empresa pode mudar a ordem com as setas. O motorista não altera a ordem, só segue.</p>
      {(() => {
        const sug = suggested[dir];
        if (!sug || sug.map(stopKey).join() === plan.map(stopKey).join()) return null;
        const a = planStats(sug, students, schools, dir === 'ida' ? start : null);
        const diff = stats.minutes - a.minutes;
        return (
          <div className="notice row between wrap">
            <span>Você alterou a sugestão.{diff > 0 ? ` Esta ordem leva cerca de ${diff} min a mais.` : diff < 0 ? ` Esta ordem parece ${-diff} min mais rápida.` : ' O tempo estimado é parecido.'}</span>
            <button className="btn ghost sm" onClick={() => setPlans({ ...plans, [dir]: sug })}>Voltar para a sugestão</button>
          </div>
        );
      })()}
      <div className="stack" style={{ gap: 8 }}>
        {plan.map((s, i) => { const l = label(s); return (
          <div key={stopKey(s)} className="list-item">
            <div className="num" style={{ background: l.school ? '#1A1A18' : 'var(--amber)', color: l.school ? '#fff' : 'var(--ink)', borderRadius: l.school ? 8 : 999 }}>{i + 1}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <b>{l.title}</b>
              <div className="muted small">{l.sub}{!l.ok ? ' · sem endereço no mapa' : ''}</div>
            </div>
            <button className="btn ghost sm" aria-label="Subir" onClick={() => move(i, -1)} disabled={i === 0}>↑</button>
            <button className="btn ghost sm" aria-label="Descer" onClick={() => move(i, 1)} disabled={i === plan.length - 1}>↓</button>
          </div>
        ); })}
      </div>
      <div className="row wrap">
        <button className="btn" onClick={save}>Salvar ordem (ida e volta)</button>
        {saved && <span className="small" style={{ color: 'var(--success)', fontWeight: 700 }}>Salvo. O motorista já vê esta ordem.</span>}
      </div>
    </div>
  );
}

function SchoolsTab({ company, schools, students, reload }: { company: Company; schools: School[]; students: Student[]; reload: () => void }) {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [f, setF] = useState({ name: '', address: '', lat: null as number | null, lng: null as number | null, entry: '', exit: '' });
  const [err, setErr] = useState('');
  function open(s?: School) {
    setErr('');
    setF(s ? { name: s.name, address: s.address ?? '', lat: s.lat, lng: s.lng, entry: s.entry_time?.slice(0, 5) ?? '', exit: s.exit_time?.slice(0, 5) ?? '' }
      : { name: '', address: '', lat: null, lng: null, entry: '', exit: '' });
    setEditing(s ? s.id : 'new');
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const row = { company_id: company.id, name: f.name.trim(), address: f.address.trim() || null, lat: f.lat, lng: f.lng, entry_time: f.entry || null, exit_time: f.exit || null };
    const { error } = editing === 'new' ? await supabase.from('schools').insert(row) : await supabase.from('schools').update(row).eq('id', editing!);
    if (error) { setErr('Não foi possível salvar.'); return; }
    setEditing(null); reload();
  }
  async function remove() {
    if (!confirm('Apagar esta escola? Os alunos ficam sem escola.')) return;
    await supabase.from('schools').delete().eq('id', editing!); setEditing(null); reload();
  }
  if (editing) return (
    <form className="card" onSubmit={save}>
      <h2>{editing === 'new' ? 'Nova escola' : 'Editar escola'}</h2>
      <label>Nome da escola<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <div className="grid2">
        <label>Entrada (manhã)<input type="time" value={f.entry} onChange={(e) => setF({ ...f, entry: e.target.value })} /></label>
        <label>Saída<input type="time" value={f.exit} onChange={(e) => setF({ ...f, exit: e.target.value })} /></label>
      </div>
      <p className="muted small">O horário de entrada é usado para estimar o horário de busca para pais que procuram van.</p>
      <AddressPicker value={{ address: f.address, lat: f.lat, lng: f.lng }} onChange={(v) => setF({ ...f, ...v })} />
      {err && <p className="error">{err}</p>}
      <div className="row wrap">
        <button className="btn">Salvar</button>
        <button type="button" className="btn ghost" onClick={() => setEditing(null)}>Cancelar</button>
        {editing !== 'new' && <button type="button" className="btn danger" onClick={remove}>Apagar</button>}
      </div>
    </form>
  );
  return (
    <div className="stack">
      <div className="row between"><h2>Escolas</h2><button className="btn sm" onClick={() => open()}>+ Nova escola</button></div>
      {schools.length === 0 && <div className="card muted">Nenhuma escola ainda.</div>}
      {schools.map((s) => (
        <button key={s.id} className="list-item" style={{ textAlign: 'left', cursor: 'pointer', font: 'inherit' }} onClick={() => open(s)}>
          <div style={{ flex: 1 }}>
            <b>{s.name}</b>
            <div className="muted small">{s.address ?? 'Sem endereço'} · {students.filter((x) => x.school_id === s.id).length} alunos{s.entry_time ? ` · entrada ${s.entry_time.slice(0, 5)}` : ''}{s.exit_time ? ` · saída ${s.exit_time.slice(0, 5)}` : ''}</div>
          </div>
          {s.lat == null && <span className="pill pending">Sem local</span>}
        </button>
      ))}
    </div>
  );
}

type GForm = { id?: string; name: string; email: string; phone: string; subscriber: boolean; hadLogin?: boolean; password?: string; cpf: string; payer: boolean };
const emptyG: GForm = { name: '', email: '', phone: '', subscriber: true, cpf: '', payer: true };
const fmtCpf = (d: string) => d.replace(/\D/g, '').slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
const emptyStudent = { name: '', grade: '', route_id: '', school_id: '', stop_order: 1, address: '', lat: null as number | null, lng: null as number | null, fee: '' };
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const parseMoney = (t: string) => { const v = Number(t.replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return t.trim() && Number.isFinite(v) ? v : null; };

function StudentsTab({ company, routes, schools, students, guardians, reload }: { company: Company; routes: Route[]; schools: School[]; students: Student[]; guardians: Guardian[]; reload: () => void }) {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [f, setF] = useState(emptyStudent);
  const [gs, setGs] = useState<GForm[]>([]);
  const [err, setErr] = useState('');
  const [filter, setFilter] = useState('');

  function open(s?: Student) {
    setErr('');
    if (!s) { setF({ ...emptyStudent, route_id: filter || routes[0]?.id || '' }); setGs([{ ...emptyG }]); setEditing('new'); return; }
    setF({ name: s.name, grade: s.grade ?? '', route_id: s.route_id ?? '', school_id: s.school_id ?? '', stop_order: s.stop_order, address: s.address ?? '', lat: s.lat, lng: s.lng, fee: s.monthly_fee != null ? String(s.monthly_fee).replace('.', ',') : '' });
    const mine = guardians.filter((g) => g.student_id === s.id).map((g) => ({ id: g.id, name: g.name ?? '', email: g.email ?? '', phone: g.phone ?? '', subscriber: g.subscriber, hadLogin: g.subscriber && !!g.email, cpf: g.cpf ? fmtCpf(g.cpf) : '', payer: g.payer }));
    setGs(mine.length ? mine : [{ ...emptyG }]);
    setEditing(s.id);
  }
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr('');
    const bad = gs.find((g) => g.subscriber && !g.email.trim());
    if (bad) { setErr(`Assinante precisa de e-mail de login${bad.name ? ` (${bad.name})` : ''}. Ou marque como não assinante.`); return; }
    const badCpf = gs.find((g) => g.cpf.trim() && g.cpf.replace(/\D/g, '').length !== 11);
    if (badCpf) { setErr(`CPF incompleto${badCpf.name ? ` (${badCpf.name})` : ''}.`); return; }
    const row = { company_id: company.id, name: f.name.trim(), grade: f.grade.trim() || null, route_id: f.route_id || null, school_id: f.school_id || null,
      stop_order: Number(f.stop_order) || 0, address: f.address.trim() || null, lat: f.lat, lng: f.lng, monthly_fee: parseMoney(f.fee) };
    let sid = editing as string;
    if (editing === 'new') {
      const { data, error } = await supabase.from('students').insert(row).select('id').single();
      if (error) { setErr('Não foi possível salvar.'); return; }
      sid = data.id;
    } else {
      const { error } = await supabase.from('students').update(row).eq('id', sid);
      if (error) { setErr('Não foi possível salvar.'); return; }
    }
    const keep = gs.filter((g) => g.email.trim() || g.name.trim() || g.phone.trim());
    const existing = guardians.filter((g) => g.student_id === sid);
    const removed = existing.filter((g) => !keep.some((k) => k.id === g.id));
    if (removed.length) await supabase.from('student_guardians').delete().in('id', removed.map((g) => g.id));
    for (const g of keep) {
      const r = { student_id: sid, email: g.email.trim().toLowerCase() || null, name: g.name.trim() || null, phone: g.phone.trim() || null, subscriber: g.subscriber, cpf: g.cpf.replace(/\D/g, '') || null, payer: g.payer };
      const { error } = g.id ? await supabase.from('student_guardians').update(r).eq('id', g.id) : await supabase.from('student_guardians').insert(r);
      if (error) { setErr(`Não foi possível salvar o responsável ${r.name ?? r.email ?? ''}.`); reload(); return; }
      if (g.subscriber && r.email && g.password) {
        const res = await adminUsers({ action: 'create_user', company_id: company.id, email: r.email, password: g.password, name: r.name });
        if (res.error) { setErr(`Login de ${r.email} não criado: ${res.error}`); reload(); return; }
        if (res.user_created === false) alert(`${r.email} já tinha login. A senha não foi alterada.`);
      }
    }
    setEditing(null); reload();
  }
  async function resetPassword(email: string) {
    if (!confirm(`Resetar a senha de ${email} para 123456? No próximo login, ele terá que criar uma senha nova.`)) return;
    const r = await adminUsers({ action: 'reset_password', company_id: company.id, email });
    alert(r.error ?? `Senha de ${email} resetada para 123456. No próximo login, será pedida uma senha nova.`);
  }
  async function remove() {
    if (!confirm('Apagar este aluno?')) return;
    await supabase.from('students').delete().eq('id', editing!); setEditing(null); reload();
  }

  if (editing) return (
    <form className="card" onSubmit={save}>
      <h2>{editing === 'new' ? 'Novo aluno' : 'Editar aluno'}</h2>
      <div className="grid2 resp">
        <label>Nome do aluno<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>Série / turma<input value={f.grade} onChange={(e) => setF({ ...f, grade: e.target.value })} placeholder="Ex.: 3º ano B" /></label>
        <label>Rota
          <select value={f.route_id} onChange={(e) => setF({ ...f, route_id: e.target.value })}>
            <option value="">Sem rota</option>
            {routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
        <label>Escola
          <select value={f.school_id} onChange={(e) => setF({ ...f, school_id: e.target.value })}>
            <option value="">Selecione</option>
            {schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label>Mensalidade (R$)<input inputMode="decimal" value={f.fee} onChange={(e) => setF({ ...f, fee: e.target.value })} placeholder="Ex.: 450,00" /></label>
      </div>
      <p className="muted small">A mensalidade é o valor que a família paga à van por este aluno. Cada aluno pode ter um valor diferente.</p>
      <h3>Endereço de embarque</h3>
      <AddressPicker value={{ address: f.address, lat: f.lat, lng: f.lng }} onChange={(v) => setF({ ...f, ...v })} />
      <h3>Responsáveis</h3>
      <p className="muted small"><b>Assinante</b> acompanha a van pelo app: entra com o e-mail e a senha e vê só este aluno. <b>Não assinante</b> fica só como contato da empresa, sem acesso ao app.</p>
      {gs.map((g, i) => {
        const set = (v: Partial<GForm>) => setGs(gs.map((x, j) => j === i ? { ...x, ...v } : x));
        return (
        <div key={i} className="grid2 resp" style={{ borderTop: '1px solid var(--hairline)', paddingTop: 12 }}>
          <div className="seg" role="radiogroup" aria-label="Assinatura" style={{ gridColumn: '1 / -1' }}>
            <button type="button" role="radio" aria-checked={g.subscriber} className={g.subscriber ? 'on' : ''} onClick={() => set({ subscriber: true })}>Assinante</button>
            <button type="button" role="radio" aria-checked={!g.subscriber} className={!g.subscriber ? 'on' : ''} onClick={() => set({ subscriber: false })}>Não assinante</button>
          </div>
          <label>Nome<input value={g.name} required={!g.subscriber && !g.phone} onChange={(e) => set({ name: e.target.value })} /></label>
          <label>{g.subscriber ? 'E-mail de login' : 'E-mail (opcional)'}<input type="email" required={g.subscriber} value={g.email} onChange={(e) => set({ email: e.target.value })} /></label>
          <label>Telefone<input type="tel" value={g.phone} onChange={(e) => set({ phone: e.target.value })} /></label>
          <label>CPF {g.payer ? '(obrigatório para cobrar por Pix)' : '(opcional)'}<input inputMode="numeric" value={g.cpf} onChange={(e) => set({ cpf: fmtCpf(e.target.value) })} placeholder="000.000.000-00" /></label>
          <label className="row" style={{ gap: 8, alignItems: 'center', flexDirection: 'row' }}>
            <input type="checkbox" checked={g.payer} style={{ width: 20, height: 20 }}
              onChange={(e) => setGs(gs.map((x, j) => j === i ? { ...x, payer: e.target.checked } : e.target.checked ? { ...x, payer: false } : x))} />
            Responsável financeiro (recebe a cobrança da mensalidade)
          </label>
          {!g.subscriber ? (
            <p className="muted small" style={{ alignSelf: 'end', margin: 0 }}>Sem acesso ao app: não vê a van nem recebe avisos.</p>
          ) : g.hadLogin && g.email ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, justifyContent: 'flex-end' }}>
              <span className="small" style={{ fontWeight: 600 }}>Login: {g.email}</span>
              <button type="button" className="btn ghost sm" onClick={() => resetPassword(g.email)}>Resetar senha (volta para 123456)</button>
            </div>
          ) : (
            <label>Senha de acesso<input minLength={6} value={g.password ?? ''} onChange={(e) => set({ password: e.target.value })} placeholder="Mín. 6 caracteres (se ainda não tem login)" /></label>
          )}
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <button type="button" className="btn ghost sm" onClick={() => setGs(gs.filter((_, j) => j !== i))}>Remover responsável</button>
          </div>
        </div>
        );
      })}
      <button type="button" className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setGs([...gs, { ...emptyG }])}>+ Adicionar responsável</button>
      {err && <p className="error">{err}</p>}
      <div className="row wrap">
        <button className="btn">Salvar</button>
        <button type="button" className="btn ghost" onClick={() => setEditing(null)}>Cancelar</button>
        {editing !== 'new' && <button type="button" className="btn danger" onClick={remove}>Apagar</button>}
      </div>
    </form>
  );

  const list = students.filter((s) => !filter || s.route_id === filter);
  return (
    <div className="stack">
      <div className="row between wrap">
        <h2>Alunos</h2>
        <div className="row">
          <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filtrar por rota" style={{ width: 'auto' }}>
            <option value="">Todas as rotas</option>
            {routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <button className="btn sm" onClick={() => open()}>+ Novo aluno</button>
        </div>
      </div>
      {list.length === 0 && <div className="card muted">Nenhum aluno aqui.</div>}
      {list.map((s) => (
        <button key={s.id} className="list-item" style={{ textAlign: 'left', cursor: 'pointer', font: 'inherit' }} onClick={() => open(s)}>
          <div className="num" style={{ background: 'var(--amber)', color: 'var(--ink)' }}>{s.name.charAt(0)}</div>
          <div style={{ flex: 1 }}>
            <b>{s.name}</b>
            <div className="muted small">{schools.find((x) => x.id === s.school_id)?.name ?? 'Sem escola'} · {routes.find((r) => r.id === s.route_id)?.name ?? 'Sem rota'} · {guardians.filter((g) => g.student_id === s.id).map((g) => g.name || g.email).join(', ') || 'sem responsável'}</div>
          </div>
          {guardians.some((g) => g.student_id === s.id && g.subscriber)
            ? <span className="pill ok">Assinante</span>
            : guardians.some((g) => g.student_id === s.id) && <span className="pill pending">Não assinante</span>}
          <span className="small" style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{s.monthly_fee != null ? brl(Number(s.monthly_fee)) : <span className="muted">sem valor</span>}</span>
          {s.lat == null && <span className="pill pending">Sem local</span>}
        </button>
      ))}
    </div>
  );
}
