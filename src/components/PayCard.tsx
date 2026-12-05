import { useEffect, useState } from 'react';
import { supabase } from '../supabase';
import { payments } from '../api';
import type { Invoice } from '../types';

const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dmy = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
const monthLabel = (iso: string) => new Date(iso + 'T12:00').toLocaleDateString('pt-BR', { month: 'long' });

// Mensalidades em aberto do aluno, com Pix copia e cola e QR Code.
export default function PayCard({ studentId }: { studentId: string }) {
  const [list, setList] = useState<Invoice[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [pix, setPix] = useState<{ payload: string; qr: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const load = () => supabase.from('invoices').select('*').eq('student_id', studentId).in('status', ['pendente', 'vencido', 'pago'])
      .order('due_date', { ascending: false }).limit(6).then(({ data }) => setList((data ?? []) as Invoice[]));
    load();
    const ch = supabase.channel(`inv-${studentId}`).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'invoices', filter: `student_id=eq.${studentId}` }, load).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [studentId]);
  const due = list.filter((i) => i.status !== 'pago');
  const lastPaid = list.find((i) => i.status === 'pago');
  if (!due.length && !lastPaid) return null;

  async function show(i: Invoice) {
    setOpen(i.id); setPix(null); setErr(''); setBusy(true); setCopied(false);
    const r = await payments({ action: 'pix', invoice_id: i.id });
    setBusy(false);
    if (r.error) { setErr(r.error); return; }
    setPix({ payload: r.payload, qr: r.qr });
  }
  async function copy() {
    if (!pix) return;
    try { await navigator.clipboard.writeText(pix.payload); setCopied(true); } catch { prompt('Copie o código Pix:', pix.payload); }
  }

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="eyebrow">Mensalidade</div>
      {due.map((i) => (
        <div key={i.id} className={`card${i.status === 'vencido' ? ' late' : ''}`} style={{ gap: 8 }}>
          <div className="row between wrap">
            <div>
              <b>{monthLabel(i.month)} · {brl(Number(i.amount))}</b>
              <div className="muted small">{i.status === 'vencido' ? `Venceu em ${dmy(i.due_date)}` : `Vence em ${dmy(i.due_date)}`}</div>
            </div>
            {open !== i.id && <button className="btn sm" onClick={() => show(i)}>Pagar com Pix</button>}
          </div>
          {open === i.id && (
            <div className="stack" style={{ gap: 8, alignItems: 'center' }}>
              {busy && <p className="muted small">Gerando o Pix…</p>}
              {err && <p className="error small">{err}</p>}
              {pix && (
                <>
                  <img src={`data:image/png;base64,${pix.qr}`} alt="QR Code do Pix" width={200} height={200} style={{ borderRadius: 12, background: '#fff' }} />
                  <button className="btn" onClick={copy} style={{ width: '100%' }}>{copied ? 'Código copiado ✓' : 'Copiar Pix copia e cola'}</button>
                  <p className="muted small" style={{ margin: 0, textAlign: 'center' }}>Abra o app do seu banco, escolha Pix → Copia e cola e cole o código. A confirmação aparece aqui sozinha.</p>
                </>
              )}
            </div>
          )}
        </div>
      ))}
      {!due.length && lastPaid && <p className="small" style={{ color: 'var(--success)', fontWeight: 700 }}>Mensalidade de {monthLabel(lastPaid.month)} paga ✓</p>}
    </div>
  );
}
