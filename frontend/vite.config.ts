import react from '@vitejs/plugin-react';
import { build } from 'esbuild';
import type { Plugin } from 'vite';

// Big libraries get their own files. They change far less often than app code, so after a deploy
// returning visitors re-download only the small app chunk, and the browser fetches them in parallel.
const VENDOR_CHUNKS: Record<string, RegExp> = {
  react: /node_modules\/(react|react-dom|scheduler|react-router|react-router-dom|@remix-run)\//,
  motion: /node_modules\/(framer-motion|motion-dom|motion-utils)\//,
  gsap: /node_modules\/gsap\//,
};

/** /vault-sw.js: the service worker that decrypts encrypted drops, as one classic script at the site's root. */
function vaultWorker(): Plugin {
  const bundle = async (minify: boolean) => (await build({ entryPoints: ['src/lib/vault/sw.ts'], bundle: true, write: false, format: 'iife', target: 'es2020', minify })).outputFiles[0].text;
  return {
    name: 'vault-worker',
    configureServer(server) {
      server.middlewares.use('/vault-sw.js', (_req, res) => {
        bundle(false).then((js) => { res.setHeader('Content-Type', 'text/javascript'); res.setHeader('Cache-Control', 'no-cache'); res.end(js); }, (e) => { res.statusCode = 500; res.end(String(e)); });
      });
    },
    async generateBundle() { this.emitFile({ type: 'asset', fileName: 'vault-sw.js', source: await bundle(true) }); },
  };
}

// https://vitejs.dev/config/
const config = {
  plugins: [react(), vaultWorker()],
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          for (const [name, re] of Object.entries(VENDOR_CHUNKS)) if (re.test(id)) return name;
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': 'https://localhost:4000/',
    },
  },
};

/** A build is always for visitors, whatever NODE_ENV the machine has set: with "development", Vite bundles React's slow debug build. */
export default ({ command }: { command: string }) => {
  if (command === 'build') process.env.NODE_ENV = 'production';
  return config;
};
