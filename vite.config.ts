/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt', // ask before updating so an open form is never lost
      injectRegister: false,
      includeAssets: ['icons/apple-touch-icon.png', 'icons/favicon-32.png', 'brand/wordmark.png'],
      manifest: {
        id: './',
        name: 'Bowl Sowl – Recipe Costing',
        short_name: 'Bowl Sowl',
        description: 'Ingredient prices, recipe costs and margins for Bowl Sowl. Healthy Bites ♥ Happy Souls.',
        start_url: './#/dashboard',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#f9f2ea',
        theme_color: '#f9f2ea',
        categories: ['business', 'food', 'productivity'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          { name: 'New recipe', url: './#/recipes/new', icons: [{ src: 'icons/icon-192.png', sizes: '192x192' }] },
          { name: 'Ingredients', url: './#/ingredients', icons: [{ src: 'icons/icon-192.png', sizes: '192x192' }] },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  test: {
    globals: true,
    environment: 'node',
  },
});
