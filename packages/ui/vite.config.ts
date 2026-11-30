import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The SPA is served under any prefix (/ovirt-provider-ovn-ui/ behind Apache),
// so all URLs are relative and routing uses the hash.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    sourcemap: true,
    chunkSizeWarningLimit: 2500,
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8099',
    },
  },
});
