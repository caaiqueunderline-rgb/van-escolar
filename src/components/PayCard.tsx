import { useEffect, useState } from 'react';
import { supabase } from '../supabase';
import { payments } from '../api';
import { KEY_TYPES, pixCode } from '../pix';
import type { Invoice } from '../types';
import { brl, dmy } from './Payments';

const monthLabel = (iso: string) => new Date(iso + 'T12:00').toLocaleDateString('pt-BR', { month: 'long' });

// Mensalidades do aluno. Com Asaas: Pix com QR e baixa automática.
// Sem Asaas: Pix para a chave da empresa/van e o responsável anexa o comprovante.
export default function PayCard({ studentId }: { studentId: string }) {
  const [list, setList] = useState<Invoice[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const load = () => supabase.from('invoices').select('*').eq('student_id', studentId).in('status', ['pendente', 'vencido', 'em_analise', 'pago'])
    .order('due_date', { ascending: false }).limit(6).then(({ data }) => setList((data ?? []) as Invoice[]));
  useEffect(() => {
    load();
    const ch = supabase.channel(`inv-${studentId}`).on('postgres_changes', { event: '*', schema: 'public', table: 'invoices', filter: `student_id=eq.${studentId}` }, load).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [studentId]); // eslint-disable-line react-hooks/exhaustive-deps
  const due = list.filter((i) => i.status !== 'pago').sort((a, b) => a.due_date.localeCompare(b.due_date));
  const lastPaid = list.find((i) => i.status === 'pago');
  if (!due.length && !lastPaid) return null;
  const late = due.filter((i) => i.status === 'vencido');

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="eyebrow">Pagamento</div>
      {late.length > 1 && <div className="notice">{late.length} mensalidades em atraso, total {brl(late.reduce((a, i) => a + Number(i.amount), 0))}.</div>}
      {due.map((i) => (
        <div key={i.id} className={`card${i.status === 'vencido' ? ' late' : ''}`} style={{ gap: 8 }}>
          <div className="row between wrap">
            <div>
              <b style={{ textTransform: 'capitalize' }}>{monthLabel(i.month)} · {brl(Number(i.amount))}</b>
              <div className="muted small">{i.status === 'em_analise' ? 'Comprovante enviado, aguardando confirmação' : i.status === 'vencido' ? `Venceu em ${dmy(i.due_date)}` : `Vence em ${dmy(i.due_date)}`}</div>
            </div>
            {open !== i.id && i.status !== 'em_analise' && <button className="btn sm" onClick={() => setOpen(i.id)}>Pagar com Pix</button>}
          </div>
          {i.review_note && i.status !== 'em_analise' && <p className="error small" style={{ margin: 0 }}>Comprovante não confirmado: {i.review_note}</p>}
          {open === i.id && (i.asaas_payment_id ? <AsaasPix inv={i} /> : <ManualPix inv={i} onSent={() => { setOpen(null); load(); }} />)}
          {i.status === 'em_analise' && !i.asaas_payment_id && open !== i.id && (
            <button className="btn ghost sm" onClick={() => setOpen(i.id)}>Enviar outro comprovante</button>
          )}
        </div>
      ))}
      {!due.length && lastPaid && <p className="small" style={{ color: 'var(--success)', fontWeight: 700 }}>Mensalidade de {monthLabel(lastPaid.month)} paga ✓</p>}
    </div>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [ok, setOk] = useState(false);
  return <button className="btn" style={{ width: '100%' }} onClick={async () => {
    try { await navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 2500); } catch { prompt('Copie:', text); }
  }}>{ok ? 'Copiado ✓' : label}</button>;
}

function AsaasPix({ inv }: { inv: Invoice }) {
  const [pix, setPix] = useState<{ payload: string; qr: string } | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { payments({ action: 'pix', invoice_id: inv.id }).then((r) => r.error ? setErr(r.error) : setPix({ payload: r.payload, qr: r.qr })); }, [inv.id]);
  if (err) return <p className="error small">{err}</p>;
  if (!pix) return <p className="muted small">Gerando o Pix…</p>;
  return (
    <div className="stack" style={{ gap: 8, alignItems: 'center' }}>
      <img src={`data:image/png;base64,${pix.qr}`} alt="QR Code do Pix" width={200} height={200} style={{ borderRadius: 12, background: '#fff' }} />
      <CopyButton text={pix.payload} label="Copiar Pix copia e cola" />
      <p className="muted small" style={{ margin: 0, textAlign: 'center' }}>Abra o app do seu banco, escolha Pix → Copia e cola e cole o código. A confirmação aparece aqui sozinha.</p>
    </div>
  );
}

function ManualPix({ inv, onSent }: { inv: Invoice; onSent: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!inv.pix_key) return <p className="muted small">A empresa ainda não cadastrou a chave Pix. Fale com ela para combinar o pagamento.</p>;
  const code = pixCode({ key: inv.pix_key, type: inv.pix_key_type, holder: inv.pix_holder, amount: Number(inv.amount), txid: inv.id });
  const typeLabel = KEY_TYPES.find((k) => k.v === inv.pix_key_type)?.label ?? 'Chave';
  async function upload(file: File) {
    if (file.size > 5 * 1024 * 1024) { setErr('Arquivo maior que 5 MB. Envie um print da tela.'); return; }
    setBusy(true); setErr('');
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
    const path = `${inv.id}/${Date.now()}.${ext}`;
    const up = await supabase.storage.from('comprovantes').upload(path, file, { contentType: file.type || undefined });
    if (up.error) { setBusy(false); setErr('Não foi possível enviar o arquivo. Use foto (JPG/PNG) ou PDF.'); return; }
    const { error } = await supabase.rpc('submit_proof', { p_invoice: inv.id, p_path: path });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    onSent();
  }
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="small">
        <div><span className="muted">{typeLabel}:</span> <b style={{ wordBreak: 'break-all' }}>{inv.pix_key}</b></div>
        {inv.pix_holder && <div><span className="muted">Recebedor:</span> <b>{inv.pix_holder}</b></div>}
        <div><span className="muted">Valor:</span> <b>{brl(Number(inv.amount))}</b></div>
      </div>
      <CopyButton text={code} label="Copiar Pix copia e cola (já com o valor)" />
      <CopyButton text={inv.pix_key} label="Copiar só a chave" />
      <div className="pixcode" aria-label="Código Pix">{code}</div>
      <p className="muted small" style={{ margin: 0 }}>1. Pague pelo app do seu banco (Pix → Copia e cola). 2. Salve o comprovante ou tire um print. 3. Anexe aqui:</p>
      <label className="btn dark" style={{ textAlign: 'center', cursor: busy ? 'wait' : 'pointer' }}>
        {busy ? 'Enviando…' : 'Anexar comprovante'}
        <input type="file" accept="image/*,application/pdf" hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ''; }} />
      </label>
      {err && <p className="error small" role="alert">{err}</p>}
    </div>
  );
}
