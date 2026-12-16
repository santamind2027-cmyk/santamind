import { defineConfig } from 'vite';

// No GitHub Pages o site fica em /santamind/. Localmente, na raiz.
export default defineConfig({
  base: process.env.GITHUB_PAGES ? '/santamind/' : '/',
});
