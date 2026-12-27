import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Item 3.10: "React + Vite... under app/web/, served by the same Hono
// process in production". In dev, Vite runs its own server for HMR and
// proxies every API path through to the Hono process (npm run dev starts
// both, scripts/dev.mjs); in production, `vite build`'s output
// (`web/dist`) is what src/index.ts serves directly — no separate
// frontend server or CDN.
export const API_PATHS = [
  '/auth',
  '/tools',
  '/tokens',
  '/change-records',
  '/me',
  '/health',
  '/businesses',
  '/business',
  '/members',
  '/events',
  // Item 3.18
  '/setup',
  // Item 3.14
  '/catalog',
  '/entities',
  '/recipes',
  '/dishes',
  '/provenance',
  // Item 3.15. Trailing slash: '/overview' bare is also this app's own
  // Overview *page* route (Router.tsx) — without the slash, a hard
  // reload/deep-link to that page gets proxied straight to the backend
  // (which has no bare '/overview' route of its own and falls through to
  // serving the production build) instead of vite transforming its own
  // dev index.html. Every actual API call here is always a sub-path
  // ('/overview/sales' etc.), so the slash loses nothing real.
  '/overview/',
  // Item 3.16: same reasoning as '/overview/' above — '/import' bare is
  // the Import page's own route.
  '/import/',
  // Item 3.33: '/settings' bare is the Settings page.
  '/settings/',
  // Item 3.46
  '/local/',
]

export default defineConfig({
  root: __dirname,
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: Object.fromEntries(API_PATHS.map((path) => [path, { target: 'http://127.0.0.1:3000', changeOrigin: true }])),
  },
})
