import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Item 3.10: "React + Vite... under app/web/, served by the same Hono
// process in production". In dev, Vite runs its own server for HMR and
// proxies every API path through to the Hono process (npm run dev starts
// both, scripts/dev.mjs); in production, `vite build`'s output
// (`web/dist`) is what src/index.ts serves directly — no separate
// frontend server or CDN.
const API_PATHS = [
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
  // Item 3.14
  '/catalog',
  '/entities',
  '/recipes',
  '/dishes',
  '/provenance',
  // Item 3.15
  '/overview',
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
