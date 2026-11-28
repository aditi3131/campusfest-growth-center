// Vercel serverless entry. Bundled by scripts/build-vercel.mjs into
// .vercel/output/functions/api.func/index.mjs (Build Output API v3), with the pristine
// Attendee Dataset copied next to it so it never depends on the repository layout at runtime.
// Environment variables come from the Vercel dashboard (no .env file is read here).
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from './app.js';

let ready: ReturnType<typeof createApp> | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  ready ??= createApp().catch((e) => {
    ready = null; // let the next request retry a failed cold start
    throw e;
  });
  try {
    const { app } = await ready;
    (app as unknown as (req: IncomingMessage, res: ServerResponse) => void)(req, res);
  } catch (e) {
    res.statusCode = 500;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: `Startup failed: ${(e as Error).message}` }));
  }
}
