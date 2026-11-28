// Long-running server: REST API + Vite (dev) or static dist (prod) on one port.
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { createApp, findRoot, loadEnvFile } from './app.js';
import { detectProvider } from './copilot/llm.js';

const root = findRoot();
loadEnvFile(path.join(root, '.env'));
loadEnvFile(path.join(root, '.env.local'));

const PORT = Number(process.env.PORT ?? 5173);
const isProd = process.env.NODE_ENV === 'production';

async function start() {
  const { app, rt } = await createApp(root);
  const httpServer = http.createServer(app);
  if (isProd) {
    const dist = path.join(root, 'dist');
    app.use(express.static(dist));
    app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({ root, server: { middlewareMode: true, hmr: { server: httpServer } }, appType: 'spa' });
    app.use(vite.middlewares);
  }
  httpServer.on('error', (e: NodeJS.ErrnoException) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`\n  Port ${PORT} is already in use — another copy of the app is probably running.\n  Stop it, or run on another port: PORT=5174 npm run dev\n`);
      process.exit(1);
    }
    throw e;
  });
  httpServer.listen(PORT, () => {
    const l = detectProvider();
    console.log(`\n  CampusFest Growth Center → http://localhost:${PORT}`);
    console.log(`  Persistence: ${rt.info.label} — ${rt.info.detail}`);
    console.log(`  Copilot: ${l.provider ? `${l.provider} (${l.model}) grounded by the offline analyst, with offline fallback` : 'offline analyst (set GEMINI_API_KEY for Gemini)'}\n`);
  });
}

start().catch((e) => {
  console.error('[startup]', e);
  process.exit(1);
});
