// Cria contas (login + senha) sem cadastro aberto:
// - admin da plataforma cria empresas e o login do dono;
// - dono da empresa cria logins de motoristas e responsáveis.
import { createClient } from 'npm:@supabase/supabase-js@2';

const URL = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function findUser(email: string) {
  // Lista paginada (volume pequeno nesta fase).
  for (let page = 1; page < 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const u = data.users.find((x) => (x.email ?? '').toLowerCase() === email);
    if (u) return u;
    if (data.users.length < 200) return null;
  }
  return null;
}

async function ensureUser(email: string, password: string, name?: string) {
  const existing = await findUser(email);
  if (existing) return { id: existing.id, created: false };
  if (!password || password.length < 6) throw new Error('A senha precisa ter pelo menos 6 caracteres.');
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { ...(name ? { name } : {}), must_change_password: true } });
  if (error) throw error;
  return { id: data.user.id, created: true };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const token = (req.headers.get('Authorization') ?? '').replace('Bearer ', '');
    const { data: who } = await admin.auth.getUser(token);
    if (!who?.user) return json({ error: 'Faça login novamente.' }, 401);
    const callerId = who.user.id;
    const { data: isAdmin } = await admin.from('platform_admins').select('user_id').eq('user_id', callerId).maybeSingle();

    const p = await req.json();
    const email = String(p.email ?? '').trim().toLowerCase();
    if (!email.includes('@')) return json({ error: 'E-mail inválido.' }, 400);

    if (p.action === 'create_company') {
      if (!isAdmin) return json({ error: 'Sem permissão.' }, 403);
      const u = await ensureUser(email, p.password, p.owner_name);
      const { data, error } = await admin.from('companies')
        .insert({ name: String(p.name).trim(), owner_id: u.id, owner_email: email, owner_name: p.owner_name ?? null, phone: p.phone ?? null })
        .select().single();
      if (error) throw error;
      return json({ company: data, user_created: u.created });
    }

    if (p.action === 'create_user') {
      const { data: c } = await admin.from('companies').select('owner_id').eq('id', p.company_id).maybeSingle();
      if (!c || (c.owner_id !== callerId && !isAdmin)) return json({ error: 'Sem permissão.' }, 403);
      const u = await ensureUser(email, p.password, p.name);
      return json({ user_created: u.created });
    }

    if (p.action === 'reset_password') {
      // Admin troca qualquer senha. A empresa troca a de pais e motoristas ligados a ela.
      let allowed = !!isAdmin;
      if (!allowed && p.company_id) {
        const { data: c } = await admin.from('companies').select('owner_id').eq('id', p.company_id).maybeSingle();
        if (c && c.owner_id === callerId) {
          const { data: drv } = await admin.from('routes').select('id').eq('company_id', p.company_id).eq('driver_email', email).limit(1);
          const { data: st } = await admin.from('students').select('id').eq('company_id', p.company_id);
          const ids = (st ?? []).map((x) => x.id);
          const { data: g } = ids.length ? await admin.from('student_guardians').select('id').eq('email', email).in('student_id', ids).limit(1) : { data: [] };
          allowed = (drv?.length ?? 0) > 0 || (g?.length ?? 0) > 0;
        }
      }
      if (!allowed) return json({ error: 'Sem permissão para trocar a senha deste usuário.' }, 403);
      const u = await findUser(email);
      if (!u) return json({ error: 'Este e-mail ainda não tem login. Cadastre uma senha para criar.' }, 404);
      const password = p.password ? String(p.password) : '123456';
      if (password.length < 6) return json({ error: 'A senha precisa ter pelo menos 6 caracteres.' }, 400);
      const { error } = await admin.auth.admin.updateUserById(u.id, { password, user_metadata: { ...(u.user_metadata ?? {}), must_change_password: true } });
      if (error) throw error;
      return json({ ok: true, password });
    }
    return json({ error: 'Ação inválida.' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message ?? 'Erro.' }, 500);
  }
});
