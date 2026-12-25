import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const API_TARGET = 'http://localhost:3000';
const AGENTS_TARGET = 'http://localhost:3100';
const PROXY_PATHS = [
  '/tickets',
  '/approvals',
  '/runs',
  '/health',
  '/auth',
  '/tenants',
  '/overview',
  '/evaluations',
  '/knowledge',
  '/system',
  '/admin',
];

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      ...Object.fromEntries(
        PROXY_PATHS.map((path) => [
          path,
          { target: API_TARGET, changeOrigin: true },
        ]),
      ),
      '/api/agents': { target: AGENTS_TARGET, changeOrigin: true },
    },
  },
});
