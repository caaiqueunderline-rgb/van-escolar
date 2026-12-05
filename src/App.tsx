import { useEffect, useState } from 'react';
import { Routes, Route, Navigate, useNavigate, Link } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { disablePushOnThisDevice } from './push';
import { isNative, openExternal, SITE_URL } from './geo';
import Login from './pages/Login';
import Owner from './pages/Owner';
import Driver from './pages/Driver';
import Parent from './pages/Parent';
import Admin from './pages/Admin';
import ChangePassword from './pages/ChangePassword';
import FindVan from './pages/FindVan';

export type Roles = { admin: boolean; owner: boolean; driver: boolean; parent: boolean; lapsed: boolean };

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

// O aplicativo instalado (APK) é só do motorista; os demais perfis usam o navegador.
function OnlyDriversHere() {
  return (
    <div className="app">
      <TopBar />
      <div className="card">
        <h2>Este aplicativo é do motorista</h2>
        <p className="muted">Administração, empresas e responsáveis usam o Van Escolar pelo navegador (Chrome, Safari), no celular ou no computador.</p>
        <button className="btn" onClick={() => openExternal(SITE_URL)}>Abrir no navegador</button>
      </div>
    </div>
  );
}

function Home({ roles }: { roles: Roles }) {
  if (isNative) return roles.driver ? <Navigate to="/motorista" replace /> : <OnlyDriversHere />;
  const n = Number(roles.admin) + Number(roles.owner) + Number(roles.driver) + Number(roles.parent);
  if (n === 1) return <Navigate to={roles.admin ? '/admin' : roles.owner ? '/dono' : roles.driver ? '/motorista' : '/pais'} replace />;
  return (
    <div className="app">
      <TopBar />
      <h1>Como você quer entrar?</h1>
      <div className="stack">
        {roles.admin && <Link className="btn big dark" to="/admin">Administração</Link>}
        {roles.owner && <Link className="btn big" to="/dono">Painel da empresa</Link>}
        {roles.driver && <Link className="btn big dark" to="/motorista">Sou motorista</Link>}
        {roles.parent && <Link className="btn big ghost" to="/pais">Sou responsável</Link>}
      </div>
      {n === 0 && roles.lapsed && (
        <div className="card">
          <h3>Sua assinatura não está ativa</h3>
          <p className="muted small">Para acompanhar a van em tempo real, fale com a empresa de transporte e peça para ativar a sua assinatura.</p>
        </div>
      )}
      {n === 0 && !roles.lapsed && (
        <div className="card">
          <h3>Seu login ainda não está ligado a nenhuma empresa, rota ou aluno</h3>
          <p className="muted small">Peça para a empresa de transporte conferir o seu e-mail no cadastro.</p>
          <Link className="btn ghost" to="/procurar">Procurar van escolar</Link>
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
      const [a, c, r, g, l] = await Promise.all([
        supabase.from('platform_admins').select('user_id', { count: 'exact', head: true }).eq('user_id', session.user.id),
        supabase.from('companies').select('id', { count: 'exact', head: true }).eq('owner_id', session.user.id),
        supabase.from('drivers').select('id', { count: 'exact', head: true }).eq('email', email).eq('active', true),
        supabase.from('student_guardians').select('id', { count: 'exact', head: true }).eq('email', email).eq('subscriber', true),
        supabase.rpc('guardian_without_subscription')
      ]);
      setRoles({ admin: (a.count ?? 0) > 0, owner: (c.count ?? 0) > 0, driver: (r.count ?? 0) > 0, parent: (g.count ?? 0) > 0, lapsed: l.data === true });
    })();
  }, [session?.user.id]);

  if (session === undefined || (session && !roles)) return <div className="center muted">Carregando…</div>;
  if (!session) return (
    <Routes>
      {!isNative && <Route path="/procurar" element={<FindVan />} />}
      <Route path="*" element={<Login />} />
    </Routes>
  );
  if (session.user.user_metadata?.must_change_password) return <ChangePassword onDone={() => supabase.auth.refreshSession()} />;

  return (
    <Routes>
      <Route path="/" element={<Home roles={roles!} />} />
      {!isNative && <Route path="/admin" element={<Admin />} />}
      {!isNative && <Route path="/dono" element={<Owner session={session} />} />}
      <Route path="/motorista" element={<Driver session={session} />} />
      {!isNative && <Route path="/pais" element={<Parent session={session} />} />}
      {!isNative && <Route path="/procurar" element={<FindVan />} />}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
