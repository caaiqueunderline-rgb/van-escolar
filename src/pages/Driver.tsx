import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../supabase';
import { TopBar } from '../App';
import MapView, { type Pin } from '../components/MapView';
import NavLauncher, { type NavStop } from '../components/NavLauncher';
import { periodsText, type Absence, type EventType, type Period, type PlanStop, type Route, type School, type Student, type Trip, type TripEvent } from '../types';
import { buildPlan, stopKey, stopPoint } from '../plan';
import { APK_URL, isAndroidWeb, isNative, startLocation } from '../geo';
import { PaymentsCrm } from '../components/Payments';
import { hhmm, km, startOfToday, statusFromEvents, statusLabel, todayISO } from '../lib';

const PUSH_EVERY_MS = 5000;

export default function Driver({ session }: { session: Session }) {
  const email = (session.user.email ?? '').toLowerCase();
  const [routes, setRoutes] = useState<(Route & { periods: Period[] })[] | null>(null);
  const [me, setMe] = useState<{ name: string } | null>(null);
  const [routeId, setRouteId] = useState<string>(() => localStorage.getItem('driver.route') ?? '');
  const [view, setView] = useState<'trip' | 'pay'>('trip');
  const [coName, setCoName] = useState('');

  useEffect(() => {
    (async () => {
      // Vans em que este motorista está escalado (pode ser mais de uma, em turnos diferentes).
      const { data: ds } = await supabase.from('drivers').select('id, name').eq('email', email).eq('active', true);
      setMe(ds?.[0] ?? null);
      const ids = (ds ?? []).map((d) => d.id);
      const { data } = ids.length ? await supabase.from('route_drivers').select('periods, routes(*)').in('driver_id', ids) : { data: [] as any[] };
      const list = ((data ?? []) as any[]).filter((x) => x.routes).map((x) => ({ ...x.routes, periods: x.periods }))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      setRoutes(list);
      if (list[0]) supabase.from('companies').select('name').eq('id', list[0].company_id).maybeSingle().then(({ data }) => setCoName(data?.name ?? ''));
      if (list.length && !list.some((r) => r.id === routeId)) setRouteId(list[0].id);
    })();
  }, [email]);
  useEffect(() => { if (routeId) localStorage.setItem('driver.route', routeId); }, [routeId]);

  if (!routes) return <div className="center muted">Carregando…</div>;
  const route = routes.find((r) => r.id === routeId);
  return (
    <div className="app">
      <TopBar />
      {isAndroidWeb && (
        <div className="card amber">
          <b>Use o aplicativo do motorista</b>
          <p className="small" style={{ margin: 0 }}>No navegador, a localização para quando você abre o Waze ou o Maps. No aplicativo ela continua sendo enviada aos pais.</p>
          <a className="btn dark" href={APK_URL}>Baixar o aplicativo (Android)</a>
        </div>
      )}
      {routes.length === 0 && <div className="card">Você ainda não está escalado em nenhuma van (<b>{email}</b>). Peça à empresa para colocar você na escala da van.</div>}
      {routes.length > 1 && (
        <label>Van
          <select value={routeId} onChange={(e) => setRouteId(e.target.value)}>
            {routes.map((r) => <option key={r.id} value={r.id}>{r.name} · {periodsText(r.periods)}</option>)}
          </select>
        </label>
      )}
      {route && routes.length === 1 && <p className="muted small">{route.name} · você dirige: {periodsText(route.periods)}</p>}
      {routes.length > 0 && (
        <div className="seg" role="radiogroup" aria-label="Tela">
          <button type="button" role="radio" aria-checked={view === 'trip'} className={view === 'trip' ? 'on' : ''} onClick={() => setView('trip')}>Viagem</button>
          <button type="button" role="radio" aria-checked={view === 'pay'} className={view === 'pay' ? 'on' : ''} onClick={() => setView('pay')}>Pagamentos</button>
        </div>
      )}
      {view === 'pay' && routes.length > 0 && <PaymentsCrm routeIds={routes.map((r) => r.id)} routes={routes} companyName={coName || 'van escolar'} />}
      {/* A viagem continua montada (GPS ligado) enquanto o motorista olha os pagamentos. */}
      {route && <div hidden={view !== 'trip'}><RouteRunner key={route.id} route={route} userId={session.user.id} driverName={me?.name ?? null} /></div>}
    </div>
  );
}

function RouteRunner({ route, userId, driverName }: { route: Route; userId: string; driverName: string | null }) {
  const [students, setStudents] = useState<Student[]>([]);
  const [schools, setSchools] = useState<School[]>([]);
  const [absences, setAbsences] = useState<Absence[]>([]);
  const [trip, setTrip] = useState<Trip | null>(null);
  const [events, setEvents] = useState<TripEvent[]>([]);
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);
  const [tracking, setTracking] = useState(false);
  const [gpsErr, setGpsErr] = useState('');
  const [busy, setBusy] = useState(false);
  const stopWatch = useRef<(() => void) | null>(null);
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
    const sids = [...new Set((s.data ?? []).map((x) => x.school_id).filter(Boolean))] as string[];
    if (sids.length) { const sc = await supabase.from('schools').select('*').in('id', sids); setSchools(sc.data ?? []); }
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
    if (!isNative) { try { wakeLock.current = await (navigator as any).wakeLock?.request('screen'); } catch { /* opcional */ } }
    stopWatch.current?.();
    stopWatch.current = await startLocation((here) => {
      setPos(here); setGpsErr('');
      const t = tripRef.current;
      if (t && t.status === 'active' && Date.now() - lastPush.current > PUSH_EVERY_MS) {
        lastPush.current = Date.now();
        supabase.from('trips').update({ last_lat: here.lat, last_lng: here.lng, last_at: new Date().toISOString() }).eq('id', t.id).then(() => {});
      }
    }, setGpsErr);
    setTracking(true);
  }
  function stopTracking() {
    stopWatch.current?.();
    stopWatch.current = null;
    wakeLock.current?.release?.().catch(() => {});
    wakeLock.current = null;
    setTracking(false);
  }
  // A tela pode apagar e liberar o wake lock; pedimos de novo quando o app volta.
  useEffect(() => {
    const h = async () => {
      if (!isNative && document.visibilityState === 'visible' && tracking && !wakeLock.current) {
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
    const { data, error } = await supabase.from('trips').insert({ route_id: route.id, driver_id: userId, driver_name: driverName, direction, last_lat: pos?.lat ?? null, last_lng: pos?.lng ?? null, last_at: pos ? new Date().toISOString() : null }).select().single();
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
  const stOf = (id: string) => statusFromEvents(events, id);
  const out = (id: string) => absentToday.has(id) && stOf(id) === 'pending';
  const plan = buildPlan(route, students, schools, dir);
  const schoolKids = (sid: string) => students.filter((x) => x.school_id === sid);
  const stopDone = (p: PlanStop) => {
    if (p.type === 'pickup') { const st = stOf(p.student_id); return out(p.student_id) || (dir === 'ida' ? st !== 'pending' : st === 'dropped' || st === 'absent'); }
    const kids = schoolKids(p.school_id).filter((k) => !out(k.id));
    return dir === 'ida' ? kids.every((k) => ['dropped', 'absent'].includes(stOf(k.id))) : kids.every((k) => stOf(k.id) !== 'pending');
  };
  const nextIdx = active ? plan.findIndex((p) => !stopDone(p)) : -1;
  const next = nextIdx >= 0 ? plan[nextIdx] : null;
  const nextPt = next ? stopPoint(next, students, schools) : null;
  const distNext = pos && nextPt ? km(pos.lat, pos.lng, nextPt.lat, nextPt.lng) : null;
  const nameOf = (p: PlanStop) => p.type === 'pickup' ? (students.find((x) => x.id === p.student_id)?.name ?? 'Aluno') : (schools.find((x) => x.id === p.school_id)?.name ?? 'Escola');
  const handled = students.filter((s) => stOf(s.id) !== 'pending' || out(s.id)).length;

  async function dropAllAt(sid: string) {
    for (const k of schoolKids(sid)) if (stOf(k.id) === 'boarded') await addEvent('dropped', k.id);
  }

  const navStops: NavStop[] = plan.filter((p) => !stopDone(p)).map((p) => {
    const pt = stopPoint(p, students, schools);
    return pt ? { ...pt, label: nameOf(p) } : null;
  }).filter(Boolean) as NavStop[];

  const pins: Pin[] = plan.map((p, i) => {
    const pt = stopPoint(p, students, schools); if (!pt) return null;
    const isSchool = p.type === 'school';
    const done = stopDone(p);
    return { id: stopKey(p), ...pt, label: `${i + 1}. ${nameOf(p)}`, num: i + 1, square: isSchool, highlight: i === nextIdx,
      color: done ? '#1E7F46' : isSchool ? '#1A1A18' : '#FFFFFF' };
  }).filter(Boolean) as Pin[];
  return (
    <>
      <div className="card dark">
        <div className="row between small" style={{ color: '#B8B2A6' }}>
          <span>{route.name}{trip ? ` · ${dir === 'ida' ? 'Ida' : 'Volta'}` : ''}</span>
          <span>{handled} de {students.length} alunos</span>
        </div>
        <h2>{!trip ? 'Pronto para sair' : !active ? `Viagem encerrada às ${trip.ended_at ? hhmm(trip.ended_at) : ''}` : next ? `Próxima: ${nameOf(next)}` : 'Todas as paradas feitas'}</h2>
        {active && distNext != null && <p style={{ color: '#B8B2A6' }}>{distNext < 1 ? `${Math.round(distNext * 1000)} m` : `${distNext.toFixed(1)} km`} até a próxima parada</p>}
        {!active && (
          <div className="grid2">
            <button className="btn big" onClick={() => start('ida')} disabled={busy}>Iniciar ida</button>
            <button className="btn big ghost" style={{ color: '#FAF7F0' }} onClick={() => start('volta')} disabled={busy}>Iniciar volta</button>
          </div>
        )}
        {!active && <p className="small" style={{ color: '#B8B2A6' }}>Ida: casa → escolas. Volta: escolas → casa.</p>}
        {active && !tracking && <button className="btn big" onClick={startTracking}>Ligar GPS da van</button>}
        {active && tracking && <p className="small" style={{ color: '#4CC27E', fontWeight: 700 }}>{isNative ? 'GPS ligado · pode abrir o Waze ou o Maps, a localização continua sendo enviada' : 'GPS ligado · mantenha o app aberto na tela'}</p>}
        {gpsErr && <p className="small" style={{ color: '#FFB4A9' }}>{gpsErr}</p>}
      </div>

      {(pins.length > 0 || pos) && <MapView pins={pins} van={pos} follow={tracking} />}

      {navStops.length > 0 && <NavLauncher stops={navStops} />}

      <div className="stack">
        <div className="eyebrow">Paradas {trip ? (dir === 'ida' ? 'da ida' : 'da volta') : ''}</div>
        {plan.length === 0 && <div className="card muted">Nenhum aluno nesta rota.</div>}
        {plan.map((p, i) => {
          const isNext = i === nextIdx;
          const box = { gap: 10, borderColor: isNext ? 'var(--amber)' : undefined, borderWidth: isNext ? 2 : 1, opacity: active && stopDone(p) && !isNext ? 0.75 : 1 } as const;
          if (p.type === 'pickup') {
            const s = students.find((x) => x.id === p.student_id)!; const st = stOf(s.id); const noticed = out(s.id);
            const school = schools.find((x) => x.id === s.school_id);
            return (
              <div key={stopKey(p)} className="card" style={box}>
                <div className="row">
                  <div className="num">{i + 1}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b>{s.name}</b>
                    <div className="muted small">{dir === 'ida' ? 'Buscar' : 'Deixar'} em casa · {s.address ?? 'sem endereço'}</div>
                    <div className="muted small">{school?.name ?? 'Sem escola'}</div>
                  </div>
                  <span className={`pill ${noticed ? 'absent' : st}`}>{noticed ? 'Não vai hoje' : statusLabel[st]}</span>
                </div>
                {noticed && <div className="notice">O responsável avisou que {s.name.split(' ')[0]} não vai hoje.</div>}
                {active && !noticed && dir === 'ida' && st === 'pending' && (
                  <div className="grid2">
                    <button className="btn" onClick={() => addEvent('boarded', s.id)}>Embarcou</button>
                    <button className="btn ghost" onClick={() => addEvent('absent', s.id)}>Faltou</button>
                  </div>
                )}
                {active && dir === 'volta' && st === 'boarded' && <button className="btn dark" onClick={() => addEvent('dropped', s.id)}>Desembarcou em casa</button>}
                {active && dir === 'volta' && st === 'pending' && !noticed && <p className="muted small">Ainda não embarcou na escola.</p>}
              </div>
            );
          }
          const sc = schools.find((x) => x.id === p.school_id);
          const kids = schoolKids(p.school_id);
          const onboard = kids.filter((k) => stOf(k.id) === 'boarded');
          return (
            <div key={stopKey(p)} className="card dark" style={box}>
              <div className="row">
                <div className="num" style={{ background: '#F2A900', color: '#1A1A18', borderRadius: 8 }}>{i + 1}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b>{sc?.name ?? 'Escola'}</b>
                  <div className="small" style={{ color: '#B8B2A6' }}>{dir === 'ida' ? `Deixar: ${kids.map((k) => k.name.split(' ')[0]).join(', ')}` : `Buscar: ${kids.map((k) => k.name.split(' ')[0]).join(', ')}`}</div>
                </div>
                {stopDone(p) && <span className="pill dropped">Feito</span>}
              </div>
              {active && dir === 'ida' && onboard.length > 0 && (
                <button className="btn" onClick={() => dropAllAt(p.school_id)}>Deixei {onboard.length === 1 ? onboard[0].name.split(' ')[0] : `os ${onboard.length} alunos`} na escola</button>
              )}
              {active && dir === 'volta' && kids.filter((k) => stOf(k.id) === 'pending' && !out(k.id)).map((k) => (
                <div key={k.id} className="row" style={{ borderTop: '1px solid #3A3833', paddingTop: 10 }}>
                  <b style={{ flex: 1 }}>{k.name}</b>
                  <button className="btn sm" onClick={() => addEvent('boarded', k.id)}>Embarcou</button>
                  <button className="btn ghost sm" style={{ color: '#FAF7F0' }} onClick={() => addEvent('absent', k.id)}>Faltou</button>
                </div>
              ))}
              {active && dir === 'volta' && kids.filter((k) => out(k.id)).map((k) => (
                <p key={k.id} className="small" style={{ color: '#B8B2A6' }}>{k.name}: não vai hoje (aviso dos pais)</p>
              ))}
            </div>
          );
        })}
      </div>

      {active && <button className="btn big ghost" onClick={finish} disabled={busy}>Encerrar rota</button>}
    </>
  );
}
