import react from '@vitejs/plugin-react-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  // The repository's verify script sets PORT. 3000 keeps the previous default port.
  server: { port: Number(process.env.PORT) || 3000 },
  build: { outDir: 'build' },
  test: {
    environment: 'jsdom',
    setupFiles: './src/setupTests.js',
  },
});
