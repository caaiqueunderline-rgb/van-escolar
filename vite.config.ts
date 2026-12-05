import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// base './' funciona no GitHub Pages (subpasta) e em qualquer domínio.
export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: null,
      includeAssets: ['icon.svg', 'push-sw.js'],
      manifest: {
        name: 'Van Escolar',
        short_name: 'Van Escolar',
        description: 'Acompanhe a van escolar em tempo real.',
        lang: 'pt-BR',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#FAF7F0',
        theme_color: '#F2A900',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      },
      workbox: {
        navigateFallback: 'index.html',
        importScripts: ['push-sw.js'],
        // Nunca guardar em cache chamadas ao Supabase nem tiles de mapa.
        runtimeCaching: []
      }
    })
  ]
});
