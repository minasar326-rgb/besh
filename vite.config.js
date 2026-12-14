import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

function listAssetPaths(directory, prefix = '/assets') {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(directory, entry.name);
      const assetPath = `${prefix}/${entry.name}`;
      return entry.isDirectory() ? listAssetPaths(path, assetPath) : [assetPath];
    })
    .sort();
}

let outputDirectory;
const base = process.env.GITHUB_PAGES === 'true' ? '/besh/' : '/';

export default defineConfig({
  base,
  publicDir: 'public',
  plugins: [
    react(),
    {
      name: 'pwa-precache-manifest',
      apply: 'build',
      configResolved(config) {
        outputDirectory = resolve(config.root, config.build.outDir);
      },
      closeBundle() {
        const indexHtml = readFileSync(join(outputDirectory, 'index.html'), 'utf8');
        const assets = listAssetPaths(join(outputDirectory, 'assets'), `${base}assets`);
        const workerTemplate = readFileSync(new URL('./src/pwa/sw.js', import.meta.url), 'utf8');
        const buildId = createHash('sha256')
          .update(indexHtml)
          .update(JSON.stringify(assets))
          .update(workerTemplate)
          .digest('hex')
          .slice(0, 12);

        writeFileSync(
          join(outputDirectory, 'precache-manifest.json'),
          JSON.stringify({ buildId, indexHtml, assets }),
        );
        writeFileSync(
          join(outputDirectory, 'sw.js'),
          workerTemplate.replace('__PWA_BUILD_ID__', buildId),
        );
        if (base !== '/') {
          writeFileSync(join(outputDirectory, '404.html'), indexHtml);
        }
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
