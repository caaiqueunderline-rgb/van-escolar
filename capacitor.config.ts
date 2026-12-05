import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'br.com.vanescolar.app',
  appName: 'Van Escolar',
  webDir: 'dist',
  // useLegacyBridge evita que o GPS pare após 5 min em segundo plano.
  android: { allowMixedContent: false, useLegacyBridge: true },
  // Requisições pelo HTTP nativo: o Android não limita o envio da localização com o app em segundo plano.
  plugins: { CapacitorHttp: { enabled: true } }
};

export default config;
