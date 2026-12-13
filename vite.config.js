import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export default defineConfig({
  publicDir: 'public',
  plugins: [
    react(),
    {
      name: 'pwa-precache-manifest',
      apply: 'build',
      generateBundle: {
        order: 'post',
        handler(_options, bundle) {
          const indexFile = bundle['index.html'];
          if (!indexFile || indexFile.type !== 'asset') {
            throw new Error('Vite did not emit index.html for the PWA shell.');
          }
          const indexHtml = String(indexFile.source);
          const assets = Object.values(bundle)
            .filter((file) => file.fileName.startsWith('assets/') && (file.type === 'chunk' || file.type === 'asset'))
            .map((file) => `/${file.fileName}`);
          const workerTemplate = readFileSync(new URL('./src/pwa/sw.js', import.meta.url), 'utf8');
          const buildId = createHash('sha256')
            .update(indexHtml)
            .update(JSON.stringify(assets))
            .update(workerTemplate)
            .digest('hex')
            .slice(0, 12);

          this.emitFile({
            type: 'asset',
            fileName: 'precache-manifest.json',
            source: JSON.stringify({ buildId, indexHtml, assets }),
          });
          this.emitFile({
            type: 'asset',
            fileName: 'sw.js',
            source: workerTemplate.replace('__PWA_BUILD_ID__', buildId),
          });
        },
      },
    },
  ],
  build: {
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('/node_modules/')) return undefined;
          if (id.includes('/node_modules/@firebase/firestore/')) return 'firestore';
          if (id.includes('/node_modules/@firebase/auth/')) return 'firebase-auth';
          if (id.includes('/node_modules/@firebase/app/')) return 'firebase-app';
          if (id.includes('/node_modules/@firebase/')) return 'firebase-core';
          if (id.includes('/node_modules/firebase/')) return 'firebase-entry';
          if (id.includes('/node_modules/react/') || id.includes('/node_modules/react-dom/') || id.includes('/node_modules/scheduler/')) return 'react';
          if (id.includes('/node_modules/fflate/')) return 'spreadsheet';
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    exclude: ['tests/**/*.integration.test.js'],
  },
});
