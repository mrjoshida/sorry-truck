import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const APP_DIR = fileURLToPath(new URL('.', import.meta.url));
const SHARED_PUBLIC_DIR = resolve(APP_DIR, '../../packages/assets/public');

const buildId =
  process.env.SORRY_BUILD_ID ||
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

function emitVersionJson(): Plugin {
  const payload = `${JSON.stringify({ buildId })}\n`;
  return {
    name: 'emit-version-json',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: payload,
      });
    },
    configureServer(server) {
      server.middlewares.use('/version.json', (_req, res) => {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(payload);
      });
    },
  };
}

export default defineConfig(({ command }) => ({
  base: '/sorry-world/',
  publicDir:
    command === 'serve'
      ? SHARED_PUBLIC_DIR
      : process.env.SKIP_PUBLIC_COPY === '1'
        ? false
        : SHARED_PUBLIC_DIR,
  define: {
    __BUILD_ID__: JSON.stringify(buildId),
  },
  plugins: [emitVersionJson()],
  build: {
    target: 'esnext',
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-three': ['three'],
          'vendor-rapier': ['@dimforge/rapier3d-compat'],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: true,
      },
    },
  },
}));
