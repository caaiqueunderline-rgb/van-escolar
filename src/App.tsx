import { useEffect, useState } from 'react';
import { Routes, Route, Navigate, useNavigate, Link } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { disablePushOnThisDevice } from './push';
import Login from './pages/Login';
import Owner from './pages/Owner';
import Driver from './pages/Driver';
import Parent from './pages/Parent';

export type Roles = { owner: boolean; driver: boolean; parent: boolean };

export function TopBar({ title }: { title?: string }) {
  const nav = useNavigate();
  return (
    <header className="topbar">
      <Link to="/" className="brand" style={{ textDecoration: 'none' }}>
        <img src="icon-192.png" alt="" />
        <span>{title ?? 'Van Escolar'}</span>
      </Link>
      <button className="btn ghost sm" onClick={async () => { await disablePushOnThisDevice().catch(() => {}); await supabase.auth.signOut(); nav('/'); }}>Sair</button>
    </header>
  );
}

function Home({ roles }: { roles: Roles }) {
  const n = Number(roles.owner) + Number(roles.driver) + Number(roles.parent);
  if (n === 1) return <Navigate to={roles.owner ? '/dono' : roles.driver ? '/motorista' : '/pais'} replace />;
  return (
    <div className="app">
      <TopBar />
      <h1>Como você quer entrar?</h1>
      <div className="stack">
        <Link className="btn big" to="/dono">{roles.owner ? 'Painel da frota' : 'Cadastrar minha frota'}</Link>
        {roles.driver && <Link className="btn big dark" to="/motorista">Sou motorista</Link>}
        {roles.parent && <Link className="btn big ghost" to="/pais">Sou responsável</Link>}
      </div>
      {n === 0 && (
        <div className="card">
          <h3>Não encontramos nenhum aluno ou rota com o seu e-mail</h3>
          <p className="muted small">Se você é pai, mãe ou motorista, peça para o dono da van cadastrar o seu e-mail. Depois é só entrar de novo. Se você tem uma frota de vans, toque em “Cadastrar minha frota”.</p>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [roles, setRoles] = useState<Roles | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) { setRoles(null); return; }
    const email = (session.user.email ?? '').toLowerCase();
    (async () => {
      const [c, r, g] = await Promise.all([
        supabase.from('companies').select('id', { count: 'exact', head: true }).eq('owner_id', session.user.id),
        supabase.from('routes').select('id', { count: 'exact', head: true }).eq('driver_email', email),
        supabase.from('student_guardians').select('id', { count: 'exact', head: true }).eq('email', email)
      ]);
      setRoles({ owner: (c.count ?? 0) > 0, driver: (r.count ?? 0) > 0, parent: (g.count ?? 0) > 0 });
    })();
  }, [session?.user.id]);

  if (session === undefined || (session && !roles)) return <div className="center muted">Carregando…</div>;
  if (!session) return <Login />;

  return (
    <Routes>
      <Route path="/" element={<Home roles={roles!} />} />
      <Route path="/dono" element={<Owner session={session} />} />
      <Route path="/motorista" element={<Driver session={session} />} />
      <Route path="/pais" element={<Parent session={session} />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
