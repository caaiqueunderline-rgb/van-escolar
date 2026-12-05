import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../supabase';
import { TopBar } from '../App';
import MapView, { type Pin } from '../components/MapView';
import { MonthlyReview } from '../components/Nps';
import PayCard from '../components/PayCard';
import type { Absence, Route, School, Student, Trip, TripEvent } from '../types';
import { ensurePush, isIOS, isStandalone, pushSupported } from '../push';
import { etaMinutes, eventText, hhmm, km, notify, startOfToday, statusFromEvents, todayISO } from '../lib';

function tomorrowISO() {
  const d = new Date(); d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function Parent({ session }: { session: Session }) {
  const email = (session.user.email ?? '').toLowerCase();
  const [students, setStudents] = useState<Student[] | null>(null);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [pushOn, setPushOn] = useState(false);
  const [pushMsg, setPushMsg] = useState('');
  useEffect(() => { ensurePush(false).then(setPushOn).catch(() => {}); }, []);
  async function activate() {
    setPushMsg('');
    try {
      const ok = await ensurePush(true);
      setPushOn(ok);
      if (!ok) setPushMsg(Notification.permission === 'denied' ? 'As notificações foram bloqueadas. Libere nas configurações do navegador para este site.' : 'Não foi possível ativar.');
    } catch { setPushMsg('Não foi possível ativar neste aparelho.'); }
  }
  const iosNeedsInstall = isIOS() && !isStandalone();
  useEffect(() => {
    (async () => {
      const g = await supabase.from('student_guardians').select('student_id').eq('email', email).eq('subscriber', true);
      const ids = (g.data ?? []).map((x) => x.student_id);
      if (!ids.length) { setStudents([]); return; }
      const s = await supabase.from('students').select('*').in('id', ids).order('name');
      setStudents(s.data ?? []);
      const rids = [...new Set((s.data ?? []).map((x) => x.route_id).filter(Boolean))] as string[];
      if (rids.length) {
        const r = await supabase.from('routes').select('*').in('id', rids);
        setRoutes(r.data ?? []);
      }
    })();
  }, [email]);

  if (!students) return <div className="center muted">Carregando…</div>;
  return (
    <div className="app">
      <TopBar />
      {!pushOn && (
        <div className="card amber">
          <b>Ative as notificações</b>
          {iosNeedsInstall ? (
            <p className="small">No iPhone, primeiro instale o app: toque em <b>Compartilhar</b> e depois em <b>Adicionar à Tela de Início</b>. Abra pelo ícone e ative aqui.</p>
          ) : !pushSupported() ? (
            <p className="small">Aqui as notificações não funcionam. Para receber os avisos, abra o site no Chrome (Android) ou instale o site no iPhone.</p>
          ) : (
            <>
              <p className="small">Receba um aviso quando a van sair, estiver chegando e quando seu filho embarcar e chegar, mesmo com o app fechado.</p>
              <button className="btn dark" onClick={activate}>Ativar notificações</button>
            </>
          )}
          {pushMsg && <p className="small" style={{ fontWeight: 700 }}>{pushMsg}</p>}
        </div>
      )}
      {students.length === 0 && <div className="card">Nenhum aluno ligado ao e-mail <b>{email}</b>. Peça para o transporte escolar cadastrar este e-mail.</div>}
      {students.map((s) => <StudentCard key={s.id} student={s} route={routes.find((r) => r.id === s.route_id)} userId={session.user.id} />)}
    </div>
  );
}

function StudentCard({ student, route, userId }: { student: Student; route?: Route; userId: string }) {
  const [trip, setTrip] = useState<Trip | null>(null);
  const [school, setSchool] = useState<School | null>(null);
  useEffect(() => {
    if (student.school_id) supabase.from('schools').select('*').eq('id', student.school_id).maybeSingle().then(({ data }) => setSchool(data));
  }, [student.school_id]);
  const [events, setEvents] = useState<TripEvent[]>([]);
  const [absences, setAbsences] = useState<Absence[]>([]);
  const seen = useRef<Set<string>>(new Set());
  const tripRef = useRef<Trip | null>(null);
  tripRef.current = trip;
  const first = student.name.split(' ')[0];

  const loadTrip = useCallback(async () => {
    if (!route) return;
    const t = await supabase.from('trips').select('*').eq('route_id', route.id).gte('started_at', startOfToday()).order('started_at', { ascending: false }).limit(1);
    const tr = t.data?.[0] ?? null;
    setTrip(tr);
    if (tr) {
      const e = await supabase.from('trip_events').select('*').eq('trip_id', tr.id).order('created_at');
      (e.data ?? []).forEach((x) => seen.current.add(x.id));
      setEvents(e.data ?? []);
    } else setEvents([]);
  }, [route?.id]);
  const loadAbs = useCallback(async () => {
    const a = await supabase.from('absences').select('*').eq('student_id', student.id).gte('date', todayISO()).order('date');
    setAbsences(a.data ?? []);
  }, [student.id]);

  useEffect(() => {
    loadTrip(); loadAbs();
    if (!route) return;
    const ch = supabase.channel(`parent-${student.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trips', filter: `route_id=eq.${route.id}` }, (p) => {
        const t = p.new as Trip;
        if (p.eventType === 'INSERT') { setTrip(t); setEvents([]); }
        else setTrip((cur) => (!cur || cur.id === t.id ? t : cur));
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'trip_events' }, (p) => {
        const e = p.new as TripEvent;
        if (seen.current.has(e.id)) return;
        seen.current.add(e.id);
        const cur = tripRef.current;
        if (cur && cur.id === e.trip_id) {
          setEvents((ev) => [...ev, e]);
          if (localStorage.getItem('push.on') !== '1') notify(student.name, eventText(e.type, e.student_id ? first : null, cur.direction));
        } else {
          loadTrip();
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'absences' }, () => loadAbs())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [loadTrip, loadAbs]);

  // Aviso de "van chegando" (uma vez por viagem)
  const nearSent = useRef<string>('');

  const st = statusFromEvents(events, student.id);
  const absentToday = absences.some((a) => a.date === todayISO());
  const absentTomorrow = absences.some((a) => a.date === tomorrowISO());
  const active = trip?.status === 'active';
  const dir = trip?.direction ?? 'ida';
  const van = active && trip?.last_lat != null ? { lat: trip.last_lat, lng: trip.last_lng! } : null;
  const fresh = trip?.last_at ? Date.now() - new Date(trip.last_at).getTime() < 2 * 60 * 1000 : false;

  let target: { lat: number; lng: number } | null = null;
  if (dir === 'ida' && st === 'pending' && student.lat != null) target = { lat: student.lat, lng: student.lng! };
  if (dir === 'ida' && st === 'boarded' && school?.lat != null) target = { lat: school.lat, lng: school.lng! };
  if (dir === 'volta' && st === 'boarded' && student.lat != null) target = { lat: student.lat, lng: student.lng! };
  const dist = van && target ? km(van.lat, van.lng, target.lat, target.lng) : null;

  useEffect(() => {
    if (trip && active && dist != null && dist < 0.8 && nearSent.current !== trip.id && (st === 'pending' || dir === 'volta')) {
      nearSent.current = trip.id;
      if (localStorage.getItem('push.on') !== '1') notify(student.name, dir === 'ida' ? `A van está chegando na sua casa. Prepare ${first}!` : `${first} está chegando em casa.`);
    }
  }, [dist, trip?.id]);

  let title: string, sub: string, color = '#F2A900';
  if (absentToday && st === 'pending') { title = `${first} não vai hoje`; sub = 'O motorista já foi avisado.'; color = '#B8B2A6'; }
  else if (!route) { title = 'Sem rota cadastrada'; sub = 'Fale com o transporte escolar.'; color = '#B8B2A6'; }
  else if (!trip) { title = 'A van ainda não saiu'; sub = 'Você será avisado quando a rota começar.'; color = '#B8B2A6'; }
  else if (st === 'dropped') { title = dir === 'ida' ? `${first} chegou ${school ? `no ${school.name}` : 'na escola'}` : `${first} chegou em casa`; sub = 'Entregue em segurança.'; color = '#1E7F46'; }
  else if (st === 'absent') { title = `${first} não embarcou hoje`; sub = 'O motorista marcou falta.'; color = '#B8B2A6'; }
  else if (st === 'boarded') { title = `${first} está na van`; sub = dist != null ? `${dir === 'ida' ? 'Chega na escola' : 'Chega em casa'} em ~${etaMinutes(dist)} min` : 'A caminho.'; color = '#1E7F46'; }
  else if (!active) { title = 'Viagem encerrada'; sub = ''; color = '#B8B2A6'; }
  else if (dir === 'volta') { title = 'A van saiu para a volta'; sub = `Aguardando ${first} embarcar${school ? ` no ${school.name}` : ' na escola'}.`; }
  else if (dist != null && dist < 0.3) { title = 'A van está chegando'; sub = `Prepare ${first}!`; }
  else { title = 'Van a caminho'; sub = dist != null ? `Chega na sua casa em ~${etaMinutes(dist)} min` : 'Aguardando a localização da van.'; }

  async function toggleAbsence(date: string, on: boolean) {
    if (on) await supabase.from('absences').insert({ student_id: student.id, date, created_by: userId });
    else await supabase.from('absences').delete().eq('student_id', student.id).eq('date', date);
    loadAbs();
  }

  const pins: Pin[] = [];
  if (student.lat != null) pins.push({ id: 'home', lat: student.lat, lng: student.lng!, label: 'Casa', color: '#FFFFFF', highlight: true });
  if (school?.lat != null) pins.push({ id: 'school', lat: school.lat, lng: school.lng!, label: school.name, color: '#1A1A18', square: true });

  const feed = [...events].reverse();

  return (
    <section className="stack" aria-label={student.name}>
      <div className="row between">
        <div>
          <h1>{student.name}</h1>
          <p className="muted small">{[student.grade, school?.name].filter(Boolean).join(' · ')}</p>
        </div>
      </div>
      <div className="card" style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
        <div className="dot" style={{ background: color, marginTop: 8 }} />
        <div>
          <h2>{title}</h2>
          {sub && <p className="muted">{sub}</p>}
        </div>
      </div>
      {(pins.length > 0 || van) && <MapView pins={pins} van={van} />}
      {route && (
        <p className="muted small">
          {route.name}{route.van_plate ? ` · placa ${route.van_plate}` : ''}{trip?.driver_name ? ` · motorista ${trip.driver_name}` : ''}
          {active && (fresh ? ' · ao vivo' : trip?.last_at ? ` · última posição ${hhmm(trip.last_at)}` : ' · aguardando GPS')}
        </p>
      )}
      <div className="grid2">
        <button className={`btn ${absentToday ? '' : 'ghost'}`} disabled={st !== 'pending'} onClick={() => toggleAbsence(todayISO(), !absentToday)}>
          {absentToday ? 'Desfazer: vai hoje' : 'Não vai hoje'}
        </button>
        <button className={`btn ${absentTomorrow ? '' : 'ghost'}`} onClick={() => toggleAbsence(tomorrowISO(), !absentTomorrow)}>
          {absentTomorrow ? 'Desfazer: vai amanhã' : 'Não vai amanhã'}
        </button>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        <div className="eyebrow">Hoje</div>
        {feed.length === 0 && <p className="muted small">Nenhuma atualização ainda.</p>}
        {feed.map((e) => (
          <div key={e.id} className="feed-item"><b>{hhmm(e.created_at)}</b><span>{eventText(e.type, e.student_id ? first : null, dir)}</span></div>
        ))}
      </div>
      <PayCard studentId={student.id} />
      {route && <MonthlyReview studentId={student.id} routeId={route.id} vanName={route.name} />}
    </section>
  );
}
