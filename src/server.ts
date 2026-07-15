import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { Config } from './config';
import {
  deleteFlag,
  getFlag,
  listAudit,
  listFlags,
  upsertFlag,
  type FlagInput,
} from './db/repository';
import { evaluate, evaluateAll } from './flags/evaluate';
import type { EvaluationContext } from './flags/types';

const OPERATORS = ['in', 'not_in', 'equals', 'contains'];

const ruleSchema = {
  type: 'object',
  required: ['attribute', 'operator', 'values', 'serve'],
  additionalProperties: false,
  properties: {
    attribute: { type: 'string', minLength: 1 },
    operator: { type: 'string', enum: OPERATORS },
    values: { type: 'array', items: { type: 'string' } },
    serve: { type: 'boolean' },
  },
};

const flagBodySchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      description: { type: 'string', maxLength: 500 },
      enabled: { type: 'boolean' },
      rolloutPercentage: { type: 'integer', minimum: 0, maximum: 100 },
      rules: { type: 'array', maxItems: 50, items: ruleSchema },
    },
  },
};

const evaluateBodySchema = {
  body: {
    type: 'object',
    required: ['userId'],
    additionalProperties: false,
    properties: {
      userId: { type: 'string', minLength: 1 },
      context: { type: 'object' },
    },
  },
};

export interface BuildOptions {
  config: Config;
  pool: Pool;
}

export function buildServer({ config, pool }: BuildOptions): FastifyInstance {
  const app = Fastify({
    logger: config.logger,
    ignoreTrailingSlash: true,
    /**
     * Fastify's default is to strip unknown fields rather than reject them, which
     * is the friendly choice for a public API and the wrong one here. This is an
     * admin endpoint: PUT {"enable": true} would have "enable" quietly removed,
     * "enabled" would then be absent, the flag would keep its old value, and the
     * response would be a cheerful 200 showing the feature still off. Whoever sent
     * it would go and look for the bug somewhere else.
     */
    ajv: { customOptions: { removeAdditional: false } },
  });

  /**
   * Reading a flag is open; changing one is not.
   *
   * The evaluation endpoint is called by every app on every page load and has
   * nothing worth protecting: knowing a flag is on for you tells you what you can
   * already see. The admin side turns features on and off for real users, so it
   * needs the token.
   */
  app.addHook('onRequest', async (request, reply) => {
    const path = request.url.split('?')[0];
    const isAdminWrite =
      path.startsWith('/api/flags') && request.method !== 'GET' && request.method !== 'HEAD';
    const isAudit = path.startsWith('/api/audit');

    if (!isAdminWrite && !isAudit) return;

    if (request.headers.authorization !== `Bearer ${config.adminToken}`) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
  });

  app.get('/health', async () => ({ status: 'ok' }));

  app.get('/api/flags', async () => ({ flags: await listFlags(pool) }));

  app.get<{ Params: { key: string } }>('/api/flags/:key', async (request, reply) => {
    const flag = await getFlag(pool, request.params.key);
    if (!flag) return reply.code(404).send({ error: 'not_found' });
    return flag;
  });

  app.put<{ Params: { key: string }; Body: FlagInput }>(
    '/api/flags/:key',
    { schema: flagBodySchema },
    async (request, reply) => {
      const key = request.params.key;

      // A flag key ends up in code as a string literal, so it is worth keeping to
      // something that reads well and cannot be confused with a path.
      if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(key)) {
        return reply
          .code(400)
          .send({ error: 'invalid_key', message: 'use lowercase letters, numbers and dashes' });
      }

      const actor = (request.headers['x-actor'] as string) || 'api';
      return upsertFlag(pool, key, request.body ?? {}, actor);
    },
  );

  app.delete<{ Params: { key: string } }>('/api/flags/:key', async (request, reply) => {
    const actor = (request.headers['x-actor'] as string) || 'api';
    const removed = await deleteFlag(pool, request.params.key, actor);
    if (!removed) return reply.code(404).send({ error: 'not_found' });
    return reply.code(204).send();
  });

  /**
   * One flag, with the reasoning attached.
   *
   * The reason is the point. "Is this on for me" is answerable by looking, but
   * "why" is what someone actually asks, usually while a customer is on the phone
   * saying they cannot see a feature everyone else has.
   */
  app.post<{ Params: { key: string }; Body: { userId: string; context?: EvaluationContext } }>(
    '/api/evaluate/:key',
    { schema: evaluateBodySchema },
    async (request, reply) => {
      const flag = await getFlag(pool, request.params.key);
      if (!flag) return reply.code(404).send({ error: 'not_found' });

      return { key: flag.key, ...evaluate(flag, request.body.userId, request.body.context ?? {}) };
    },
  );

  /** Every flag at once, which is what a page load actually needs. */
  app.post<{ Body: { userId: string; context?: EvaluationContext } }>(
    '/api/evaluate',
    { schema: evaluateBodySchema },
    async (request) => {
      const flags = await listFlags(pool);
      return { flags: evaluateAll(flags, request.body.userId, request.body.context ?? {}) };
    },
  );

  app.get<{ Querystring: { limit?: number; flag?: string } }>('/api/audit', async (request) => ({
    entries: await listAudit(pool, Math.min(Number(request.query.limit) || 50, 200), request.query.flag),
  }));

  // The admin UI, when it has been built. Skipped in development, where Vite
  // serves it instead, and in tests, where there is nothing to serve.
  const uiDir = join(__dirname, '..', 'public');
  if (existsSync(uiDir)) {
    app.register(fastifyStatic, { root: uiDir });
    app.setNotFoundHandler((request, reply) => {
      // Anything that is not the API is the single page app's own routing.
      if (request.url.startsWith('/api')) return reply.code(404).send({ error: 'not_found' });
      return reply.sendFile('index.html');
    });
  }

  return app;
}
