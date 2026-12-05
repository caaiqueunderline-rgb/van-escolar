import { useState } from 'react';
import MapView from './MapView';
import { geocode } from '../lib';

export default function AddressPicker({ value, onChange, label = 'Endereço', placeholder = 'Rua, número, bairro, cidade' }: { value: { address: string; lat: number | null; lng: number | null }; onChange: (v: { address: string; lat: number | null; lng: number | null }) => void; label?: string; placeholder?: string }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function find() {
    if (!value.address.trim()) return;
    setBusy(true); setMsg('');
    try {
      const r = await geocode(value.address);
      if (r) onChange({ ...value, lat: r.lat, lng: r.lng }); else setMsg('Endereço não encontrado. Toque no mapa para marcar o local.');
    } catch { setMsg('Falha na busca. Toque no mapa para marcar o local.'); }
    setBusy(false);
  }
  return (
    <div className="stack">
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <label style={{ flex: 1 }}>{label}
          <input value={value.address} onChange={(e) => onChange({ ...value, address: e.target.value })} placeholder={placeholder}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); find(); } }} />
        </label>
        <button type="button" className="btn ghost sm" style={{ minHeight: 46 }} onClick={find} disabled={busy}>{busy ? 'Buscando…' : 'Localizar'}</button>
      </div>
      {msg && <p className="error">{msg}</p>}
      <MapView pins={value.lat != null ? [{ id: 'p', lat: value.lat, lng: value.lng!, label: 'Local', color: '#F2A900', highlight: true }] : []}
        onPick={(lat, lng) => onChange({ ...value, lat, lng })} />
      <p className="muted small">{value.lat != null ? 'Local marcado. Toque no mapa para ajustar.' : 'Busque o endereço ou toque no mapa para marcar o local.'}</p>
    </div>
  );
}
