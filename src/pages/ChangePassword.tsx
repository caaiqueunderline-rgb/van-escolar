import { useState } from 'react';
import { supabase } from '../supabase';

export default function ChangePassword({ onDone }: { onDone: () => void }) {
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr('');
    if (p1.length < 6) { setErr('A senha precisa ter pelo menos 6 caracteres.'); return; }
    if (p1 === '123456') { setErr('Escolha uma senha diferente de 123456.'); return; }
    if (p1 !== p2) { setErr('As senhas não são iguais.'); return; }
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: p1, data: { must_change_password: false } });
    setBusy(false);
    if (error) setErr(error.message.includes('different') ? 'A nova senha precisa ser diferente da atual.' : 'Não foi possível trocar a senha.');
    else onDone();
  }
  return (
    <div className="center">
      <form className="card" style={{ width: '100%', maxWidth: 400 }} onSubmit={submit}>
        <h2>Crie a sua senha</h2>
        <p className="muted small">Por segurança, troque a senha provisória antes de continuar.</p>
        <label>Nova senha<input type="password" autoComplete="new-password" required value={p1} onChange={(e) => setP1(e.target.value)} /></label>
        <label>Repita a nova senha<input type="password" autoComplete="new-password" required value={p2} onChange={(e) => setP2(e.target.value)} /></label>
        {err && <p className="error">{err}</p>}
        <button className="btn big" disabled={busy}>{busy ? 'Salvando…' : 'Salvar senha'}</button>
        <button type="button" className="btn ghost sm" onClick={() => supabase.auth.signOut()}>Sair</button>
      </form>
    </div>
  );
}
