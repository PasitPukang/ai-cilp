import type { FastifyInstance } from 'fastify';
import type { AppContext } from './context';

export function renderRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/render-queue', async () => ctx.queue.status());
}
