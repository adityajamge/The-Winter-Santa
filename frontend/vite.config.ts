import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const host = '127.0.0.1';
const apiPort = Number(process.env.API_PORT ?? '3001');

export default defineConfig({
  appType: 'mpa',
  plugins: [react()],
  build: {
    rolldownOptions: {
      input: {
        landing: resolve(import.meta.dirname, 'index.html'),
        dashboard: resolve(import.meta.dirname, 'dashboard.html'),
        appDashboard: resolve(import.meta.dirname, 'app/dashboard.html'),
        appProfile: resolve(import.meta.dirname, 'app/profile.html'),
        appEvents: resolve(import.meta.dirname, 'app/my-events.html'),
        appEvent: resolve(import.meta.dirname, 'app/event.html'),
        appWishlist: resolve(import.meta.dirname, 'app/wishlist.html'),
        appConcierge: resolve(import.meta.dirname, 'app/ai-gift-concierge.html'),
        appConnections: resolve(import.meta.dirname, 'app/connections.html'),
        appMessages: resolve(import.meta.dirname, 'app/messages.html'),
        invite: resolve(import.meta.dirname, 'invite.html'),
      },
    },
  },
  server: {
    host,
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': `http://${host}:${apiPort}`,
    },
  },
});
