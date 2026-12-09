import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';

const portArgIdx = process.argv.indexOf('--port');
const cliPort = portArgIdx !== -1 ? Number(process.argv[portArgIdx + 1]) : NaN;
const PORT = Number.isFinite(cliPort) ? cliPort : Number(process.env.PORT || 3000);

const distDir = path.resolve(process.cwd(), 'dist');
const isProduction =
  process.env.NODE_ENV === 'production' ||
  (Boolean(process.argv[1]?.endsWith('server.js')) && fs.existsSync(path.join(distDir, 'index.html')));

const app = express();

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

const server = http.createServer(app);

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found');
      }
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`QuizArena Live server listening on http://localhost:${PORT}`);
  });
}

startServer();
