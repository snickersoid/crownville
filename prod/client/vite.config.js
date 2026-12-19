import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { nodePolyfills } from 'vite-plugin-node-polyfills';

export default defineConfig({
  plugins: [
    react(),
    nodePolyfills({ include: ['buffer'] }),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
  build: {
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        // Раздаём вендоров в отдельные кэшируемые чанки, чтобы огромный TON/UI
        // SDK не блокировал первый рендер и переиспользовался между релизами
        // (задача Олега 2026-08-26: «чтобы игра летала»).
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          // model-viewer (и его three/lit) подключаются только динамически при
          // открытии Посоха. Если затащить их в общий vendor, rollup рвёт их
          // круговые зависимости между чанками и стартовый vendor падает с
          // «Cannot access 'ip' before initialization» — 18.09 прод показывал
          // тёмно-зелёный экран у всех. Отдаём их rollup'у: он сам положит их
          // в ленивый чанк целиком.
          if (id.includes('@google/model-viewer') || id.includes('node_modules/three/') ||
              id.includes('node_modules/lit') || id.includes('node_modules/@lit')) {
            return undefined;
          }
          if (id.includes('@tonconnect') || id.includes('@ton') ||
              id.includes('tonapi') || id.includes('@telegram-apps')) {
            return 'vendor-ton';
          }
          if (id.includes('react') || id.includes('scheduler') ||
              id.includes('/react-dom/')) {
            return 'vendor-react';
          }
          return 'vendor';
        },
      },
    },
  },
});
