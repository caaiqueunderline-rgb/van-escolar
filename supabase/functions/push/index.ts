// Envia Web Push aos responsáveis. Chamada pelos gatilhos do banco (pg_net), nunca pelo app.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false }
});

let cfg: { vapid_public: string; vapid_private: string; vapid_subject: string; hook_secret: string } | null = null;
async function config() {
  if (!cfg) {
    const { data, error } = await db.from('push_config').select('*').eq('id', 1).single();
    if (error) throw error;
    cfg = data;
    webpush.setVapidDetails(data.vapid_subject, data.vapid_public, data.vapid_private);
  }
  return cfg!;
}

function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}

async function guardianEmails(studentIds: string[]) {
  if (!studentIds.length) return [];
  // Só assinantes recebem avisos.
  const { data } = await db.from('student_guardians').select('email').in('student_id', studentIds).eq('subscriber', true).not('email', 'is', null);
  return [...new Set((data ?? []).map((g) => g.email as string))];
}

async function send(emails: string[], title: string, body: string, tag: string) {
  if (!emails.length) return 0;
  const { data: subs } = await db.from('push_subscriptions').select('*').in('email', emails);
  let ok = 0;
  await Promise.all((subs ?? []).map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify({ title, body, tag }),
        { TTL: 600, urgency: 'high' }
      );
      ok++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.from('push_subscriptions').delete().eq('id', s.id);
      else console.error('push falhou', code, (e as Error).message);
    }
  }));
  return ok;
}

Deno.serve(async (req) => {
  try {
    const c = await config();
    if (req.headers.get('x-push-secret') !== c.hook_secret) return new Response('forbidden', { status: 403 });
    const p = await req.json();

    if (p.kind === 'event') {
      const { data: ev } = await db.from('trip_events').select('*, trips(route_id, direction)').eq('id', p.id).single();
      if (!ev) return new Response('no event', { status: 404 });
      const dir: 'ida' | 'volta' = ev.trips.direction;
      if (ev.type === 'started') {
        const { data: st } = await db.from('students').select('id').eq('route_id', ev.trips.route_id);
        const { data: abs } = await db.from('absences').select('student_id').eq('date', today());
        const absent = new Set((abs ?? []).map((a) => a.student_id));
        const ids = (st ?? []).map((s) => s.id).filter((id) => !absent.has(id));
        const sent = await send(await guardianEmails(ids), 'Van Escolar',
          dir === 'ida' ? 'A van saiu para buscar os alunos.' : 'A van saiu da escola.', `trip-${ev.trip_id}`);
        return Response.json({ sent });
      }
      if (!ev.student_id) return Response.json({ sent: 0 });
      const { data: s } = await db.from('students').select('name').eq('id', ev.student_id).single();
      const first = (s?.name ?? 'Seu filho').split(' ')[0];
      const text = ev.type === 'boarded' ? `${first} embarcou na van.`
        : ev.type === 'absent' ? `${first} não embarcou (o motorista marcou falta).`
        : dir === 'ida' ? `${first} chegou na escola.` : `${first} desembarcou em casa.`;
      const sent = await send(await guardianEmails([ev.student_id]), s?.name ?? 'Van Escolar', text, `st-${ev.student_id}`);
      return Response.json({ sent });
    }

    if (p.kind === 'near') {
      const { data: t } = await db.from('trips').select('direction').eq('id', p.trip_id).single();
      const { data: s } = await db.from('students').select('name').eq('id', p.student_id).single();
      const first = (s?.name ?? 'seu filho').split(' ')[0];
      const text = t?.direction === 'volta' ? `${first} está chegando em casa.` : `A van está chegando. Prepare ${first}!`;
      const sent = await send(await guardianEmails([p.student_id]), s?.name ?? 'Van Escolar', text, `st-${p.student_id}`);
      return Response.json({ sent });
    }

    if (p.kind === 'test' && p.email) {
      const sent = await send([String(p.email).toLowerCase()], 'Van Escolar', 'Notificações ativadas com sucesso.', 'test');
      return Response.json({ sent });
    }
    return new Response('bad request', { status: 400 });
  } catch (e) {
    console.error(e);
    return new Response('error', { status: 500 });
  }
});
