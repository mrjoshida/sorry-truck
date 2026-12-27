import { serve } from '@hono/node-server';
import { createApp } from './app.js';

const port = Number(process.env.PORT ?? 8080);
const app = createApp();

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`I'M SORRRY! Truck server listening on http://127.0.0.1:${info.port}`);
});
