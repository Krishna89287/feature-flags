import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // The API serves the built UI from ./public, so that production is one process
  // and one port rather than a static host plus a CORS policy.
  build: { outDir: 'public', emptyOutDir: true },
  server: {
    // In development Vite serves the UI and proxies the API, so the browser sees
    // one origin here too and there is no CORS to configure in either place.
    proxy: { '/api': 'http://localhost:3000' },
  },
});
