import { supabase } from './supabase';

// Chave pública VAPID (a privada fica só no banco, acessível apenas ao servidor).
const VAPID_PUBLIC = 'BCgx4fNkl2gnR91Eb-GqZpk366r9qVcPxTBdJmeuSpFwxTxku0F0N2yKQ2Q4lnvbTF0lOCuWf7dptG6TyxUkzdI';

export function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}
export function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
}
export function isIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent); }

function b64ToUint8(b64: string) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

// Garante que este aparelho está inscrito e salvo no banco. Retorna true se ficou ativo.
export async function ensurePush(ask: boolean): Promise<boolean> {
  if (!pushSupported()) return false;
  let perm = Notification.permission;
  if (perm === 'default' && ask) perm = await Notification.requestPermission();
  if (perm !== 'granted') return false;
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToUint8(VAPID_PUBLIC) });
  const j = sub.toJSON();
  const { data: mine } = await supabase.from('push_subscriptions').select('id').eq('endpoint', j.endpoint!).maybeSingle();
  if (!mine) {
    const { error } = await supabase.from('push_subscriptions').insert({ endpoint: j.endpoint, p256dh: j.keys!.p256dh, auth: j.keys!.auth });
    if (error) {
      // O aparelho estava inscrito para outra conta: renova a inscrição para esta.
      await sub.unsubscribe();
      const fresh = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToUint8(VAPID_PUBLIC) });
      const f = fresh.toJSON();
      const r = await supabase.from('push_subscriptions').insert({ endpoint: f.endpoint, p256dh: f.keys!.p256dh, auth: f.keys!.auth });
      if (r.error) return false;
    }
  }
  localStorage.setItem('push.on', '1');
  return true;
}

export async function disablePushOnThisDevice() {
  if (!pushSupported()) return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
    await sub.unsubscribe();
  }
  localStorage.removeItem('push.on');
}
