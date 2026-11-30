import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://localhost:8787' } },
  test: { include: ['shared/**/*.test.ts', 'src/**/*.test.ts', 'server/**/*.test.ts', 'orchestrator/**/*.test.ts'] },
} as any);
