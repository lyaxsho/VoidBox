import react from '@vitejs/plugin-react';

// Big libraries get their own files. They change far less often than app code, so after a deploy
// returning visitors re-download only the small app chunk, and the browser fetches them in parallel.
const VENDOR_CHUNKS: Record<string, RegExp> = {
  react: /node_modules\/(react|react-dom|scheduler|react-router|react-router-dom|@remix-run)\//,
  motion: /node_modules\/(framer-motion|motion-dom|motion-utils)\//,
  gsap: /node_modules\/gsap\//,
};

// https://vitejs.dev/config/
export default {
  plugins: [react()],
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
