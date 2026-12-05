import { useState } from 'react';
import { supabase } from '../supabase';
import InstallHint from '../components/InstallHint';

export default function Login() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function sendCode(e: React.FormEvent) {
    e.preventDefault(); setErr(''); setBusy(true);
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim().toLowerCase(),
      options: { shouldCreateUser: true, emailRedirectTo: window.location.origin + window.location.pathname }
    });
    setBusy(false);
    if (error) setErr(error.message.includes('rate') ? 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' : 'Não foi possível enviar o código. Confira o e-mail.');
    else setStep('code');
  }
  async function verify(e: React.FormEvent) {
    e.preventDefault(); setErr(''); setBusy(true);
    const { error } = await supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code.trim(), type: 'email' });
    setBusy(false);
    if (error) setErr('Código inválido ou expirado.');
  }

  return (
    <div className="center">
      <div className="stack" style={{ width: '100%', maxWidth: 400 }}>
        <div className="brand"><img src="icon-192.png" alt="" /><span>Van Escolar</span></div>
        <h1>Saiba onde a van está, em tempo real.</h1>
        {step === 'email' ? (
          <form className="card" onSubmit={sendCode}>
            <label>Seu e-mail
              <input type="email" required autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@email.com" />
            </label>
            <button className="btn big" disabled={busy}>{busy ? 'Enviando…' : 'Receber acesso por e-mail'}</button>
            <p className="muted small">Sem senha: enviamos um link (ou código) para o seu e-mail.</p>
          </form>
        ) : (
          <form className="card" onSubmit={verify}>
            <p>Enviamos um e-mail para <b>{email}</b>.</p>
            <p className="muted small">Toque no link do e-mail <b>neste mesmo celular e navegador</b>. Se o e-mail trouxer um código de 6 dígitos, digite abaixo.</p>
            <label>Código
              <input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="000000" maxLength={10} />
            </label>
            <button className="btn big" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
            <button type="button" className="btn ghost sm" onClick={() => { setStep('email'); setCode(''); }}>Usar outro e-mail</button>
          </form>
        )}
        {err && <p className="error" role="alert">{err}</p>}
        <InstallHint />
      </div>
    </div>
  );
}
