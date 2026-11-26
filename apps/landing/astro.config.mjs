import { defineConfig } from 'astro/config';

// Лендинг Lefiria: статичные страницы /, /ky/, /kk/.
export default defineConfig({
  trailingSlash: 'ignore',
  devToolbar: { enabled: false },
  server: { host: '127.0.0.1', port: 4321 },
});
