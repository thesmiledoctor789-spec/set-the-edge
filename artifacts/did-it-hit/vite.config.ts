import path from 'path';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

import runtimeErrorOverlay from '@replit/vite-plugin-runtime-error-modal';

const rawPort = process.env.PORT;

if (!rawPort) {
  throw new Error(
    'PORT environment variable is required but was not provided.',
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const basePath = process.env.BASE_PATH;
const brandSource = readFileSync(path.resolve(import.meta.dirname, '../did-it-hit-api/src/lib/brand.ts'), 'utf8');
const brandName = brandSource.match(/name:\s*"([^"]+)"/)?.[1];
const brandTagline = brandSource.match(/tagline:\s*"([^"]+)"/)?.[1];
const siteUrl = brandSource.match(/site_url:\s*"([^"]+)"/)?.[1];
if (!brandName || !brandTagline || !siteUrl) throw new Error('The shared brand config is missing its name, tagline, or site URL.');
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]!));
const manifest = JSON.stringify({
  name: `Set The Edge - ${brandName}`,
  short_name: brandName,
  icons: [
    { src: `${process.env.BASE_PATH ?? '/'}icon-192.png`, sizes: '192x192', type: 'image/png' },
    { src: `${process.env.BASE_PATH ?? '/'}icon-512.png`, sizes: '512x512', type: 'image/png' },
  ],
  theme_color: '#163F33',
  background_color: '#F7F2E6',
  display: 'standalone',
}, null, 2);

if (!basePath) {
  throw new Error(
    'BASE_PATH environment variable is required but was not provided.',
  );
}

export default defineConfig({
  base: basePath,
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'shared-brand-html',
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          if (request.url?.split('?')[0] !== `${basePath}site.webmanifest`) return next();
          response.statusCode = 200;
          response.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          response.end(manifest);
        });
      },
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'site.webmanifest', source: manifest });
      },
      transformIndexHtml(html) {
        const description = `${brandTagline} Follow creator records, verified prices, results, and public pick history.`;
        return html
          .replaceAll('__BRAND_NAME__', escapeHtml(brandName))
          .replaceAll('__SITE_URL__', escapeHtml(siteUrl.replace(/\/$/, '')))
          .replaceAll('__META_DESCRIPTION__', escapeHtml(description));
      },
    },
    runtimeErrorOverlay(),
    ...(process.env.NODE_ENV !== 'production' &&
    process.env.REPL_ID !== undefined
      ? [
          await import('@replit/vite-plugin-cartographer').then((m) =>
            m.cartographer({
              root: path.resolve(import.meta.dirname, '..'),
            }),
          ),
          await import('@replit/vite-plugin-dev-banner').then((m) =>
            m.devBanner(),
          ),
        ]
      : []),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@assets': path.resolve(
        import.meta.dirname,
        '..',
        '..',
        'attached_assets',
      ),
    },
    dedupe: ['react', 'react-dom'],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist/public'),
    emptyOutDir: true,
  },
  server: {
    port,
    strictPort: true,
    host: '0.0.0.0',
    allowedHosts: true,
    fs: {
      strict: true,
    },
  },
  preview: {
    port,
    host: '0.0.0.0',
    allowedHosts: true,
  },
});
