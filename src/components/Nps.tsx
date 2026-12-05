import { useEffect, useState } from 'react';
import { supabase } from '../supabase';

// NPS: % de notas 9–10 menos % de notas 0–6 (de −100 a +100).
export function npsLabel(n: number | null | undefined) {
  if (n == null) return { text: 'Sem avaliações', tone: 'none' as const };
  if (n >= 75) return { text: 'Excelente', tone: 'great' as const };
  if (n >= 50) return { text: 'Muito bom', tone: 'good' as const };
  if (n >= 0) return { text: 'Razoável', tone: 'ok' as const };
  return { text: 'Ruim', tone: 'bad' as const };
}

export function NpsBadge({ nps, count, small }: { nps: number | null | undefined; count?: number; small?: boolean }) {
  const l = npsLabel(nps);
  if (nps == null || (count != null && count < 3)) return <span className={`nps none${small ? ' sm' : ''}`}>Poucas avaliações</span>;
  return (
    <span className={`nps ${l.tone}${small ? ' sm' : ''}`} title="Net Promoter Score dos últimos 3 meses">
      <b>NPS {nps > 0 ? `+${nps}` : nps}</b> {l.text}{count != null ? ` · ${count} avaliações` : ''}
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
      <p className="muted small" style={{ margin: 0 }}>Sua nota para a {vanName}: <b>{current.score}</b>. Você pode mudar até o fim do mês.</p>
      <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => { setScore(current.score); setComment(current.comment ?? ''); setEditing(true); }}>Mudar avaliação</button>
    </div>
  );
  return (
    <div className="card" style={{ gap: 10 }}>
      <div className="eyebrow">Avaliação de {monthName()}</div>
      <b>De 0 a 10, quanto você recomendaria a {vanName} para um amigo?</b>
      <div className="nps-scale" role="radiogroup" aria-label="Nota de 0 a 10">
        {Array.from({ length: 11 }, (_, i) => (
          <button key={i} type="button" role="radio" aria-checked={score === i}
            className={`${score === i ? 'on ' : ''}${i <= 6 ? 'd' : i <= 8 ? 'p' : 'r'}`} onClick={() => setScore(i)}>{i}</button>
        ))}
      </div>
      <div className="row between small muted"><span>Nada provável</span><span>Muito provável</span></div>
      {score != null && (
        <label>{score <= 6 ? 'O que podemos melhorar?' : score <= 8 ? 'O que faria a nota ser 10?' : 'O que você mais gosta?'} (opcional)
          <textarea rows={3} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} />
        </label>
      )}
      <p className="muted small" style={{ margin: 0 }}>A empresa vê a nota e o comentário sem o seu nome. A nota média aparece para outras famílias que procuram van.</p>
      {err && <p className="error">{err}</p>}
      <button className="btn" disabled={score == null || busy} onClick={send}>{busy ? 'Enviando…' : 'Enviar avaliação'}</button>
    </div>
  );
}
