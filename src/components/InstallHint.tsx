import { useEffect, useState } from 'react';
import { isNative } from '../geo';

type BIP = Event & { prompt: () => Promise<void> };

export default function InstallHint() {
  const [evt, setEvt] = useState<BIP | null>(null);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  useEffect(() => {
    const h = (e: Event) => { e.preventDefault(); setEvt(e as BIP); };
    window.addEventListener('beforeinstallprompt', h);
    return () => window.removeEventListener('beforeinstallprompt', h);
  }, []);
  if (standalone || isNative) return null;
  if (evt) return <button className="btn ghost" onClick={() => evt.prompt()}>Instalar no celular</button>;
  if (ios) return <p className="muted small">Para instalar no iPhone: toque em <b>Compartilhar</b> e depois em <b>Adicionar à Tela de Início</b>.</p>;
  return <p className="muted small">Dica: no celular, use o menu do navegador e toque em <b>Instalar app</b> ou <b>Adicionar à tela inicial</b>.</p>;
}
