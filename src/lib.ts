import type { EventType, TripEvent } from './types';

export function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function startOfToday(): string {
  const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString();
}
export function hhmm(iso: string): string {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
export function km(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371, r = Math.PI / 180;
  const dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
// Estimativa simples: distância em linha reta x 1,4 (ruas) a 25 km/h.
export function etaMinutes(distKm: number): number {
  return Math.max(1, Math.round((distKm * 1.4) / 25 * 60));
}

export type StudentStatus = 'pending' | 'boarded' | 'absent' | 'dropped';
export function statusFromEvents(events: TripEvent[], studentId: string): StudentStatus {
  let st: StudentStatus = 'pending';
  for (const e of events) {
    if (e.student_id !== studentId) continue;
    if (e.type === 'boarded') st = 'boarded';
    else if (e.type === 'absent') st = 'absent';
    else if (e.type === 'dropped') st = 'dropped';
  }
  return st;
}

export const statusLabel: Record<StudentStatus, string> = {
  pending: 'Aguardando', boarded: 'Na van', absent: 'Faltou', dropped: 'Desembarcou'
};

export function eventText(type: EventType, studentName: string | null, direction: 'ida' | 'volta'): string {
  const n = studentName ?? 'Aluno';
  switch (type) {
    case 'started': return direction === 'ida' ? 'A van saiu para buscar os alunos' : 'A van saiu da escola';
    case 'boarded': return `${n} embarcou na van`;
    case 'absent': return `${n} não embarcou (faltou)`;
    case 'dropped': return direction === 'ida' ? `${n} chegou na escola` : `${n} desembarcou em casa`;
    case 'finished': return 'Rota encerrada';
  }
}

// Busca de endereço gratuita (OpenStreetMap / Nominatim). Uso leve: 1 busca por vez.
export async function geocode(q: string): Promise<{ lat: number; lng: number; label: string } | null> {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(q)}`;
  const r = await fetch(url, { headers: { 'Accept-Language': 'pt-BR' } });
  if (!r.ok) return null;
  const j = await r.json();
  if (!j.length) return null;
  return { lat: parseFloat(j[0].lat), lng: parseFloat(j[0].lon), label: j[0].display_name };
}

export function notify(title: string, body: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  navigator.serviceWorker?.getRegistration().then((reg) => {
    if (reg) reg.showNotification(title, { body, icon: 'icon-192.png', badge: 'icon-192.png' });
    else new Notification(title, { body });
  }).catch(() => {});
}
