import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiBase = process.env.VITE_API_BASE ?? env.VITE_API_BASE ?? (mode === 'production' ? 'https://akai-school-management-system.onrender.com' : '');
  return {
    plugins: [react()],
    define: {
      'import.meta.env.VITE_API_BASE': JSON.stringify(apiBase),
    },
    server: {
      port: Number(env.ADMIN_WEB_PORT || 5174),
      strictPort: true,
      proxy: { '/api': env.API_PROXY_TARGET || 'http://localhost:4000' },
    },
  };
});
