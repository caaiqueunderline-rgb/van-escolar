import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../supabase';
import { TopBar } from '../App';
import MapView, { type Pin } from '../components/MapView';
import type { Company, Guardian, PlanStop, Route, School, Student, Trip } from '../types';
import { buildPlan, feasible, optimize, planStats, predecessors, routeLine, stopKey, stopPoint, type Dir } from '../plan';
import { geocode, hhmm, startOfToday } from '../lib';
import { adminUsers } from '../api';

export default function Owner({ session }: { session: Session }) {
  const [company, setCompany] = useState<Company | null | undefined>(undefined);
  const [tab, setTab] = useState<'live' | 'routes' | 'schools' | 'students'>('live');
  const [schools, setSchools] = useState<School[]>([]);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [guardians, setGuardians] = useState<Guardian[]>([]);

  useEffect(() => {
    supabase.from('companies').select('*').eq('owner_id', session.user.id).order('created_at').limit(1)
      .then(({ data }) => setCompany(data?.[0] ?? null));
  }, [session.user.id]);

  const reload = useCallback(async () => {
    if (!company) return;
    const [r, s, sc] = await Promise.all([
      supabase.from('routes').select('*').eq('company_id', company.id).order('name'),
      supabase.from('students').select('*').eq('company_id', company.id).order('stop_order'),
      supabase.from('schools').select('*').eq('company_id', company.id).order('name')
    ]);
    setRoutes(r.data ?? []); setStudents(s.data ?? []); setSchools(sc.data ?? []);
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
        <button className={`tab${tab === 'live' ? ' on' : ''}`} onClick={() => setTab('live')}>Ao vivo</button>
        <button className={`tab${tab === 'routes' ? ' on' : ''}`} onClick={() => setTab('routes')}>Rotas ({routes.length})</button>
        <button className={`tab${tab === 'schools' ? ' on' : ''}`} onClick={() => setTab('schools')}>Escolas ({schools.length})</button>
        <button className={`tab${tab === 'students' ? ' on' : ''}`} onClick={() => setTab('students')}>Alunos ({students.length})</button>
      </nav>
      {tab === 'live' && <Live routes={routes} />}
      {tab === 'routes' && <RoutesTab company={company} routes={routes} students={students} schools={schools} reload={reload} />}
      {tab === 'schools' && <SchoolsTab company={company} schools={schools} students={students} reload={reload} />}
      {tab === 'students' && <StudentsTab company={company} routes={routes} schools={schools} students={students} guardians={guardians} reload={reload} />}
    </div>
  );
}

function Live({ routes }: { routes: Route[] }) {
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
      {routes.length === 0 && <div className="notice">Comece cadastrando uma rota na aba <b>Rotas</b>.</div>}
      {routes.map((r) => {
        const t = trips.find((x) => x.route_id === r.id);
        return (
          <div key={r.id} className="list-item">
            <div className="dot" style={{ background: t?.status === 'active' ? '#1E7F46' : '#CFC8B8' }} />
            <div style={{ flex: 1 }}>
              <b>{r.name}</b>
              <div className="muted small">{r.driver_name ?? 'Sem motorista'} · {r.van_plate ?? 'sem placa'}</div>
            </div>
            <span className="small muted">{!t ? 'Não iniciada' : t.status === 'active' ? `Em rota desde ${hhmm(t.started_at)}` : `Encerrada ${t.ended_at ? hhmm(t.ended_at) : ''}`}</span>
          </div>
        );
      })}
    </div>
  );
}

function AddressPicker({ value, onChange }: { value: { address: string; lat: number | null; lng: number | null }; onChange: (v: { address: string; lat: number | null; lng: number | null }) => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function find() {
    if (!value.address.trim()) return;
    setBusy(true); setMsg('');
    try {
      const r = await geocode(value.address);
      if (r) onChange({ ...value, lat: r.lat, lng: r.lng }); else setMsg('Endereço não encontrado. Toque no mapa para marcar o local.');
    } catch { setMsg('Falha na busca. Toque no mapa para marcar o local.'); }
    setBusy(false);
  }
  return (
    <div className="stack">
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <label style={{ flex: 1 }}>Endereço
          <input value={value.address} onChange={(e) => onChange({ ...value, address: e.target.value })} placeholder="Rua, número, bairro, cidade" />
        </label>
        <button type="button" className="btn ghost sm" style={{ minHeight: 46 }} onClick={find} disabled={busy}>{busy ? 'Buscando…' : 'Localizar'}</button>
      </div>
      {msg && <p className="error">{msg}</p>}
      <MapView pins={value.lat != null ? [{ id: 'p', lat: value.lat, lng: value.lng!, label: 'Local', color: '#F2A900', highlight: true }] : []}
        onPick={(lat, lng) => onChange({ ...value, lat, lng })} />
      <p className="muted small">{value.lat != null ? 'Local marcado. Toque no mapa para ajustar.' : 'Busque o endereço ou toque no mapa para marcar o local.'}</p>
    </div>
  );
}

const emptyRoute = { name: '', address: '', lat: null as number | null, lng: null as number | null, driver_name: '', driver_email: '', driver_password: '', van_plate: '' };

function RoutesTab({ company, routes, students, schools, reload }: { company: Company; routes: Route[]; students: Student[]; schools: School[]; reload: () => void }) {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [planning, setPlanning] = useState<Route | null>(null);
  const [f, setF] = useState(emptyRoute);
  const [err, setErr] = useState('');
  function open(r?: Route) {
    setErr('');
    if (!r) { setF(emptyRoute); setEditing('new'); return; }
    setF({ name: r.name, address: r.start_address ?? '', lat: r.start_lat, lng: r.start_lng, driver_name: r.driver_name ?? '', driver_email: r.driver_email ?? '', driver_password: '', van_plate: r.van_plate ?? '' });
    setEditing(r.id);
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const row = { company_id: company.id, name: f.name.trim(), start_address: f.address.trim() || null, start_lat: f.lat, start_lng: f.lng,
      driver_name: f.driver_name.trim() || null, driver_email: f.driver_email.trim().toLowerCase() || null, van_plate: f.van_plate.trim().toUpperCase() || null };
    const { error } = editing === 'new' ? await supabase.from('routes').insert(row) : await supabase.from('routes').update(row).eq('id', editing!);
    if (error) { setErr('Não foi possível salvar.'); return; }
    if (row.driver_email && f.driver_password) {
      const r = await adminUsers({ action: 'create_user', company_id: company.id, email: row.driver_email, password: f.driver_password, name: row.driver_name });
      if (r.error) { setErr(`Rota salva, mas o login do motorista falhou: ${r.error}`); reload(); return; }
      if (r.user_created === false) alert(`${row.driver_email} já tinha login. A senha dele não foi alterada.`);
    }
    setEditing(null); reload();
  }
  async function resetDriver() {
    const email = f.driver_email.trim().toLowerCase();
    if (!confirm(`Resetar a senha de ${email} para 123456? No próximo login, ele terá que criar uma senha nova.`)) return;
    const r = await adminUsers({ action: 'reset_password', company_id: company.id, email });
    alert(r.error ?? `Senha de ${email} resetada para 123456.`);
  }
  async function remove() {
    if (!confirm('Apagar esta rota? Os alunos ficam sem rota.')) return;
    await supabase.from('routes').delete().eq('id', editing!); setEditing(null); reload();
  }
  if (planning) return <Planner route={planning} students={students} schools={schools} onClose={() => { setPlanning(null); reload(); }} />;
  if (editing) return (
    <form className="card" onSubmit={save}>
      <h2>{editing === 'new' ? 'Nova rota' : 'Editar rota'}</h2>
      <p className="muted small">Uma rota é uma van com seus alunos. Ela vale para a ida e para a volta, e pode passar por várias escolas.</p>
      <div className="grid2 resp">
        <label>Nome da rota<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: Manhã – Vila Mariana" /></label>
        <label>Placa da van<input value={f.van_plate} onChange={(e) => setF({ ...f, van_plate: e.target.value })} placeholder="ABC1D23" /></label>
        <label>Nome do motorista<input value={f.driver_name} onChange={(e) => setF({ ...f, driver_name: e.target.value })} /></label>
        <label>E-mail do motorista<input type="email" value={f.driver_email} onChange={(e) => setF({ ...f, driver_email: e.target.value })} placeholder="Ele entra no app com este e-mail" /></label>
        <label>Senha do motorista<input value={f.driver_password} minLength={6} onChange={(e) => setF({ ...f, driver_password: e.target.value })} placeholder="Só para criar o login (mín. 6)" /></label>
      </div>
      <h3>Ponto de partida (garagem)</h3>
      <AddressPicker value={{ address: f.address, lat: f.lat, lng: f.lng }} onChange={(v) => setF({ ...f, ...v })} />
      {err && <p className="error">{err}</p>}
      <div className="row wrap">
        <button className="btn">Salvar</button>
        <button type="button" className="btn ghost" onClick={() => setEditing(null)}>Cancelar</button>
        {editing !== 'new' && f.driver_email && <button type="button" className="btn ghost" onClick={resetDriver}>Resetar senha do motorista</button>}
        {editing !== 'new' && <button type="button" className="btn danger" onClick={remove}>Apagar</button>}
      </div>
    </form>
  );
  return (
    <div className="stack">
      <div className="row between"><h2>Rotas</h2><button className="btn sm" onClick={() => open()}>+ Nova rota</button></div>
      {routes.length === 0 && <div className="card muted">Nenhuma rota ainda.</div>}
      {routes.map((r) => {
        const st = students.filter((s) => s.route_id === r.id);
        const sc = [...new Set(st.map((s) => s.school_id).filter(Boolean))].length;
        return (
          <div key={r.id} className="list-item wrap">
            <div style={{ flex: '1 1 220px' }}>
              <b>{r.name}</b>
              <div className="muted small">{st.length} alunos · {sc} escola{sc === 1 ? '' : 's'} · {r.driver_name ?? 'sem motorista'} {r.driver_email ? `(${r.driver_email})` : ''}</div>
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
  const [f, setF] = useState({ name: '', address: '', lat: null as number | null, lng: null as number | null });
  const [err, setErr] = useState('');
  function open(s?: School) {
    setErr('');
    setF(s ? { name: s.name, address: s.address ?? '', lat: s.lat, lng: s.lng } : { name: '', address: '', lat: null, lng: null });
    setEditing(s ? s.id : 'new');
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const row = { company_id: company.id, name: f.name.trim(), address: f.address.trim() || null, lat: f.lat, lng: f.lng };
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
            <div className="muted small">{s.address ?? 'Sem endereço'} · {students.filter((x) => x.school_id === s.id).length} alunos</div>
          </div>
          {s.lat == null && <span className="pill pending">Sem local</span>}
        </button>
      ))}
    </div>
  );
}

type GForm = { id?: string; name: string; email: string; phone: string; password?: string };
const emptyStudent = { name: '', grade: '', route_id: '', school_id: '', stop_order: 1, address: '', lat: null as number | null, lng: null as number | null };

function StudentsTab({ company, routes, schools, students, guardians, reload }: { company: Company; routes: Route[]; schools: School[]; students: Student[]; guardians: Guardian[]; reload: () => void }) {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [f, setF] = useState(emptyStudent);
  const [gs, setGs] = useState<GForm[]>([]);
  const [err, setErr] = useState('');
  const [filter, setFilter] = useState('');

  function open(s?: Student) {
    setErr('');
    if (!s) { setF({ ...emptyStudent, route_id: filter || routes[0]?.id || '' }); setGs([{ name: '', email: '', phone: '' }]); setEditing('new'); return; }
    setF({ name: s.name, grade: s.grade ?? '', route_id: s.route_id ?? '', school_id: s.school_id ?? '', stop_order: s.stop_order, address: s.address ?? '', lat: s.lat, lng: s.lng });
    const mine = guardians.filter((g) => g.student_id === s.id).map((g) => ({ id: g.id, name: g.name ?? '', email: g.email, phone: g.phone ?? '' }));
    setGs(mine.length ? mine : [{ name: '', email: '', phone: '' }]);
    setEditing(s.id);
  }
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr('');
    const row = { company_id: company.id, name: f.name.trim(), grade: f.grade.trim() || null, route_id: f.route_id || null, school_id: f.school_id || null,
      stop_order: Number(f.stop_order) || 0, address: f.address.trim() || null, lat: f.lat, lng: f.lng };
    let sid = editing as string;
    if (editing === 'new') {
      const { data, error } = await supabase.from('students').insert(row).select('id').single();
      if (error) { setErr('Não foi possível salvar.'); return; }
      sid = data.id;
    } else {
      const { error } = await supabase.from('students').update(row).eq('id', sid);
      if (error) { setErr('Não foi possível salvar.'); return; }
    }
    const keep = gs.filter((g) => g.email.trim());
    const existing = guardians.filter((g) => g.student_id === sid);
    const removed = existing.filter((g) => !keep.some((k) => k.id === g.id));
    if (removed.length) await supabase.from('student_guardians').delete().in('id', removed.map((g) => g.id));
    for (const g of keep) {
      const r = { student_id: sid, email: g.email.trim().toLowerCase(), name: g.name.trim() || null, phone: g.phone.trim() || null };
      const { error } = g.id ? await supabase.from('student_guardians').update(r).eq('id', g.id) : await supabase.from('student_guardians').insert(r);
      if (error) { setErr(`Não foi possível salvar o responsável ${r.email}.`); reload(); return; }
      if (g.password) {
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
      </div>
      <h3>Endereço de embarque</h3>
      <AddressPicker value={{ address: f.address, lat: f.lat, lng: f.lng }} onChange={(v) => setF({ ...f, ...v })} />
      <h3>Responsáveis</h3>
      <p className="muted small">Eles entram no app com este e-mail e a senha, e veem só este aluno. Preencha a senha só para criar o login.</p>
      {gs.map((g, i) => (
        <div key={i} className="grid2 resp" style={{ borderTop: '1px solid var(--hairline)', paddingTop: 12 }}>
          <label>Nome<input value={g.name} onChange={(e) => setGs(gs.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} /></label>
          <label>E-mail<input type="email" value={g.email} onChange={(e) => setGs(gs.map((x, j) => j === i ? { ...x, email: e.target.value } : x))} /></label>
          <label>Telefone<input type="tel" value={g.phone} onChange={(e) => setGs(gs.map((x, j) => j === i ? { ...x, phone: e.target.value } : x))} /></label>
          {g.id ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, justifyContent: 'flex-end' }}>
              <span className="small" style={{ fontWeight: 600 }}>Login: {g.email}</span>
              <button type="button" className="btn ghost sm" onClick={() => resetPassword(g.email)}>Resetar senha (volta para 123456)</button>
            </div>
          ) : (
            <label>Senha de acesso<input minLength={6} value={g.password ?? ''} onChange={(e) => setGs(gs.map((x, j) => j === i ? { ...x, password: e.target.value } : x))} placeholder="Mín. 6 caracteres" /></label>
          )}
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <button type="button" className="btn ghost sm" onClick={() => setGs(gs.filter((_, j) => j !== i))}>Remover responsável</button>
          </div>
        </div>
      ))}
      <button type="button" className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setGs([...gs, { name: '', email: '', phone: '' }])}>+ Adicionar responsável</button>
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
          {s.lat == null && <span className="pill pending">Sem local</span>}
        </button>
      ))}
    </div>
  );
}
