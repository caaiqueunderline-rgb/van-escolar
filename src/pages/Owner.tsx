import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../supabase';
import { TopBar } from '../App';
import MapView, { type Pin } from '../components/MapView';
import type { Company, Guardian, Route, Student, Trip } from '../types';
import { geocode, hhmm, startOfToday } from '../lib';
import { adminUsers } from '../api';

export default function Owner({ session }: { session: Session }) {
  const [company, setCompany] = useState<Company | null | undefined>(undefined);
  const [tab, setTab] = useState<'live' | 'routes' | 'students'>('live');
  const [routes, setRoutes] = useState<Route[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [guardians, setGuardians] = useState<Guardian[]>([]);

  useEffect(() => {
    supabase.from('companies').select('*').eq('owner_id', session.user.id).order('created_at').limit(1)
      .then(({ data }) => setCompany(data?.[0] ?? null));
  }, [session.user.id]);

  const reload = useCallback(async () => {
    if (!company) return;
    const [r, s] = await Promise.all([
      supabase.from('routes').select('*').eq('company_id', company.id).order('name'),
      supabase.from('students').select('*').eq('company_id', company.id).order('stop_order')
    ]);
    setRoutes(r.data ?? []); setStudents(s.data ?? []);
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
        <button className={`tab${tab === 'students' ? ' on' : ''}`} onClick={() => setTab('students')}>Alunos ({students.length})</button>
      </nav>
      {tab === 'live' && <Live routes={routes} />}
      {tab === 'routes' && <RoutesTab company={company} routes={routes} reload={reload} />}
      {tab === 'students' && <StudentsTab company={company} routes={routes} students={students} guardians={guardians} reload={reload} />}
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

const emptyRoute = { name: '', shift: 'ida' as 'ida' | 'volta', school_name: '', address: '', lat: null as number | null, lng: null as number | null, driver_name: '', driver_email: '', driver_password: '', van_plate: '' };

function RoutesTab({ company, routes, reload }: { company: Company; routes: Route[]; reload: () => void }) {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [f, setF] = useState(emptyRoute);
  const [err, setErr] = useState('');
  function open(r?: Route) {
    setErr('');
    if (!r) { setF(emptyRoute); setEditing('new'); return; }
    setF({ name: r.name, shift: r.shift, school_name: r.school_name, address: '', lat: r.school_lat, lng: r.school_lng, driver_name: r.driver_name ?? '', driver_email: r.driver_email ?? '', driver_password: '', van_plate: r.van_plate ?? '' });
    setEditing(r.id);
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const row = { company_id: company.id, name: f.name.trim(), shift: f.shift, school_name: f.school_name.trim(), school_lat: f.lat, school_lng: f.lng,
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
  async function remove() {
    if (!confirm('Apagar esta rota? Os alunos ficam sem rota.')) return;
    await supabase.from('routes').delete().eq('id', editing!); setEditing(null); reload();
  }
  if (editing) return (
    <form className="card" onSubmit={save}>
      <h2>{editing === 'new' ? 'Nova rota' : 'Editar rota'}</h2>
      <div className="grid2 resp">
        <label>Nome da rota<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: Manhã – Colégio Alfa (ida e volta)" /></label>
        <label>Escola<input required value={f.school_name} onChange={(e) => setF({ ...f, school_name: e.target.value })} /></label>
        <label>Placa da van<input value={f.van_plate} onChange={(e) => setF({ ...f, van_plate: e.target.value })} placeholder="ABC1D23" /></label>
        <label>Nome do motorista<input value={f.driver_name} onChange={(e) => setF({ ...f, driver_name: e.target.value })} /></label>
        <label>E-mail do motorista<input type="email" value={f.driver_email} onChange={(e) => setF({ ...f, driver_email: e.target.value })} placeholder="Ele entra no app com este e-mail" /></label>
        <label>Senha do motorista<input value={f.driver_password} minLength={6} onChange={(e) => setF({ ...f, driver_password: e.target.value })} placeholder="Só para criar o login (mín. 6)" /></label>
      </div>
      <h3>Localização da escola</h3>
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
      <div className="row between"><h2>Rotas</h2><button className="btn sm" onClick={() => open()}>+ Nova rota</button></div>
      {routes.length === 0 && <div className="card muted">Nenhuma rota ainda.</div>}
      {routes.map((r) => (
        <button key={r.id} className="list-item" style={{ textAlign: 'left', cursor: 'pointer', font: 'inherit' }} onClick={() => open(r)}>
          <div style={{ flex: 1 }}>
            <b>{r.name}</b>
            <div className="muted small">{r.school_name} · {r.driver_name ?? 'sem motorista'} {r.driver_email ? `(${r.driver_email})` : ''}</div>
          </div>
          <span className="small muted">Editar</span>
        </button>
      ))}
    </div>
  );
}

type GForm = { id?: string; name: string; email: string; phone: string; password?: string };
const emptyStudent = { name: '', grade: '', route_id: '', stop_order: 1, address: '', lat: null as number | null, lng: null as number | null };

function StudentsTab({ company, routes, students, guardians, reload }: { company: Company; routes: Route[]; students: Student[]; guardians: Guardian[]; reload: () => void }) {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [f, setF] = useState(emptyStudent);
  const [gs, setGs] = useState<GForm[]>([]);
  const [err, setErr] = useState('');
  const [filter, setFilter] = useState('');

  function open(s?: Student) {
    setErr('');
    if (!s) { setF({ ...emptyStudent, route_id: filter || routes[0]?.id || '' }); setGs([{ name: '', email: '', phone: '' }]); setEditing('new'); return; }
    setF({ name: s.name, grade: s.grade ?? '', route_id: s.route_id ?? '', stop_order: s.stop_order, address: s.address ?? '', lat: s.lat, lng: s.lng });
    const mine = guardians.filter((g) => g.student_id === s.id).map((g) => ({ id: g.id, name: g.name ?? '', email: g.email, phone: g.phone ?? '' }));
    setGs(mine.length ? mine : [{ name: '', email: '', phone: '' }]);
    setEditing(s.id);
  }
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr('');
    const row = { company_id: company.id, name: f.name.trim(), grade: f.grade.trim() || null, route_id: f.route_id || null,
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
        <label>Ordem na rota<input type="number" min={0} value={f.stop_order} onChange={(e) => setF({ ...f, stop_order: Number(e.target.value) })} /></label>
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
          <label>Senha de acesso<input minLength={6} value={g.password ?? ''} onChange={(e) => setGs(gs.map((x, j) => j === i ? { ...x, password: e.target.value } : x))} placeholder={g.id ? 'Já tem login' : 'Mín. 6 caracteres'} /></label>
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <button type="button" className="btn ghost sm" onClick={() => setGs(gs.filter((_, j) => j !== i))}>Remover</button>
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
          <div className="num" style={{ background: 'var(--amber)', color: 'var(--ink)' }}>{s.stop_order}</div>
          <div style={{ flex: 1 }}>
            <b>{s.name}</b>
            <div className="muted small">{routes.find((r) => r.id === s.route_id)?.name ?? 'Sem rota'} · {guardians.filter((g) => g.student_id === s.id).map((g) => g.name || g.email).join(', ') || 'sem responsável'}</div>
          </div>
          {s.lat == null && <span className="pill pending">Sem local</span>}
        </button>
      ))}
    </div>
  );
}
