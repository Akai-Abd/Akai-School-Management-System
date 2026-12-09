import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return { plugins: [react()], server: { port: Number(env.WEB_PORT || 5173), strictPort: true, proxy: { '/api': env.API_PROXY_TARGET || 'http://localhost:4000' } } };
});
