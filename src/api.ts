import { supabase } from './supabase';

export async function adminUsers(body: Record<string, unknown>): Promise<{ error?: string; user_created?: boolean; company?: any }> {
  const { data, error } = await supabase.functions.invoke('admin-users', { body });
  if (error) {
    try { const j = await (error as any).context?.json(); if (j?.error) return { error: j.error }; } catch { /* */ }
    return { error: 'Não foi possível criar o login.' };
  }
  return data;
}

export async function payments(body: Record<string, unknown>): Promise<any> {
  const { data, error } = await supabase.functions.invoke('payments', { body });
  if (error) {
    try { const j = await (error as any).context?.json(); if (j?.error) return { error: j.error }; } catch { /* */ }
    return { error: 'Não foi possível falar com o servidor de pagamentos.' };
  }
  return data;
}
