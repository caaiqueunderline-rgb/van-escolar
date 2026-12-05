import { useState } from 'react';
import { isNative, openExternal } from '../geo';

export type NavStop = { lat: number; lng: number; label: string };

const ll = (p: NavStop) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;

// Google Maps aceita até 9 paradas intermediárias + destino; Waze e Apple Maps, só o destino.
function googleUrl(stops: NavStop[]) {
  const list = stops.slice(0, 10);
  const dest = list[list.length - 1];
  const way = list.slice(0, -1).map(ll).join('|');
  return `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${ll(dest)}${way ? `&waypoints=${encodeURIComponent(way)}` : ''}`;
}
const wazeUrl = (p: NavStop) => `https://waze.com/ul?ll=${ll(p)}&navigate=yes`;
const appleUrl = (p: NavStop) => `https://maps.apple.com/?daddr=${ll(p)}&dirflg=d`;

export default function NavLauncher({ stops }: { stops: NavStop[] }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'full' | 'next'>('full');
  if (!stops.length) return null;
  const next = stops[0];
  const go = (url: string) => { setOpen(false); openExternal(url); };
  return (
    <>
      <button className="btn big dark" onClick={() => setOpen(true)}>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="3 11 22 2 13 21 11 13 3 11" /></svg>
        Abrir no app de mapa
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label="Escolher app de mapa" onClick={() => setOpen(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 2000, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
          <div className="card" onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 520, borderRadius: '20px 20px 0 0', paddingBottom: 'calc(20px + env(safe-area-inset-bottom))' }}>
            <h2>Navegar com</h2>
            <div className="tabs">
              <button className={`tab${mode === 'full' ? ' on' : ''}`} onClick={() => setMode('full')}>Rota completa ({stops.length} paradas)</button>
              <button className={`tab${mode === 'next' ? ' on' : ''}`} onClick={() => setMode('next')}>Só a próxima</button>
            </div>
            <p className="muted small">{mode === 'full' ? (stops.length > 10 ? 'O Google Maps abre as próximas 10 paradas. Depois, abra de novo para o resto.' : 'Todas as paradas restantes, na ordem definida pela empresa.') : `Próxima parada: ${next.label}`}</p>
            <button className="btn big" onClick={() => go(mode === 'full' ? googleUrl(stops) : googleUrl([next]))}>Google Maps</button>
            <button className="btn big ghost" onClick={() => go(wazeUrl(next))}>Waze{mode === 'full' && stops.length > 1 ? ' (próxima parada)' : ''}</button>
            <button className="btn big ghost" onClick={() => go(appleUrl(next))}>Apple Maps{mode === 'full' && stops.length > 1 ? ' (próxima parada)' : ''}</button>
            {mode === 'full' && stops.length > 1 && <p className="muted small">Waze e Apple Maps não aceitam várias paradas de uma vez: eles levam até a próxima.</p>}
            <p className="muted small">{isNative ? 'A localização da van continua sendo enviada aos pais enquanto você usa o mapa.' : 'No navegador, o GPS da van para enquanto o mapa estiver aberto e volta quando você retornar a este app. Use o app Android para não parar.'}</p>
            <button className="btn ghost sm" onClick={() => setOpen(false)}>Cancelar</button>
          </div>
        </div>
      )}
    </>
  );
}
