// Temporary test config for the data-blocks agent (port 5176): tolerates missing CSS from in-progress agents.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
export default defineConfig({
  optimizeDeps: { exclude: ['virtual:pwa-register'] },
  plugins: [
    {
      name: 'missing-stub',
      enforce: 'pre',
      resolveId(id, importer) {
        if (id === 'virtual:pwa-register') return '\0pwa';
        if (id.endsWith('.css') && importer && id.startsWith('.')) {
          const p = path.resolve(path.dirname(importer), id);
          if (!fs.existsSync(p)) return '\0stub.css';
        }
      },
      load(id) {
        if (id === '\0stub.css') return '';
        if (id === '\0pwa') return 'export function registerSW(){ return () => {}; }';
      }
    },
    react()
  ]
});
