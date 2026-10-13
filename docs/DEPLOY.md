# Deploying UniNote

UniNote is a static, offline-first PWA: a folder of files, no server code, no database. Any static host can serve it.

## 1. Build

```bash
npm ci
BASE=/uninote/ npm run build      # BASE = the URL path the app is served from; "/" for a root domain
```

`dist/` is the whole deployment. The `BASE` must match the path on the host exactly (leading and trailing slash) because the
service worker, manifest, fonts and the PDF worker are all resolved relative to it. In GitHub Actions the CI workflow reads it
from the repository variable `UNINOTE_BASE`.

## 2. Serve

| Path | Cache-Control | Why |
|---|---|---|
| `index.html`, `sw.js`, `manifest.webmanifest`, `compat.js` | `no-cache` | The service worker must see new builds; the HTML names the hashed assets. |
| `assets/**` | `public, max-age=31536000, immutable` | Every file name carries a content hash. |
| everything else (`icon-*.png`, `icon.svg`) | `public, max-age=86400` | |

- Serve `index.html` for the base path itself (e.g. `/uninote/` and `/uninote/index.html`). There is no client-side routing,
  so no SPA rewrite rule is needed, but a 404 for the base path must not happen.
- Serve over **HTTPS** (service workers, camera, microphone, Web Locks and `crypto.subtle` all require a secure context).
- Content types: `.webmanifest` → `application/manifest+json`, `.mjs` → `text/javascript`, `.woff2` → `font/woff2`.

### Security headers

```
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' https://doi.org https://api.crossref.org; frame-ancestors 'none'; base-uri 'self'; form-action 'self'
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
Permissions-Policy: camera=(self), microphone=(self), geolocation=(self), screen-wake-lock=(self)
Cross-Origin-Opener-Policy: same-origin
```

`'unsafe-inline'` for styles is needed by KaTeX and React inline styles. Scripts need no inline allowance: `compat.js` is a
file. `connect-src` lists the only two hosts the app ever contacts (DOI lookup in the Library, user-initiated); everything
else is local.

### nginx example

```nginx
location /uninote/ {
  alias /srv/uninote/dist/;
  index index.html;
  add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' https://doi.org https://api.crossref.org; frame-ancestors 'none'; base-uri 'self'; form-action 'self'" always;
  add_header Referrer-Policy "no-referrer" always;
  add_header X-Content-Type-Options "nosniff" always;
  add_header Permissions-Policy "camera=(self), microphone=(self), geolocation=(self), screen-wake-lock=(self)" always;

  location ~* ^/uninote/assets/ { expires 1y; add_header Cache-Control "public, immutable"; }
  location ~* ^/uninote/(index\.html|sw\.js|manifest\.webmanifest|compat\.js)$ { add_header Cache-Control "no-cache"; }
}
```

### Netlify / Cloudflare Pages style `_headers`

```
/uninote/assets/*
  Cache-Control: public, max-age=31536000, immutable
/uninote/index.html
  Cache-Control: no-cache
/uninote/sw.js
  Cache-Control: no-cache
/uninote/manifest.webmanifest
  Cache-Control: no-cache
/uninote/*
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' https://doi.org https://api.crossref.org; frame-ancestors 'none'; base-uri 'self'; form-action 'self'
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Permissions-Policy: camera=(self), microphone=(self), geolocation=(self), screen-wake-lock=(self)
```

### Cloudflare Workers (static assets)

`wrangler.jsonc` at the repository root deploys `dist/` as Worker static assets with SPA fallback. In the Cloudflare
dashboard the Workers Builds settings for the project should be: build command `npm run build`, deploy command
`npx wrangler deploy`, root directory `/`. Leave `BASE` unset (the Worker serves from `/`). Cloudflare adds its own
caching; the headers in §2 can be set with a `public/_headers` file (Workers static assets honour it). `.npmrc` sets
`playwright_skip_browser_download=1` so the hosted install does not try to download browsers (the smoke job installs
Chromium explicitly); if the build image ignores `.npmrc`, set the environment variable `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`
in the project settings.

## 3. Updates

The service worker is registered in **prompt** mode: after a deploy, open tabs show "A new version of UniNote is ready"
with a *Reload now* button, and reload only after pending edits are flushed. The app also checks for a new build once an
hour. Never serve `sw.js` with a long cache lifetime, or users keep the old build until the cache expires.

## 4. Data and storage model (what to tell users)

- Notes live in the browser's IndexedDB for the app's origin and path. They never leave the device; there is no account.
- The backup is the vault archive (Settings → Backup & export). Moving to another device = export, then restore.
- Installing the app (Add to Home Screen / Install) protects the data from browser eviction. On iOS Safari, data of a site
  not visited for seven days can be deleted unless the app is installed.
- Supported browsers: Safari / iOS 16.4+, Chrome / Edge 92+, Firefox 90+. Older browsers see a message (`compat.js`).
- Two tabs of the same browser profile: the first one writes, later ones are read-only until the user takes over.

## 5. Checklist before going live

- [ ] `BASE` matches the served path; `curl https://host/uninote/manifest.webmanifest` returns the manifest.
- [ ] `sw.js` and `index.html` are `no-cache`; `assets/` is immutable.
- [ ] HTTPS, the CSP above, and the `Permissions-Policy` are in place.
- [ ] Lighthouse PWA audit: installable, works offline.
- [ ] CI is green on `main` (typecheck, unit tests, build, headless smoke).
- [ ] A test user has: created a page, reloaded (persists), gone offline and reloaded (still works), exported and restored a backup.
