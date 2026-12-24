import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import tailwindcss from '@tailwindcss/vite';

/** Moves built stylesheet links ahead of module scripts so WebView parses CSS without waiting behind JS preloads. */
function prioritizeStylesheetInHead(): Plugin {
  return {
    name: 'prioritize-stylesheet-in-head',
    enforce: 'post',
    transformIndexHtml(html) {
      const stylesheetRe = /<link\b[^>]*rel=["']stylesheet["'][^>]*>\s*/gi;
      const stylesheets = html.match(stylesheetRe);
      if (!stylesheets?.length) return html;
      const stripped = html.replace(stylesheetRe, '');
      const insertTarget = /(<(?:script\b[^>]*type=["']module["']|link\b[^>]*rel=["']modulepreload["']))/i;
      if (!insertTarget.test(stripped)) return html;
      return stripped.replace(insertTarget, `${stylesheets.join('')}$1`);
    },
  };
}

// Vite preview otherwise rewrites even missing URLs to the prerendered homepage.
// Read the exact-path redirects produced by our website build.
function previewWebsite(): Plugin {
  return {
    name: 'preview-website',
    configurePreviewServer({ config, middlewares }) {
      const dir = resolve(config.root, config.build.outDir);
      const rules = resolve(dir, '_redirects');
      if (!existsSync(rules)) return;
      const redirects = new Map<string, string>();
      for (const line of readFileSync(rules, 'utf8').trim().split('\n')) {
        const [from, to, status] = line.split(' ');
        if (status === '301') redirects.set(from, to);
      }
      redirects.set('/index.html', '/');
      for (const target of new Set(redirects.values())) {
        if (target !== '/') redirects.set(target + '.html', target);
      }
      const files = new Set([...redirects.keys()].filter(path => path.endsWith('.html')));
      const missing = readFileSync(resolve(dir, '404.html'));
      middlewares.use((req, res, next) => {
        const [path, query] = (req.url ?? '/').split(/\?(.*)/);
        const target = redirects.get(path);
        if (!target) return next();
        res.writeHead(301, { Location: target + (query ? '?' + query : '') });
        res.end();
      });
      // After Vite has resolved clean URLs to HTML, leave valid pages to Vite.
      return () => {
        middlewares.use((req, res, next) => {
          if (files.has((req.url ?? '').split('?')[0])) return next();
          res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(missing);
        });
      };
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ command, mode, isPreview }) => {
  const isBuild = command === 'build';
  return {
    appType: isPreview ? 'mpa' : 'spa',
    plugins: [isPreview && previewWebsite(), react(), tailwindcss(), prioritizeStylesheetInHead()],
    optimizeDeps: {
      entries: ['index.html'],
    },
    worker: {
      format: 'es',
    },
    server: {
      watch: {
        ignored: ['**/scratch/**', '**/test-results/**', '**/playwright-report/**'],
      },
    },
    base: mode === 'desktop' || mode === 'android' ? './' : '/',
    define: isBuild
      ? {
          'import.meta.env.DEV': 'false',
          'import.meta.env.PROD': 'true',
        }
      : undefined,
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/pdfjs-dist')) {
              return 'vendor-pdfjs';
            }
            if (id.includes('node_modules/pdf-lib')) {
              return 'vendor-pdflib';
            }
            if (
              id.includes('node_modules/react/') ||
              id.includes('node_modules/react-dom/') ||
              id.includes('node_modules/react-router/') ||
              id.includes('node_modules/react-router-dom/')
            ) {
              return 'vendor-react';
            }
            if (id.includes('node_modules/lucide-react')) {
              return 'vendor-lucide';
            }
          },
        },
      },
    },
  };
});

