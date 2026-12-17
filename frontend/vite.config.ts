import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const host = '127.0.0.1';
const apiPort = Number(process.env.API_PORT ?? '3001');

export default defineConfig({
  plugins: [react()],
  server: {
    host,
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': `http://${host}:${apiPort}`,
    },
  },
});
