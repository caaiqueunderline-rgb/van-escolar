import type { PlanStop, Route, School, Student } from './types';
import { km } from './lib';

export type Dir = 'ida' | 'volta';
export type LatLng = { lat: number; lng: number };

export function stopKey(s: PlanStop) { return s.type === 'pickup' ? `p:${s.student_id}` : `s:${s.school_id}`; }

// Paradas da rota num sentido: usa o plano salvo e completa com o que faltar.
export function buildPlan(route: Route, students: Student[], schools: School[], dir: Dir): PlanStop[] {
  const mine = students.filter((s) => s.route_id === route.id);
  const schoolIds = [...new Set(mine.map((s) => s.school_id).filter(Boolean))] as string[];
  const valid = new Set([...mine.map((s) => `p:${s.id}`), ...schoolIds.filter((id) => schools.some((x) => x.id === id)).map((id) => `s:${id}`)]);
  const saved = (dir === 'ida' ? route.plan_ida : route.plan_volta) ?? [];
  const out: PlanStop[] = [];
  const seen = new Set<string>();
  for (const st of saved) { const k = stopKey(st); if (valid.has(k) && !seen.has(k)) { out.push(st); seen.add(k); } }
  const byOrder = [...mine].sort((a, b) => a.stop_order - b.stop_order);
  const pick = byOrder.map((s) => ({ type: 'pickup', student_id: s.id }) as PlanStop).filter((x) => !seen.has(stopKey(x)));
  const sch = schoolIds.map((id) => ({ type: 'school', school_id: id }) as PlanStop).filter((x) => valid.has(stopKey(x)) && !seen.has(stopKey(x)));
  if (dir === 'ida') out.push(...pick, ...sch); else out.unshift(...sch), out.push(...pick.reverse());
  return out;
}

// Regra: na ida, a escola vem depois de buscar todos os seus alunos; na volta, antes de deixá-los.
export function predecessors(plan: PlanStop[], students: Student[], dir: Dir): number[][] {
  const idx = new Map(plan.map((s, i) => [stopKey(s), i]));
  const preds: number[][] = plan.map(() => []);
  for (const s of students) {
    if (!s.school_id) continue;
    const p = idx.get(`p:${s.id}`), sc = idx.get(`s:${s.school_id}`);
    if (p == null || sc == null) continue;
    if (dir === 'ida') preds[sc].push(p); else preds[p].push(sc);
  }
  return preds;
}

export function feasible(order: number[], preds: number[][]) {
  const pos = new Map(order.map((n, i) => [n, i]));
  return order.every((n) => preds[n].every((p) => (pos.get(p) ?? -1) < pos.get(n)!));
}

export function stopPoint(s: PlanStop, students: Student[], schools: School[]): LatLng | null {
  if (s.type === 'pickup') { const st = students.find((x) => x.id === s.student_id); return st?.lat != null ? { lat: st.lat, lng: st.lng! } : null; }
  const sc = schools.find((x) => x.id === s.school_id); return sc?.lat != null ? { lat: sc.lat, lng: sc.lng! } : null;
}

// Matriz de tempos (segundos) e distâncias (metros). OSRM público (grátis); se falhar, linha reta x 1,35 a 25 km/h.
export async function travelMatrix(points: LatLng[]): Promise<{ dur: number[][]; dist: number[][]; real: boolean }> {
  try {
    const coords = points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
    const r = await fetch(`https://router.project-osrm.org/table/v1/driving/${coords}?annotations=duration,distance`);
    const j = await r.json();
    if (j.code === 'Ok' && j.durations) return { dur: j.durations, dist: j.distances, real: true };
  } catch { /* fallback */ }
  const dist = points.map((a) => points.map((b) => km(a.lat, a.lng, b.lat, b.lng) * 1350));
  return { dur: dist.map((row) => row.map((m) => m / (25000 / 3600))), dist, real: false };
}

export async function routeLine(points: LatLng[]): Promise<[number, number][]> {
  if (points.length < 2) return [];
  try {
    const coords = points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
    const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`);
    const j = await r.json();
    if (j.code === 'Ok') return j.routes[0].geometry.coordinates.map((c: [number, number]) => [c[1], c[0]]);
  } catch { /* */ }
  return points.map((p) => [p.lat, p.lng]);
}

// Custo de uma ordem: do ponto de partida (índice n, se houver) até a última parada.
function cost(order: number[], m: number[][], start: number | null) {
  let c = 0, prev = start;
  for (const n of order) { if (prev != null) c += m[prev][n]; prev = n; }
  return c;
}

// Melhor ordem com restrições de precedência: construção gulosa aleatória + realocação e 2-opt, várias tentativas.
export function solve(n: number, m: number[][], preds: number[][], start: number | null, tries = 40): number[] {
  let best: number[] = [], bestC = Infinity;
  for (let t = 0; t < tries; t++) {
    const done = new Set<number>(); const order: number[] = []; let prev = start;
    while (order.length < n) {
      const avail = [...Array(n).keys()].filter((i) => !done.has(i) && preds[i].every((p) => done.has(p)));
      avail.sort((a, b) => (prev == null ? 0 : m[prev][a] - m[prev][b]));
      const k = t === 0 ? 0 : Math.min(avail.length - 1, Math.floor(Math.random() ** 2 * Math.min(3, avail.length)));
      const pick = avail[k]; order.push(pick); done.add(pick); prev = pick;
    }
    let cur = order, curC = cost(cur, m, start), improved = true;
    while (improved) {
      improved = false;
      for (let i = 0; i < n && !improved; i++) for (let j = 0; j < n && !improved; j++) {
        if (i === j) continue;
        const cand = [...cur]; const [x] = cand.splice(i, 1); cand.splice(j, 0, x);
        if (feasible(cand, preds)) { const c = cost(cand, m, start); if (c < curC - 1e-6) { cur = cand; curC = c; improved = true; } }
      }
      for (let i = 0; i < n - 1 && !improved; i++) for (let j = i + 1; j < n && !improved; j++) {
        const cand = [...cur.slice(0, i), ...cur.slice(i, j + 1).reverse(), ...cur.slice(j + 1)];
        if (feasible(cand, preds)) { const c = cost(cand, m, start); if (c < curC - 1e-6) { cur = cand; curC = c; improved = true; } }
      }
    }
    if (curC < bestC) { best = cur; bestC = curC; }
  }
  return best;
}

export async function optimize(plan: PlanStop[], students: Student[], schools: School[], dir: Dir, start: LatLng | null) {
  const withPt = plan.map((s) => ({ s, pt: stopPoint(s, students, schools) }));
  const located = withPt.filter((x) => x.pt);
  const missing = withPt.filter((x) => !x.pt).map((x) => x.s);
  const sub = located.map((x) => x.s);
  const pts = located.map((x) => x.pt!) as LatLng[];
  if (start) pts.push(start);
  const { dur, dist, real } = await travelMatrix(pts);
  const preds = predecessors(sub, students, dir);
  const startIdx = start ? sub.length : null;
  const order = solve(sub.length, dur, preds, startIdx);
  const ordered = order.map((i) => sub[i]);
  return { plan: [...ordered, ...missing], minutes: Math.round(cost(order, dur, startIdx) / 60), km: cost(order, dist, startIdx) / 1000, real, missing: missing.length };
}

export function planStats(plan: PlanStop[], students: Student[], schools: School[], start: LatLng | null) {
  const pts = [start, ...plan.map((s) => stopPoint(s, students, schools))].filter(Boolean) as LatLng[];
  let d = 0; for (let i = 1; i < pts.length; i++) d += km(pts[i - 1].lat, pts[i - 1].lng, pts[i].lat, pts[i].lng) * 1.35;
  return { km: d, minutes: Math.round((d / 25) * 60) };
}
