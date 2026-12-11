import react from '@vitejs/plugin-react-swc';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => {
  // Read PORT from the shell or from this app's .env files. A shell value takes precedence.
  // The repository's verify script sets PORT. 3000 keeps the previous default port.
  const env = loadEnv(mode, process.cwd(), '');

  return {
    plugins: [react()],
    server: { port: Number(env.PORT) || 3000 },
    build: { outDir: 'build' },
    test: {
      environment: 'jsdom',
      setupFiles: './src/setupTests.js',
    },
  };
});
