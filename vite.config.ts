import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath, URL } from 'node:url';

// BASE lets the GitHub Pages workflow serve the app from /<repo>/.
const base = process.env.BASE ?? '/';

export default defineConfig({
  base,
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [
    react(),
    VitePWA({
      // 'prompt': the app shows a "new version ready" toast and reloads only after the user agrees (and edits are flushed).
      registerType: 'prompt',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'UniNote — Universal Engineering Notebook',
        short_name: 'UniNote',
        description: 'Offline-first notebook for engineers: text, ink, math, units and sources on one page.',
        theme_color: '#f6f3ec',
        background_color: '#f6f3ec',
        display: 'standalone',
        orientation: 'any',
        start_url: '.',
        scope: '.',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' }
        ],
        // POST so other apps can send files (photos, PDFs, audio, CSV …), handled by public/share-target-sw.js.
        share_target: {
          action: './share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            title: 'title', text: 'text', url: 'url',
            files: [{ name: 'files', accept: ['image/*', 'application/pdf', 'audio/*', 'text/*', '.csv', '.tsv', '.md', '.docx', '.xlsx'] }]
          }
        }
      },
      workbox: {
        // woff2 is enough for every supported browser; the woff/ttf fallbacks would add ~0.8 MB per install.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,mjs}'],
        globIgnores: ['**/node_modules/**'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: 'index.html',
        importScripts: ['share-target-sw.js']
      }
    })
  ],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      output: {
        // Big, rarely-changing libraries in their own chunks (D-8): the service worker still precaches everything, so
        // first-load bytes are unchanged, but the browser fetches them in parallel and a release that only touches app
        // code leaves these hashes — and the user's cached copies — alone.
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/](mathjs|decimal\.js|complex\.js|fraction\.js|typed-function|javascript-natural-sort|escape-latex|seedrandom|tiny-emitter|@babel[\\/]runtime)[\\/]/.test(id)) return 'mathjs';
          if (/[\\/]node_modules[\\/]katex[\\/]/.test(id)) return 'katex';
          if (/[\\/]node_modules[\\/]jszip[\\/]/.test(id)) return 'jszip';
          if (/[\\/]node_modules[\\/]pdfjs-dist[\\/]/.test(id)) return 'pdfjs';
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler|zustand)[\\/]/.test(id)) return 'react';
          return undefined;
        }
      }
    }
  },
  worker: { format: 'es' }
});
