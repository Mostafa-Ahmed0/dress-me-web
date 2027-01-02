/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Content security policy, in the production build only (the dev server injects inline scripts). Scripts come
 * from the app itself, and data can only go to the weather service and the account server of this build.
 * GitHub Pages cannot send headers, hence the meta tag.
 */
function contentSecurityPolicy(): Plugin {
  let accounts = '';
  return {
    name: 'content-security-policy',
    apply: 'build',
    configResolved(c) {
      const url = loadEnv(c.mode, c.envDir || c.root, 'VITE_').VITE_SUPABASE_URL;
      accounts = url ? ' ' + new URL(url).origin : '';
    },
    transformIndexHtml: () => [
      {
        tag: 'meta',
        injectTo: 'head-prepend',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content: [
            "default-src 'self'",
            "script-src 'self' 'wasm-unsafe-eval'", // WebAssembly for the cut-outs; no other eval
            "style-src 'self' 'unsafe-inline'", // colour swatches set style attributes
            "img-src 'self' blob: data:",
            `connect-src 'self' https://api.open-meteo.com https://geocoding-api.open-meteo.com${accounts}`,
            "object-src 'none'",
            "base-uri 'none'",
            "form-action 'none'",
          ].join('; '),
        },
      },
    ],
  };
}

/** The ONNX runtime for cut-outs, packed (15 MB to 4 MB: GitHub Pages does not compress it), next to the model. */
function cutoutRuntime(): Plugin {
  const path = 'models/ort-wasm.gz';
  const packed = () => gzipSync(readFileSync(fileURLToPath(new URL('./node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', import.meta.url))), { level: 9 });
  return {
    name: 'cutout-runtime',
    configureServer(server) {
      server.middlewares.use('/dress-me-web/' + path, (_req, res) => void res.end(packed()));
    },
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const name of Object.keys(bundle)) if (name.endsWith('.wasm')) delete bundle[name]; // the unpacked one is never used
      this.emitFile({ type: 'asset', fileName: path, source: packed() });
    },
  };
}

export default defineConfig({
  base: '/dress-me-web/',
  plugins: [
    react(),
    contentSecurityPolicy(),
    cutoutRuntime(),
    VitePWA({
      registerType: 'prompt', // nobody is asked: src/main.tsx lets it take over when nothing is in the way
      injectRegister: false,
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Wardrobe Match',
        short_name: 'Wardrobe',
        description: 'Photograph your clothes and get outfits for the weather, your skin tone and your favourite colours.',
        start_url: '/dress-me-web/',
        scope: '/dress-me-web/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#FFFFFF',
        theme_color: '#FFFFFF',
        // Pictures shared from other apps; the service worker takes them in (public/share-target.js).
        share_target: { action: '/dress-me-web/share', method: 'POST', enctype: 'multipart/form-data', params: { files: [{ name: 'photos', accept: ['image/*'] }] } },
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,webmanifest}'],
        navigateFallback: '/dress-me-web/index.html',
        cleanupOutdatedCaches: true,
        importScripts: ['share-target.js'],
      },
    }),
  ],
  build: { assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined) }, // the security policy allows no data: fonts
  worker: { format: 'es' },
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 60000,
  },
});
