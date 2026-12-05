import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import 'leaflet/dist/leaflet.css';
import './styles.css';
import App from './App';
import { isNative } from './geo';

// Service worker (PWA e push) só no navegador; no app Android o conteúdo já vem no APK.
if (!isNative) import('virtual:pwa-register').then(({ registerSW }) => registerSW({ immediate: true }));

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </React.StrictMode>
);
