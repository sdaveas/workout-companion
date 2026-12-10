import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  // GitHub Pages serves a project site from /<repo>/. CI sets BASE; dev and local builds stay at /.
  base: process.env.BASE ?? '/',
  // Dev preview over `tailscale serve` arrives as <host>.<tailnet>.ts.net;
  // Vite's DNS-rebinding host check would 403 it. Prod builds ignore this.
  server: { allowedHosts: ['.ts.net'] },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/apple-touch-icon.png'],
      manifest: {
        name: 'Workout Companion',
        short_name: 'Workout',
        description: 'Offline-first workout companion: import a program, follow it set by set.',
        start_url: '.',
        scope: '.',
        display: 'standalone',
        background_color: '#0a0a0c',
        theme_color: '#0a0a0c',
        // Android lists the installed app in the share sheet: ChatGPT → Share → Workout.
        // iOS has no share targets for web apps; there the clipboard is the way back.
        share_target: {
          action: './',
          method: 'GET',
          params: { title: 'title', text: 'text', url: 'url' },
        },
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Every SVG is precached with a content revision, so art changes reach the
        // phone on the next visit. A runtime CacheFirst image cache would pin the
        // old art to a stable URL for a year, which is how a phone ends up showing
        // drawings that no longer exist.
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,ico,woff2,webmanifest,md}'],
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'mcp/**/*.test.ts', 'worker/**/*.test.ts'],
  },
});
