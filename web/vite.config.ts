import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Backend for /api and /media during development.
// Default: local server. Override to use a running instance, e.g.:
//   GLOTZI_API=https://glotzi.yourdomain.tld npm run dev
const target = process.env.GLOTZI_API ?? 'http://localhost:8080';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': { target, changeOrigin: true },
      '/media': { target, changeOrigin: true },
    },
  },
});
