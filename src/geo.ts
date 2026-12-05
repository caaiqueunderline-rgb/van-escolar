import { Capacitor, registerPlugin } from '@capacitor/core';
import type { BackgroundGeolocationPlugin } from '@capacitor-community/background-geolocation';

export const SITE_URL = 'https://caaiqueunderline-rgb.github.io/van-escolar/';
export const APK_URL = 'https://github.com/caaiqueunderline-rgb/van-escolar/releases/download/app-android/van-escolar.apk';
export const isAndroidWeb = !Capacitor.isNativePlatform() && /android/i.test(navigator.userAgent);
export const isNative = Capacitor.isNativePlatform();
const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation');

export type Fix = { lat: number; lng: number };

// No app Android: GPS em segundo plano (continua com Waze aberto e tela apagada, com aviso fixo na barra).
// No navegador: watchPosition comum (para quando o app sai da tela).
export async function startLocation(onFix: (f: Fix) => void, onError: (msg: string) => void): Promise<() => void> {
  if (isNative) {
    const id = await BackgroundGeolocation.addWatcher(
      {
        backgroundTitle: 'Van Escolar em rota',
        backgroundMessage: 'Enviando a localização da van para os pais.',
        requestPermissions: true,
        stale: false,
        distanceFilter: 15
      },
      (loc, err) => {
        if (err) {
          if (err.code === 'NOT_AUTHORIZED') {
            onError('Permita a localização do Van Escolar nas configurações do celular.');
            BackgroundGeolocation.openSettings().catch(() => {});
          } else onError('Sem sinal de GPS no momento.');
          return;
        }
        if (loc) onFix({ lat: loc.latitude, lng: loc.longitude });
      }
    );
    return () => { BackgroundGeolocation.removeWatcher({ id }).catch(() => {}); };
  }
  if (!('geolocation' in navigator)) { onError('Este celular não tem GPS disponível no navegador.'); return () => {}; }
  const wid = navigator.geolocation.watchPosition(
    (p) => onFix({ lat: p.coords.latitude, lng: p.coords.longitude }),
    (e) => onError(e.code === 1 ? 'Permita o acesso à localização para os pais verem a van.' : 'Sem sinal de GPS no momento.'),
    { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 }
  );
  return () => navigator.geolocation.clearWatch(wid);
}

// Abre links de mapa: no app nativo, o Android entrega direto ao Google Maps / Waze.
export function openExternal(url: string) {
  if (isNative) window.location.href = url;
  else window.open(url, '_blank');
}
