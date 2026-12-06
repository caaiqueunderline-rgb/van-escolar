import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabase';
import AddressPicker from '../components/AddressPicker';
import MapView, { type Pin } from '../components/MapView';
import type { VanOffer } from '../types';
import { NpsBadge } from '../components/Nps';

type Place = { address: string; lat: number | null; lng: number | null };
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const km1 = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
type Sort = 'price' | 'time' | 'near' | 'nps';

// Página pública: a família informa casa e escola, compara vans e pede contato. Não precisa de login.
export default function FindVan() {
  const [home, setHome] = useState<Place>({ address: '', lat: null, lng: null });
  const [school, setSchool] = useState<Place>({ address: '', lat: null, lng: null });
  const [offers, setOffers] = useState<VanOffer[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [sort, setSort] = useState<Sort>('price');
  const [pick, setPick] = useState<VanOffer | null>(null);
  const [sent, setSent] = useState<VanOffer[]>([]);

  async function search() {
    if (home.lat == null || school.lat == null) { setErr('Marque o endereço de casa e o da escola.'); return; }
    setBusy(true); setErr(''); setPick(null);
    const { data, error } = await supabase.rpc('find_vans', { home_lat: home.lat, home_lng: home.lng, school_lat: school.lat, school_lng: school.lng });
    setBusy(false);
    if (error) { setErr('Não foi possível buscar agora. Tente de novo.'); return; }
    setOffers((data ?? []) as VanOffer[]);
    setTimeout(() => document.getElementById('resultados')?.scrollIntoView({ behavior: 'smooth' }), 50);
  }

  const sorted = useMemo(() => [...(offers ?? [])].sort((a, b) =>
    sort === 'price' ? (a.price_avg ?? 1e9) - (b.price_avg ?? 1e9)
      : sort === 'time' ? b.pickup_time.localeCompare(a.pickup_time)
        : sort === 'nps' ? (b.nps_count >= 3 ? b.nps ?? -999 : -999) - (a.nps_count >= 3 ? a.nps ?? -999 : -999)
          : a.detour_km - b.detour_km), [offers, sort]);

  // Resumo por empresa: menor média entre as vans dela.
  const byCompany = useMemo(() => {
    const m = new Map<string, { name: string; vans: number; best: number | null; latest: string; npsSum: number; npsN: number }>();
    (offers ?? []).forEach((o) => {
      const c = m.get(o.company_id) ?? { name: o.company_name, vans: 0, best: null, latest: '00:00', npsSum: 0, npsN: 0 };
      c.vans++;
      if (o.nps != null && o.nps_count) { c.npsSum += o.nps * o.nps_count; c.npsN += o.nps_count; }
      if (o.price_avg != null) c.best = c.best == null ? Number(o.price_avg) : Math.min(c.best, Number(o.price_avg));
      if (o.pickup_time > c.latest) c.latest = o.pickup_time;
      m.set(o.company_id, c);
    });
    return [...m.values()].sort((a, b) => (a.best ?? 1e9) - (b.best ?? 1e9));
  }, [offers]);

  const pins: Pin[] = [];
  if (home.lat != null) pins.push({ id: 'home', lat: home.lat, lng: home.lng!, label: 'Casa', color: '#F2A900', highlight: true });
  if (school.lat != null) pins.push({ id: 'school', lat: school.lat, lng: school.lng!, label: 'Escola', color: '#1A1A18', square: true });

  if (pick) return <Interest offer={pick} home={home} school={school} onBack={() => setPick(null)} onSent={() => { setSent([...sent, pick]); setPick(null); }} />;

  return (
    <div className="app">
      <header className="topbar">
        <Link to="/" className="brand" style={{ textDecoration: 'none' }}><img src="icon-192.png" alt="" /><span>Van Escolar</span></Link>
        <Link to="/" className="btn ghost sm">Entrar</Link>
      </header>
      <h1>Procurar van escolar</h1>
      <p className="muted">Informe onde a criança mora e a escola. Mostramos as vans que fazem esse caminho, com preço e horário estimado de busca.</p>

      <div className="card">
        <h2>1. Onde a criança mora</h2>
        <AddressPicker label="Endereço de casa" value={home} onChange={setHome} />
      </div>
      <div className="card">
        <h2>2. Escola</h2>
        <AddressPicker label="Nome ou endereço da escola" placeholder="Ex.: Colégio Horizonte, São Paulo" value={school} onChange={setSchool} />
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      <button className="btn big" onClick={search} disabled={busy}>{busy ? 'Procurando…' : 'Procurar vans'}</button>

      {offers && (
        <section id="resultados" className="stack" aria-label="Resultados">
          {pins.length === 2 && <MapView pins={pins} />}
          {offers.length === 0 ? (
            <div className="card">
              <h3>Nenhuma van cadastrada faz esse trajeto ainda</h3>
              <p className="muted small">Confira se a escola está marcada no lugar certo do mapa. As vans aparecem quando atendem uma escola a até 1,5 km da que você marcou e passam perto da sua casa.</p>
            </div>
          ) : (
            <>
              <h2>{offers.length} {offers.length === 1 ? 'van encontrada' : 'vans encontradas'} de {byCompany.length} {byCompany.length === 1 ? 'empresa' : 'empresas'}</h2>
              {byCompany.length > 1 && (
                <div className="table-wrap">
                  <table className="dash">
                    <thead><tr><th>Empresa</th><th>Vans</th><th>A partir de (média)</th><th>Busca mais tarde</th><th>Avaliação</th></tr></thead>
                    <tbody>{byCompany.map((c) => (
                      <tr key={c.name}><th scope="row">{c.name}</th><td>{c.vans}</td><td>{c.best != null ? brl(c.best) : 'sob consulta'}</td><td>~{c.latest}</td><td><NpsBadge nps={c.npsN ? Math.round(c.npsSum / c.npsN) : null} count={c.npsN} small /></td></tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
              <div className="seg" role="radiogroup" aria-label="Ordenar por">
                <button type="button" role="radio" aria-checked={sort === 'price'} className={sort === 'price' ? 'on' : ''} onClick={() => setSort('price')}>Menor preço</button>
                <button type="button" role="radio" aria-checked={sort === 'time'} className={sort === 'time' ? 'on' : ''} onClick={() => setSort('time')}>Busca mais tarde</button>
                <button type="button" role="radio" aria-checked={sort === 'nps'} className={sort === 'nps' ? 'on' : ''} onClick={() => setSort('nps')}>Melhor avaliação</button>
                <button type="button" role="radio" aria-checked={sort === 'near'} className={sort === 'near' ? 'on' : ''} onClick={() => setSort('near')}>Mais perto da rota</button>
              </div>
              {sorted.map((o) => {
                const done = sent.some((x) => x.route_id === o.route_id);
                return (
                  <div key={o.route_id} className="card" style={{ gap: 8 }}>
                    <div className="row between wrap">
                      <div>
                        <b>{o.company_name}</b>
                        <div className="muted small">{o.van_name} · leva ao {o.school_name}</div>
                        <div style={{ marginTop: 6 }}><NpsBadge nps={o.nps} count={o.nps_count} /></div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontFamily: 'var(--display)', fontSize: 24, fontWeight: 800 }}>{o.price_avg != null ? brl(Number(o.price_avg)) : 'Sob consulta'}</div>
                        {o.price_avg != null && <div className="muted small">{o.price_min !== o.price_max ? `${brl(Number(o.price_min))} a ${brl(Number(o.price_max))} · ` : ''}média por mês</div>}
                      </div>
                    </div>
                    <div className="row wrap small" style={{ gap: 16 }}>
                      <span>Busca estimada <b>~{o.pickup_time}</b></span>
                      <span className="muted">entrada na escola {o.entry_time}</span>
                      <span className="muted">{o.detour_km < 0.3 ? 'já passa na sua rua' : `desvio de ${km1(o.detour_km)} km na rota`}</span>
                    </div>
                    {done
                      ? <div className="notice">Pedido enviado. A {o.company_name} vai entrar em contato.</div>
                      : <button className="btn" onClick={() => setPick(o)}>Tenho interesse</button>}
                  </div>
                );
              })}
              <p className="muted small">Preços são a média do que as famílias pagam hoje nessa van; o valor final é combinado com a empresa. O horário é uma estimativa para a ida da manhã. A avaliação é a média de estrelas (1 a 5) dadas todo mês pelas famílias que usam a van, nos últimos 3 meses.</p>
            </>
          )}
        </section>
      )}
    </div>
  );
}

function Interest({ offer, home, school, onBack, onSent }: { offer: VanOffer; home: Place; school: Place; onBack: () => void; onSent: () => void }) {
  const [f, setF] = useState({ guardian_name: '', phone: '', email: '', student_name: '', grade: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr('');
    const { error } = await supabase.rpc('submit_lead', { p: {
      ...f, route_id: offer.route_id, home_address: home.address, home_lat: home.lat, home_lng: home.lng,
      school_name: offer.school_name || school.address, school_lat: school.lat, school_lng: school.lng,
      est_pickup: offer.pickup_time, quoted_price: offer.price_avg
    } });
    setBusy(false);
    if (error) { setErr(error.message || 'Não foi possível enviar.'); return; }
    onSent();
  }
  return (
    <div className="app">
      <header className="topbar">
        <span className="brand"><img src="icon-192.png" alt="" /><span>Van Escolar</span></span>
        <button className="btn ghost sm" onClick={onBack}>Voltar</button>
      </header>
      <form className="card" onSubmit={submit}>
        <h2>Interesse na {offer.company_name}</h2>
        <p className="muted small">{offer.van_name} · {offer.school_name} · busca estimada ~{offer.pickup_time}</p>
        <div className="grid2 resp">
          <label>Seu nome<input required minLength={2} value={f.guardian_name} onChange={(e) => setF({ ...f, guardian_name: e.target.value })} autoComplete="name" /></label>
          <label>Telefone com DDD<input required type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} autoComplete="tel" placeholder="(11) 91234-5678" /></label>
          <label>E-mail<input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" placeholder="Para receber o login do app" /></label>
          <label>Nome da criança<input required minLength={2} value={f.student_name} onChange={(e) => setF({ ...f, student_name: e.target.value })} /></label>
          <label>Série / turma<input value={f.grade} onChange={(e) => setF({ ...f, grade: e.target.value })} placeholder="Ex.: 3º ano" /></label>
        </div>
        <p className="muted small">A empresa recebe seu contato e o endereço marcado no mapa para confirmar vaga e preço. Com e-mail, você recebe o login para acompanhar a van em tempo real depois da matrícula.</p>
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn big" disabled={busy}>{busy ? 'Enviando…' : 'Enviar interesse'}</button>
      </form>
    </div>
  );
}
