/// <reference types="vitest/config" />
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
            "script-src 'self'",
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

export default defineConfig({
  base: '/dress-me-web/',
  plugins: [
    react(),
    contentSecurityPolicy(),
    VitePWA({
      registerType: 'autoUpdate',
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
        background_color: '#FAF9F7',
        theme_color: '#FAF9F7',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        navigateFallback: '/dress-me-web/index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  worker: { format: 'es' },
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 60000,
  },
});
