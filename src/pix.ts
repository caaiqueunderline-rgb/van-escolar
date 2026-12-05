import type { PixKeyType } from './types';

// Pix copia e cola estático (padrão BR Code do Banco Central), gerado no aparelho, sem gateway.
const f = (id: string, v: string) => id + String(v.length).padStart(2, '0') + v;
const plain = (t: string, max: number) =>
  t.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 .\-]/g, '').toUpperCase().trim().slice(0, max) || 'RECEBEDOR';

function crc16(s: string) {
  let crc = 0xffff;
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1;
    crc &= 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function normalizeKey(key: string, type: PixKeyType | null) {
  const k = key.trim();
  if (type === 'cpf' || type === 'cnpj') return k.replace(/\D/g, '');
  if (type === 'telefone') { const d = k.replace(/\D/g, ''); return k.startsWith('+') ? '+' + d : '+55' + d; }
  if (type === 'email') return k.toLowerCase();
  return k;
}

export function pixCode(o: { key: string; type: PixKeyType | null; holder: string | null; amount: number; txid?: string; city?: string }) {
  const txid = (o.txid ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***';
  const body = f('00', '01') + f('26', f('00', 'br.gov.bcb.pix') + f('01', normalizeKey(o.key, o.type))) +
    f('52', '0000') + f('53', '986') + (o.amount > 0 ? f('54', o.amount.toFixed(2)) : '') + f('58', 'BR') +
    f('59', plain(o.holder ?? '', 25)) + f('60', plain(o.city ?? 'BRASIL', 15)) + f('62', f('05', txid)) + '6304';
  return body + crc16(body);
}

export const KEY_TYPES: { v: PixKeyType; label: string }[] = [
  { v: 'cpf', label: 'CPF' }, { v: 'cnpj', label: 'CNPJ' }, { v: 'telefone', label: 'Celular' }, { v: 'email', label: 'E-mail' }, { v: 'aleatoria', label: 'Chave aleatória' }
];
