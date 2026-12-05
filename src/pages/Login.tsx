import { useState } from 'react';
import { supabase } from '../supabase';
import InstallHint from '../components/InstallHint';
import { Link } from 'react-router-dom';
import { isNative } from '../geo';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(''); setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    setBusy(false);
    if (error) setErr(error.message.toLowerCase().includes('invalid') ? 'E-mail ou senha incorretos.' : 'Não foi possível entrar. Tente de novo.');
  }

  return (
    <div className="center">
      <div className="stack" style={{ width: '100%', maxWidth: 400 }}>
        <div className="brand"><img src="icon-192.png" alt="" /><span>Van Escolar</span></div>
        <h1>Saiba onde a van está, em tempo real.</h1>
        <form className="card" onSubmit={submit}>
          <label>E-mail
            <input type="email" required autoComplete="username" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@email.com" />
          </label>
          <label>Senha
            <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <button className="btn big" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
          <p className="muted small">Seu login é criado pela empresa de transporte. Esqueceu a senha? Fale com ela.</p>
        </form>
        {err && <p className="error" role="alert">{err}</p>}
        {!isNative && (
          <div className="card amber">
            <b>Ainda não tem van?</b>
            <p className="small" style={{ margin: 0 }}>Cadastre-se: informe sua casa e a escola e compare as vans, os preços e o horário de busca.</p>
            <Link className="btn dark" to="/procurar">Procurar van escolar</Link>
          </div>
        )}
        <InstallHint />
      </div>
    </div>
  );
}
