import { defineConfig } from 'vite';
import { compressDashboardAssets } from './compress.ts';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'camp-precompress',
      apply: 'build',
      async writeBundle({ dir }) {
        if (dir) await compressDashboardAssets(dir);
      },
    },
  ],
  build: {
    manifest: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          // Keep synchronous Markdown reusable when a new desktop shell ships.
          groups: [
            {
              name: 'markdown',
              test: /\/shared\/content\/MarkdownContent\.tsx$/,
            },
          ],
        },
      },
    },
  },
  resolve: { dedupe: ['react', 'react-dom'] },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.WEB_PORT || 5173),
    strictPort: true,
    headers: {
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "frame-ancestors 'none'",
    },
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${process.env.PORT || 3001}`,
        ws: true,
      },
    },
  },
});
