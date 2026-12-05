import { useEffect, useState } from 'react';
import { supabase } from '../supabase';
import { TopBar } from '../App';
import { adminUsers } from '../api';
import type { Company } from '../types';

type C = Company & { owner_email: string | null; owner_name: string | null; phone: string | null; active: boolean; created_at: string };
const empty = { name: '', owner_name: '', email: '', phone: '', password: '' };

export default function Admin() {
  const [list, setList] = useState<C[]>([]);
  const [counts, setCounts] = useState<Record<string, { routes: number; students: number }>>({});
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
    const [r, s] = await Promise.all([
      supabase.from('routes').select('company_id'),
      supabase.from('students').select('company_id')
    ]);
    const c: Record<string, { routes: number; students: number }> = {};
    (r.data ?? []).forEach((x) => { (c[x.company_id] ??= { routes: 0, students: 0 }).routes++; });
    (s.data ?? []).forEach((x) => { (c[x.company_id] ??= { routes: 0, students: 0 }).students++; });
    setCounts(c);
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
      {list.length === 0 && <div className="card muted">Nenhuma empresa cadastrada.</div>}
      {list.map((c) => (
        <div key={c.id} className="list-item">
          <div className="dot" style={{ background: c.active ? '#1E7F46' : '#B8B2A6' }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <b>{c.name}</b>
            <div className="muted small">{c.owner_name ?? ''} · {c.owner_email ?? ''} {c.phone ? `· ${c.phone}` : ''}</div>
            <div className="muted small">{counts[c.id]?.routes ?? 0} rotas · {counts[c.id]?.students ?? 0} alunos</div>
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
