import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const resolvePath = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// index.html の OGP に入る URL
process.env.VITE_SITE_URL = process.env.APP_DOMAIN ? `https://${process.env.APP_DOMAIN}` : 'http://localhost:5199';

/** /stage と /host をそれぞれの HTML へ割り振る。公開した環境では CloudFront の関数が同じことをする */
const cleanUrls: Plugin = {
  name: 'clean-urls',
  configureServer(server) {
    server.middlewares.use((request, _response, next) => {
      request.url = request.url?.replace(/^\/(stage|host)(?=$|\?)/, '/$1.html');
      next();
    });
  },
};

export default defineConfig({
  root: resolvePath('.'),
  plugins: [react(), cleanUrls],
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    rollupOptions: { input: ['index.html', 'stage.html', 'host.html'].map(resolvePath) },
  },
  server: { port: 5199, strictPort: true, proxy: { '/api': 'http://localhost:5198' } },
});
