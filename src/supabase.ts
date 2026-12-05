import { createClient } from '@supabase/supabase-js';

// A chave "publishable" é pública por natureza: a segurança fica nas regras (RLS) do banco.
const url = import.meta.env.VITE_SUPABASE_URL || 'https://jgwpcsttkfvjzzbvvkim.supabase.co';
const key = import.meta.env.VITE_SUPABASE_KEY || 'sb_publishable_-_DGwWMWV1TbME46Amzgkw_9tFFuxqe';

export const supabase = createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' }
});
