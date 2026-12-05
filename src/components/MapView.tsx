import { MapContainer, TileLayer, Marker, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { useEffect } from 'react';

export type Pin = { id: string; lat: number; lng: number; label: string; color?: string; highlight?: boolean };

const vanIcon = L.divIcon({
  className: 'van-marker',
  html: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#F2A900" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17V7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10"/><path d="M5 12h14"/><path d="M4 17h16"/><path d="M8 17v2M16 17v2"/></svg>',
  iconSize: [34, 34], iconAnchor: [17, 17]
});
function pinIcon(color: string, highlight?: boolean) {
  const s = highlight ? 22 : 16;
  return L.divIcon({
    className: '',
    html: `<div class="pin" style="width:${s}px;height:${s}px;background:${color};${highlight ? 'box-shadow:0 0 0 4px #F2A900;' : ''}"></div>`,
    iconSize: [s, s], iconAnchor: [s / 2, s / 2]
  });
}

function Fit({ points, follow }: { points: [number, number][]; follow?: [number, number] | null }) {
  const map = useMap();
  const key = points.map((p) => p.join(',')).join('|');
  useEffect(() => {
    if (points.length === 1) map.setView(points[0], 15);
    else if (points.length > 1) map.fitBounds(L.latLngBounds(points), { padding: [30, 30], maxZoom: 16 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => { if (follow) map.panTo(follow, { animate: true }); }, [follow?.[0], follow?.[1]]);
  return null;
}
function ClickPicker({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e) => onPick(e.latlng.lat, e.latlng.lng) });
  return null;
}

export default function MapView({ pins = [], van, tall, onPick, follow }: {
  pins?: Pin[]; van?: { lat: number; lng: number } | null; tall?: boolean;
  onPick?: (lat: number, lng: number) => void; follow?: boolean;
}) {
  const points: [number, number][] = pins.map((p) => [p.lat, p.lng]);
  if (van) points.push([van.lat, van.lng]);
  const center: [number, number] = points[0] ?? [-23.55, -46.63];
  return (
    <div className={`map${tall ? ' tall' : ''}`}>
      <MapContainer center={center} zoom={13} style={{ height: '100%', width: '100%' }} scrollWheelZoom={false}>
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        {pins.map((p) => (
          <Marker key={p.id} position={[p.lat, p.lng]} icon={pinIcon(p.color ?? '#FFFFFF', p.highlight)}>
            <Tooltip>{p.label}</Tooltip>
          </Marker>
        ))}
        {van && <Marker position={[van.lat, van.lng]} icon={vanIcon} zIndexOffset={1000}><Tooltip>Van</Tooltip></Marker>}
        <Fit points={pins.length ? pins.map((p) => [p.lat, p.lng] as [number, number]) : van ? [[van.lat, van.lng]] : []} follow={follow && van ? [van.lat, van.lng] : null} />
        {onPick && <ClickPicker onPick={onPick} />}
      </MapContainer>
    </div>
  );
}
