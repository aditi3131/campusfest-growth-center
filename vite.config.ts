import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Client bundle only: server code (Express, Gemini, Supabase keys) never enters it.
// Only VITE_-prefixed variables referenced via import.meta.env would be inlined, and the client references none.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        // Split stable vendor code from app code so browsers cache it across deploys.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'react';
          if (/[\\/]node_modules[\\/](recharts|d3-[^\\/]+|victory-vendor|internmap|lodash|react-smooth|recharts-scale|decimal\.js-light|eventemitter3|tiny-invariant|clsx|react-is|prop-types|fast-equals|dom-helpers|react-transition-group)[\\/]/.test(id)) return 'charts';
          return undefined;
        },
      },
    },
  },
});
