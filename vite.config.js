import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const BUILD_TIMESTAMP = new Date().toISOString();
const BUILD_VERSION = String(Date.now());

function mtccoreVersionPlugin() {
  const versionPayload = JSON.stringify(
    {
      version: BUILD_VERSION,
      builtAt: BUILD_TIMESTAMP,
    },
    null,
    2
  );

  return {
    name: 'mtccore-version-manifest',
    configureServer(server) {
      server.middlewares.use('/version.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.end(versionPayload);
      });
    },
    writeBundle(options) {
      const outDir = options.dir ? path.resolve(options.dir) : path.resolve('dist');
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, 'version.json'), versionPayload, 'utf8');
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  define: {
    __APP_BUILD_VERSION__: JSON.stringify(BUILD_VERSION),
    __APP_BUILD_TIMESTAMP__: JSON.stringify(BUILD_TIMESTAMP),
  },
  plugins: [react(), tailwindcss(), mtccoreVersionPlugin()],
});
