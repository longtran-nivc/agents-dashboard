import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // PORT is the API server's port (default 8787); MC_WEB_PORT moves this dev server off Vite's default.
  server: { port: Number(process.env.MC_WEB_PORT) || undefined, strictPort: !!process.env.MC_WEB_PORT, proxy: { '/api': `http://localhost:${process.env.PORT || 8787}` } },
  test: { include: ['shared/**/*.test.ts', 'src/**/*.test.ts', 'server/**/*.test.ts', 'orchestrator/**/*.test.ts'] },
} as any);
