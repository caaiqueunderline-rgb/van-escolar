import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../supabase';
import { TopBar } from '../App';
import MapView, { type Pin } from '../components/MapView';
import type { Absence, EventType, Route, Student, Trip, TripEvent } from '../types';
import { hhmm, km, startOfToday, statusFromEvents, statusLabel, todayISO } from '../lib';

const PUSH_EVERY_MS = 5000;

export default function Driver({ session }: { session: Session }) {
  const email = (session.user.email ?? '').toLowerCase();
  const [routes, setRoutes] = useState<Route[] | null>(null);
  const [routeId, setRouteId] = useState<string>(() => localStorage.getItem('driver.route') ?? '');

  useEffect(() => {
    supabase.from('routes').select('*').eq('driver_email', email).order('name').then(({ data }) => {
      setRoutes(data ?? []);
      if (data?.length && !data.some((r) => r.id === routeId)) setRouteId(data[0].id);
    });
  }, [email]);
  useEffect(() => { if (routeId) localStorage.setItem('driver.route', routeId); }, [routeId]);

  if (!routes) return <div className="center muted">Carregando…</div>;
  const route = routes.find((r) => r.id === routeId);
  return (
    <div className="app">
      <TopBar />
      {routes.length === 0 && <div className="card">Nenhuma rota cadastrada para <b>{email}</b>. Peça ao dono da frota para cadastrar o seu e-mail na rota.</div>}
      {routes.length > 1 && (
        <label>Rota
          <select value={routeId} onChange={(e) => setRouteId(e.target.value)}>
            {routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
      )}
      {route && <RouteRunner key={route.id} route={route} userId={session.user.id} />}
    </div>
  );
}

function RouteRunner({ route, userId }: { route: Route; userId: string }) {
  const [students, setStudents] = useState<Student[]>([]);
  const [absences, setAbsences] = useState<Absence[]>([]);
  const [trip, setTrip] = useState<Trip | null>(null);
  const [events, setEvents] = useState<TripEvent[]>([]);
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);
  const [tracking, setTracking] = useState(false);
  const [gpsErr, setGpsErr] = useState('');
  const [busy, setBusy] = useState(false);
  const watchId = useRef<number | null>(null);
  const lastPush = useRef(0);
  const wakeLock = useRef<any>(null);
  const tripRef = useRef<Trip | null>(null);
  tripRef.current = trip;

  const load = useCallback(async () => {
    const [s, a, t] = await Promise.all([
      supabase.from('students').select('*').eq('route_id', route.id).order('stop_order'),
      supabase.from('absences').select('*').eq('date', todayISO()),
      supabase.from('trips').select('*').eq('route_id', route.id).gte('started_at', startOfToday()).order('started_at', { ascending: false }).limit(1)
    ]);
    setStudents(s.data ?? []);
    setAbsences(a.data ?? []);
    const tr = t.data?.[0] ?? null;
    setTrip(tr);
    if (tr) {
      const e = await supabase.from('trip_events').select('*').eq('trip_id', tr.id).order('created_at');
      setEvents(e.data ?? []);
    } else setEvents([]);
  }, [route.id]);

  useEffect(() => {
    load();
    const ch = supabase.channel(`driver-${route.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'absences' }, () => {
        supabase.from('absences').select('*').eq('date', todayISO()).then(({ data }) => setAbsences(data ?? []));
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); stopTracking(); };
  }, [load]);

  async function startTracking() {
    setGpsErr('');
    if (!('geolocation' in navigator)) { setGpsErr('Este celular não tem GPS disponível no navegador.'); return; }
    try { wakeLock.current = await (navigator as any).wakeLock?.request('screen'); } catch { /* opcional */ }
    watchId.current = navigator.geolocation.watchPosition(
      (p) => {
        const here = { lat: p.coords.latitude, lng: p.coords.longitude };
        setPos(here);
        const t = tripRef.current;
        if (t && t.status === 'active' && Date.now() - lastPush.current > PUSH_EVERY_MS) {
          lastPush.current = Date.now();
          supabase.from('trips').update({ last_lat: here.lat, last_lng: here.lng, last_at: new Date().toISOString() }).eq('id', t.id).then(() => {});
        }
      },
      (e) => setGpsErr(e.code === 1 ? 'Permita o acesso à localização para os pais verem a van.' : 'Sem sinal de GPS no momento.'),
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 }
    );
    setTracking(true);
  }
  function stopTracking() {
    if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null;
    wakeLock.current?.release?.().catch(() => {});
    wakeLock.current = null;
    setTracking(false);
  }
  // A tela pode apagar e liberar o wake lock; pedimos de novo quando o app volta.
  useEffect(() => {
    const h = async () => {
      if (document.visibilityState === 'visible' && tracking && !wakeLock.current) {
        try { wakeLock.current = await (navigator as any).wakeLock?.request('screen'); } catch { /* */ }
      }
    };
    document.addEventListener('visibilitychange', h);
    return () => document.removeEventListener('visibilitychange', h);
  }, [tracking]);

  async function addEvent(type: EventType, studentId: string | null, tripId = trip?.id) {
    if (!tripId) return;
    const { data } = await supabase.from('trip_events').insert({ trip_id: tripId, student_id: studentId, type, lat: pos?.lat ?? null, lng: pos?.lng ?? null }).select().single();
    if (data) setEvents((ev) => [...ev, data]);
  }

  async function start(direction: 'ida' | 'volta') {
    setBusy(true);
    const { data, error } = await supabase.from('trips').insert({ route_id: route.id, driver_id: userId, direction, last_lat: pos?.lat ?? null, last_lng: pos?.lng ?? null, last_at: pos ? new Date().toISOString() : null }).select().single();
    if (!error && data) {
      setTrip(data); setEvents([]);
      tripRef.current = data;
      await addEvent('started', null, data.id);
      if (!tracking) startTracking();
    }
    setBusy(false);
  }
  async function finish() {
    if (!trip) return;
    if (!confirm('Encerrar a rota?')) return;
    setBusy(true);
    if (dir === 'ida') {
      for (const s of students) if (statusFromEvents(events, s.id) === 'boarded') await addEvent('dropped', s.id);
    }
    await addEvent('finished', null);
    const { data } = await supabase.from('trips').update({ status: 'finished', ended_at: new Date().toISOString() }).eq('id', trip.id).select().single();
    if (data) setTrip(data);
    stopTracking();
    setBusy(false);
  }

  const active = trip?.status === 'active';
  const dir: 'ida' | 'volta' = trip?.direction ?? (new Date().getHours() < 12 ? 'ida' : 'volta');
  const absentToday = new Set(absences.map((a) => a.student_id));
  const ordered = dir === 'volta' ? [...students].reverse() : students;
  const rows = ordered.map((s) => ({ s, st: statusFromEvents(events, s.id), noticed: absentToday.has(s.id) }));
  const next = rows.find((r) => r.st === 'pending' && !r.noticed && r.s.lat != null);
  const distNext = pos && next ? km(pos.lat, pos.lng, next.s.lat!, next.s.lng!) : null;
  const handled = rows.filter((r) => r.st !== 'pending' || r.noticed).length;

  const pins: Pin[] = rows.filter((r) => r.s.lat != null).map((r) => ({
    id: r.s.id, lat: r.s.lat!, lng: r.s.lng!, label: `${r.s.stop_order}. ${r.s.name}`, highlight: next?.s.id === r.s.id,
    color: r.noticed || r.st === 'absent' ? '#B8B2A6' : r.st === 'pending' ? '#FFFFFF' : '#1E7F46'
  }));
  if (route.school_lat != null) pins.push({ id: 'school', lat: route.school_lat, lng: route.school_lng!, label: route.school_name, color: '#1A1A18' });

  return (
    <>
      <div className="card dark">
        <div className="row between small" style={{ color: '#B8B2A6' }}>
          <span>{route.name}{trip ? ` · ${dir === 'ida' ? 'Ida' : 'Volta'}` : ''}</span>
          <span>{handled} de {students.length} alunos</span>
        </div>
        <h2>{!trip ? 'Pronto para sair' : !active ? `Viagem encerrada às ${trip.ended_at ? hhmm(trip.ended_at) : ''}` : next ? `Próxima: ${next.s.name}` : `Indo para: ${dir === 'ida' ? route.school_name : 'fim da rota'}`}</h2>
        {active && distNext != null && <p style={{ color: '#B8B2A6' }}>{distNext < 1 ? `${Math.round(distNext * 1000)} m` : `${distNext.toFixed(1)} km`} até a próxima parada</p>}
        {!active && (
          <div className="grid2">
            <button className="btn big" onClick={() => start('ida')} disabled={busy}>Iniciar ida</button>
            <button className="btn big ghost" style={{ color: '#FAF7F0' }} onClick={() => start('volta')} disabled={busy}>Iniciar volta</button>
          </div>
        )}
        {!active && <p className="small" style={{ color: '#B8B2A6' }}>Ida: casa → {route.school_name}. Volta: {route.school_name} → casa.</p>}
        {active && !tracking && <button className="btn big" onClick={startTracking}>Ligar GPS da van</button>}
        {active && tracking && <p className="small" style={{ color: '#4CC27E', fontWeight: 700 }}>GPS ligado · mantenha o app aberto na tela</p>}
        {gpsErr && <p className="small" style={{ color: '#FFB4A9' }}>{gpsErr}</p>}
      </div>

      {(pins.length > 0 || pos) && <MapView pins={pins} van={pos} follow={tracking} />}

      <div className="stack">
        <div className="eyebrow">Alunos da rota</div>
        {rows.length === 0 && <div className="card muted">Nenhum aluno nesta rota.</div>}
        {rows.map(({ s, st, noticed }) => (
          <div key={s.id} className="card" style={{ gap: 10, borderColor: next?.s.id === s.id && active ? 'var(--amber)' : undefined, borderWidth: next?.s.id === s.id && active ? 2 : 1 }}>
            <div className="row">
              <div className="num">{s.stop_order}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <b>{s.name}</b>
                <div className="muted small">{s.address ?? 'Sem endereço'}</div>
              </div>
              <span className={`pill ${noticed && st === 'pending' ? 'absent' : st}`}>{noticed && st === 'pending' ? 'Não vai hoje' : statusLabel[st]}</span>
            </div>
            {noticed && st === 'pending' && <div className="notice">O responsável avisou que {s.name.split(' ')[0]} não vai hoje.</div>}
            {active && st === 'pending' && (
              <div className="grid2">
                <button className="btn" onClick={() => addEvent('boarded', s.id)}>Embarcou</button>
                <button className="btn ghost" onClick={() => addEvent('absent', s.id)}>Faltou</button>
              </div>
            )}
            {active && st === 'boarded' && (
              <button className="btn dark" onClick={() => addEvent('dropped', s.id)}>{dir === 'ida' ? 'Chegou na escola' : 'Desembarcou em casa'}</button>
            )}
          </div>
        ))}
      </div>

      {active && <button className="btn big ghost" onClick={finish} disabled={busy}>Encerrar rota</button>}
    </>
  );
}
