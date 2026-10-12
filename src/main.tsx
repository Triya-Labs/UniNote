import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import '@fontsource-variable/inter';
import '@fontsource-variable/source-serif-4';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
import 'katex/dist/katex.min.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/editor.css';
import './styles/views.css';
import { App } from './App';
import * as storeModule from './store';
import { init, useStore, flush, toast } from './store';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { errorText } from './boot';
import { installViewportVars } from './util/viewport';

if (import.meta.env.DEV) Object.assign(window as any, { __store: useStore, __app: storeModule });

// ---------------------------------------------------------------- service worker: never reload under the user
const updateSW = registerSW({
  onNeedRefresh() {
    toast('A new version of UniNote is ready.', {
      sticky: true,
      action: { label: 'Reload now', run: async () => { await flush(); await updateSW(true); } }
    });
  },
  onOfflineReady() { toast('UniNote is ready to work offline.', { tone: 'ok' }); },
  onRegisteredSW(_url, reg) {
    // Check for a new build once an hour while the app stays open.
    if (reg) setInterval(() => { if (navigator.onLine) reg.update().catch(() => {}); }, 60 * 60_000);
  }
});

// ---------------------------------------------------------------- global error reporting
let lastErrAt = 0;
function report(kind: string, e: unknown) {
  console.error(`[UniNote] ${kind}`, e);
  if (Date.now() - lastErrAt < 4000) return; // one toast per burst
  lastErrAt = Date.now();
  const msg = errorText(e);
  if (/ResizeObserver loop/.test(msg)) return;
  if (useStore.getState().ready) toast('Something went wrong: ' + msg.slice(0, 160), { tone: 'err' });
}
window.addEventListener('error', (ev) => report('error', ev.error ?? ev.message));
window.addEventListener('unhandledrejection', (ev) => report('unhandled rejection', ev.reason));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary scope="app">
      <App />
    </ErrorBoundary>
  </StrictMode>
);

init();
installViewportVars();
