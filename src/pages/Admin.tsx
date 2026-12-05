import { useEffect, useState } from 'react';
import { supabase } from '../supabase';
import { TopBar } from '../App';
import { adminUsers } from '../api';
import MapView, { type Pin } from '../components/MapView';
import { hhmm, startOfToday } from '../lib';
import type { Company } from '../types';

type C = Company & { owner_email: string | null; owner_name: string | null; phone: string | null; active: boolean; created_at: string };
type Stat = { company_id: string; vans: number; drivers: number; students: number; schools: number; guardians: number; active_trips: number };
const sum = (l: Stat[], k: keyof Omit<Stat, 'company_id'>) => l.reduce((a, x) => a + x[k], 0);
const empty = { name: '', owner_name: '', email: '', phone: '', password: '' };

function LiveFleet({ companies }: { companies: C[] }) {
  const [trips, setTrips] = useState<any[]>([]);
  const [routes, setRoutes] = useState<any[]>([]);
  const [running, setRunning] = useState(0);
  const [busy, setBusy] = useState(false);
  async function load() {
    const [t, r, d] = await Promise.all([
      supabase.from('trips').select('*').eq('status', 'active').gte('started_at', startOfToday()),
      supabase.from('routes').select('id, name, company_id, van_plate'),
      supabase.rpc('demo_running')
    ]);
    setTrips(t.data ?? []); setRoutes(r.data ?? []); setRunning(d.data ?? 0);
  }
  useEffect(() => {
    load();
    const ch = supabase.channel('admin-fleet').on('postgres_changes', { event: '*', schema: 'public', table: 'trips' }, (p) => {
      const t = p.new as any;
      setTrips((cur) => {
        const others = cur.filter((x) => x.id !== t.id);
        return t.status === 'active' ? [...others, t] : others;
      });
    }).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, []);
  async function start() { setBusy(true); await supabase.rpc('demo_start'); await load(); setBusy(false); }
  async function stop() { setBusy(true); await supabase.rpc('demo_stop'); await load(); setBusy(false); }
  const colors = ['#F2A900', '#1E7F46', '#2B6CB0', '#B3261E'];
  const pins: Pin[] = trips.filter((t) => t.last_lat != null).map((t) => {
    const r = routes.find((x) => x.id === t.route_id);
    const ci = companies.findIndex((c) => c.id === r?.company_id);
    const c = companies[ci];
    return { id: t.id, lat: t.last_lat, lng: t.last_lng, num: r?.name?.match(/\d+/)?.[0] ?? 'V', color: colors[Math.max(0, ci) % colors.length],
      label: `${c?.name ?? ''} · ${r?.name ?? 'Van'} · ${t.driver_name ?? ''}${t.last_at ? ` · ${hhmm(t.last_at)}` : ''}` };
  });
  return (
    <div className="card">
      <div className="row between wrap">
        <div>
          <h2>Frota ao vivo</h2>
          <p className="muted small">{trips.length} van{trips.length === 1 ? '' : 's'} em rota agora{running ? ` · simulação ativa (${running})` : ''}</p>
        </div>
        <div className="row wrap">
          <button className="btn sm" onClick={start} disabled={busy}>{running ? 'Reiniciar simulação' : 'Iniciar simulação de apresentação'}</button>
          {running > 0 && <button className="btn ghost sm" onClick={stop} disabled={busy}>Parar</button>}
        </div>
      </div>
      <MapView pins={pins} tall />
      <div className="row wrap small">
        {companies.map((c, i) => <span key={c.id} className="row" style={{ gap: 6 }}><span className="dot" style={{ background: colors[i % colors.length] }} />{c.name}</span>)}
      </div>
      <p className="muted small">A simulação coloca as vans das empresas de demonstração para rodar a rota da ida: andam no mapa, marcam embarques (às vezes uma falta) e deixam os alunos nas escolas. Leva uns 10 minutos.</p>
    </div>
  );
}

function Totals({ companies, stats }: { companies: C[]; stats: Stat[] }) {
  const tiles = [
    ['Empresas', companies.filter((c) => c.active).length],
    ['Vans', sum(stats, 'vans')],
    ['Motoristas', sum(stats, 'drivers')],
    ['Alunos', sum(stats, 'students')],
    ['Responsáveis', sum(stats, 'guardians')],
    ['Em rota agora', sum(stats, 'active_trips')]
  ] as const;
  return (
    <div className="stats" role="list" aria-label="Números da plataforma">
      {tiles.map(([k, v]) => <div key={k} className="stat" role="listitem"><b>{v}</b><span>{k}</span></div>)}
    </div>
  );
}

export default function Admin() {
  const [list, setList] = useState<C[]>([]);
  const [stats, setStats] = useState<Record<string, Stat>>({});
  const [f, setF] = useState(empty);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [reset, setReset] = useState({ email: '', password: '' });
  const [resetMsg, setResetMsg] = useState('');

  async function load() {
    const { data } = await supabase.from('companies').select('*').order('created_at', { ascending: false });
    setList((data ?? []) as C[]);
    const { data: st } = await supabase.rpc('platform_stats');
    setStats(Object.fromEntries(((st ?? []) as Stat[]).map((x) => [x.company_id, x])));
  }
  useEffect(() => { load(); }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault(); setErr(''); setMsg(''); setBusy(true);
    const r = await adminUsers({ action: 'create_company', name: f.name, owner_name: f.owner_name, email: f.email, phone: f.phone, password: f.password });
    setBusy(false);
    if (r.error) { setErr(r.error); return; }
    setMsg(r.user_created ? `Empresa criada. Login: ${f.email.toLowerCase()} / senha que você definiu.` : `Empresa criada. ${f.email} já tinha login: a senha dele não mudou.`);
    setF(empty); setOpen(false); load();
  }
  async function toggle(c: C) {
    await supabase.from('companies').update({ active: !c.active }).eq('id', c.id); load();
  }
  async function doReset(e: React.FormEvent) {
    e.preventDefault(); setResetMsg('');
    const r = await adminUsers({ action: 'reset_password', email: reset.email, password: reset.password });
    setResetMsg(r.error ?? 'Senha alterada.');
    if (!r.error) setReset({ email: '', password: '' });
  }

  return (
    <div className="app wide">
      <TopBar title="Administração" />
      <div className="row between wrap">
        <h1>Empresas de transporte</h1>
        <button className="btn" onClick={() => { setOpen(!open); setErr(''); }}>{open ? 'Fechar' : '+ Nova empresa'}</button>
      </div>
      {msg && <div className="notice">{msg}</div>}
      {open && (
        <form className="card" onSubmit={create}>
          <h2>Nova empresa</h2>
          <div className="grid2 resp">
            <label>Nome da empresa<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <label>Telefone<input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
            <label>Nome do responsável<input required value={f.owner_name} onChange={(e) => setF({ ...f, owner_name: e.target.value })} /></label>
            <label>E-mail de login<input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
            <label>Senha inicial<input required minLength={6} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} placeholder="mínimo 6 caracteres" /></label>
          </div>
          {err && <p className="error">{err}</p>}
          <button className="btn" disabled={busy}>{busy ? 'Criando…' : 'Criar empresa e login'}</button>
        </form>
      )}
      <Totals companies={list} stats={Object.values(stats)} />
      <LiveFleet companies={list} />
      {list.length === 0 && <div className="card muted">Nenhuma empresa cadastrada.</div>}
      {list.map((c) => (
        <div key={c.id} className="list-item">
          <div className="dot" style={{ background: c.active ? '#1E7F46' : '#B8B2A6' }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <b>{c.name}</b>
            <div className="muted small">{c.owner_name ?? ''} · {c.owner_email ?? ''} {c.phone ? `· ${c.phone}` : ''}</div>
            <div className="muted small">{stats[c.id]?.vans ?? 0} vans · {stats[c.id]?.drivers ?? 0} motoristas · {stats[c.id]?.students ?? 0} alunos · {stats[c.id]?.schools ?? 0} escolas{stats[c.id]?.active_trips ? ` · ${stats[c.id].active_trips} em rota agora` : ''}</div>
          </div>
          <button className="btn ghost sm" onClick={() => toggle(c)}>{c.active ? 'Desativar' : 'Ativar'}</button>
        </div>
      ))}
      <form className="card" onSubmit={doReset}>
        <h2>Trocar senha de um usuário</h2>
        <div className="grid2 resp">
          <label>E-mail<input type="email" required value={reset.email} onChange={(e) => setReset({ ...reset, email: e.target.value })} /></label>
          <label>Nova senha<input required minLength={6} value={reset.password} onChange={(e) => setReset({ ...reset, password: e.target.value })} /></label>
        </div>
        <button className="btn ghost">Trocar senha</button>
        {resetMsg && <p className="small">{resetMsg}</p>}
      </form>
    </div>
  );
}
