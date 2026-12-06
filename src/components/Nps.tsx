import { useEffect, useState } from 'react';
import { supabase } from '../supabase';

// Avaliação em estrelas (1 a 5). O banco devolve a média × 10 no campo "nps" (47 = 4,7★).
export const stars = (x10: number) => (x10 / 10).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export function npsLabel(n: number | null | undefined) {
  if (n == null) return { text: 'Sem avaliações', tone: 'none' as const };
  if (n >= 45) return { text: 'Excelente', tone: 'great' as const };
  if (n >= 40) return { text: 'Muito bom', tone: 'good' as const };
  if (n >= 30) return { text: 'Regular', tone: 'ok' as const };
  return { text: 'Ruim', tone: 'bad' as const };
}

export function Stars({ value, size = 16 }: { value: number; size?: number }) {
  return (
    <span className="stars" style={{ fontSize: size }} aria-hidden="true">
      {[1, 2, 3, 4, 5].map((i) => <span key={i} className={value >= i - 0.25 ? 'on' : value >= i - 0.75 ? 'half' : ''}>★</span>)}
    </span>
  );
}

export function NpsBadge({ nps, count, small }: { nps: number | null | undefined; count?: number; small?: boolean }) {
  const l = npsLabel(nps);
  if (nps == null || (count != null && count < 3)) return <span className={`nps none${small ? ' sm' : ''}`}>Poucas avaliações</span>;
  return (
    <span className={`nps ${l.tone}${small ? ' sm' : ''}`} title="Média das avaliações das famílias nos últimos 3 meses" aria-label={`${stars(nps)} de 5 estrelas`}>
      <b>★ {stars(nps)}</b> {l.text}{count != null ? ` · ${count} avaliações` : ''}
    </span>
  );
}

const monthName = () => new Date().toLocaleDateString('pt-BR', { month: 'long' });
const monthStart = () => { const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' })); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; };

// Avaliação mensal do responsável (uma por van por mês; pode trocar dentro do mês).
export function MonthlyReview({ studentId, routeId, vanName }: { studentId: string; routeId: string; vanName: string }) {
  const [current, setCurrent] = useState<{ score: number; comment: string | null } | null | undefined>(undefined);
  const [score, setScore] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    supabase.from('van_reviews').select('score, comment').eq('route_id', routeId).eq('month', monthStart()).maybeSingle()
      .then(({ data }) => setCurrent(data ?? null));
  }, [routeId]);
  async function send() {
    if (score == null) return;
    setBusy(true); setErr('');
    const { error } = await supabase.rpc('submit_review', { p_student: studentId, p_score: score, p_comment: comment || null });
    setBusy(false);
    if (error) { setErr('Não foi possível enviar. Tente de novo.'); return; }
    setCurrent({ score, comment: comment || null }); setEditing(false);
  }
  if (current === undefined) return null;
  if (current && !editing) return (
    <div className="card" style={{ gap: 6 }}>
      <b>Obrigado pela avaliação de {monthName()}!</b>
      <p className="muted small" style={{ margin: 0 }}>Sua nota para a {vanName}: <Stars value={current.score} /> Você pode mudar até o fim do mês.</p>
      <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => { setScore(current.score); setComment(current.comment ?? ''); setEditing(true); }}>Mudar avaliação</button>
    </div>
  );
  return (
    <div className="card" style={{ gap: 10 }}>
      <div className="eyebrow">Avaliação de {monthName()}</div>
      <b>Como foi o serviço da {vanName} este mês?</b>
      <div className="star-pick" role="radiogroup" aria-label="Nota de 1 a 5 estrelas">
        {[1, 2, 3, 4, 5].map((i) => (
          <button key={i} type="button" role="radio" aria-checked={score === i} aria-label={`${i} ${i === 1 ? 'estrela' : 'estrelas'}`}
            className={score != null && i <= score ? 'on' : ''} onClick={() => setScore(i)}>★</button>
        ))}
      </div>
      <div className="small muted" style={{ textAlign: 'center', minHeight: 18 }}>{score ? ['', 'Muito ruim', 'Ruim', 'Regular', 'Bom', 'Excelente'][score] : 'Toque nas estrelas'}</div>
      {score != null && (
        <label>{score <= 3 ? 'O que podemos melhorar?' : score === 4 ? 'O que faltou para 5 estrelas?' : 'O que você mais gosta?'} (opcional)
          <textarea rows={3} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} />
        </label>
      )}
      <p className="muted small" style={{ margin: 0 }}>A empresa vê a nota e o comentário sem o seu nome. A nota média aparece para outras famílias que procuram van.</p>
      {err && <p className="error">{err}</p>}
      <button className="btn" disabled={score == null || busy} onClick={send}>{busy ? 'Enviando…' : 'Enviar avaliação'}</button>
    </div>
  );
}
