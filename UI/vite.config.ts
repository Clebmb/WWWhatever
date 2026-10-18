import { defineConfig } from 'vite';

/**
 * Serves the runnable `example/` smoke demo. The framework itself needs no
 * build step; this exists only so `npm run example` can open it in a browser.
 */
export default defineConfig({
  root: 'example',
  server: { port: 5199, strictPort: true },
  build: { outDir: '../dist-example', emptyOutDir: true },
});
