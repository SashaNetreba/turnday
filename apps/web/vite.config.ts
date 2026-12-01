import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The page calls the API on the same origin; Vite forwards /api to the NestJS app (no CORS needed).
const proxy = { '/api': 'http://localhost:3000' };

export default defineConfig({
  plugins: [react()],
  server: { proxy },
  preview: { proxy, port: 4173, strictPort: true },
});
