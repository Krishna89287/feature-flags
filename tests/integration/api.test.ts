import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { Config } from '../../src/config';
import { migrate } from '../../src/db/migrate';
import { createPool } from '../../src/db/pool';
import { seed } from '../../src/db/seed';
import { buildServer } from '../../src/server';

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://flags:flags@localhost:5432/flags_test';

const config: Config = {
  port: 0,
  databaseUrl: DATABASE_URL,
  adminToken: 'test-admin-token',
  logger: false,
  runMigrations: false,
};

const auth = { authorization: `Bearer ${config.adminToken}` };

let pool: Pool;
let app: FastifyInstance;

beforeAll(async () => {
  pool = createPool(DATABASE_URL);
  await migrate(pool);
  app = buildServer({ config, pool });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

beforeEach(async () => {
  await pool.query('TRUNCATE flags, flag_audit');
  await seed(pool);
});

const get = (url: string) => app.inject({ method: 'GET', url, headers: auth });

const put = (key: string, body: Record<string, unknown>, headers = auth) =>
  app.inject({ method: 'PUT', url: `/api/flags/${key}`, headers, payload: body });

const evaluate = (key: string, userId: string, context: Record<string, unknown> = {}) =>
  app.inject({ method: 'POST', url: `/api/evaluate/${key}`, payload: { userId, context } });

describe('reading is open, changing is not', () => {
  it('lets anyone evaluate a flag without a token', async () => {
    // Every app calls this on every page load, and knowing a flag is on for you
    // tells you nothing you cannot already see.
    const res = await evaluate('beta-search', 'user-1');

    expect(res.statusCode).toBe(200);
    expect(res.json().value).toBe(true);
  });

  it('lets anyone list flags', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/flags' });
    expect(res.statusCode).toBe(200);
  });

  it('refuses to change a flag without a token', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/flags/beta-search',
      payload: { enabled: false },
    });

    expect(res.statusCode).toBe(401);
  });

  it('refuses to delete without a token', async () => {
    const res = await app.inject({ method: 'DELETE', url: '/api/flags/beta-search' });
    expect(res.statusCode).toBe(401);
  });

  it('refuses to show the audit log without a token', async () => {
    // Who changed what is not something to hand out to whoever asks.
    const res = await app.inject({ method: 'GET', url: '/api/audit' });
    expect(res.statusCode).toBe(401);
  });

  it('refuses a wrong token', async () => {
    const res = await put('beta-search', { enabled: false }, { authorization: 'Bearer nope' });
    expect(res.statusCode).toBe(401);
  });
});

describe('PUT /api/flags/:key', () => {
  it('creates a flag', async () => {
    const res = await put('brand-new', { description: 'A new one', enabled: true, rolloutPercentage: 10 });

    expect(res.statusCode).toBe(200);
    expect(res.json().key).toBe('brand-new');
    expect(res.json().rolloutPercentage).toBe(10);
  });

  it('updates without wiping the fields it was not told about', async () => {
    // A toggle sends enabled. It should not silently blank the description and
    // rules just because it did not mention them.
    await put('new-checkout', { enabled: false, rolloutPercentage: 45 });
    const after = (await get('/api/flags/new-checkout')).json();

    expect(after.enabled).toBe(false);
    expect(after.description).toBe('Rebuilt checkout flow');
    expect(after.rules).toHaveLength(2);
  });

  it('refuses a rollout outside 0 to 100', async () => {
    expect((await put('beta-search', { rolloutPercentage: 101 })).statusCode).toBe(400);
    expect((await put('beta-search', { rolloutPercentage: -1 })).statusCode).toBe(400);
  });

  it('refuses a key that would be awkward in code', async () => {
    // The key ends up as a string literal in someone's source.
    expect((await put('Not Valid', { enabled: true })).statusCode).toBe(400);
    expect((await put('UPPER', { enabled: true })).statusCode).toBe(400);
    expect((await put('a', { enabled: true })).statusCode).toBe(400);
  });

  it('refuses an unknown operator', async () => {
    const res = await put('beta-search', {
      rules: [{ attribute: 'country', operator: 'regex', values: ['^DE'], serve: true }],
    });

    expect(res.statusCode).toBe(400);
  });

  it('refuses a field it does not know', async () => {
    const res = await put('beta-search', { enabled: true, sneaky: 'value' });
    expect(res.statusCode).toBe(400);
  });

  it('records who did it', async () => {
    await app.inject({
      method: 'PUT',
      url: '/api/flags/beta-search',
      headers: { ...auth, 'x-actor': 'krishna' },
      payload: { enabled: false },
    });

    expect((await get('/api/flags/beta-search')).json().updatedBy).toBe('krishna');
  });
});

describe('DELETE /api/flags/:key', () => {
  it('deletes a flag', async () => {
    expect((await app.inject({ method: 'DELETE', url: '/api/flags/dark-mode', headers: auth })).statusCode).toBe(204);
    expect((await get('/api/flags/dark-mode')).statusCode).toBe(404);
  });

  it('is a 404 for a flag that was never there', async () => {
    const res = await app.inject({ method: 'DELETE', url: '/api/flags/ghost', headers: auth });
    expect(res.statusCode).toBe(404);
  });

  it('leaves the audit trail behind', async () => {
    await app.inject({ method: 'DELETE', url: '/api/flags/dark-mode', headers: auth });
    const entries = (await get('/api/audit?flag=dark-mode')).json().entries;

    // "Where did this flag go" is a question someone will ask.
    expect(entries.some((e: { action: string }) => e.action === 'delete')).toBe(true);
  });
});

describe('POST /api/evaluate/:key', () => {
  it('applies a targeting rule', async () => {
    // new-checkout targets DE and AT at 45% rollout.
    const res = await evaluate('new-checkout', 'user-1', { country: 'DE' });

    expect(res.json().value).toBe(true);
    expect(res.json().reason).toBe('rule_match');
  });

  it('lets a rule exclude one account from a rollout', async () => {
    const res = await evaluate('new-checkout', 'user-1', { accountId: 'acct-legacy-01' });

    expect(res.json().value).toBe(false);
    expect(res.json().reason).toBe('rule_match');
  });

  it('is off for everyone when the flag is disabled', async () => {
    const res = await evaluate('dark-mode', 'user-1');

    expect(res.json().value).toBe(false);
    expect(res.json().reason).toBe('flag_disabled');
  });

  it('says why, not just what', async () => {
    const res = await evaluate('new-checkout', 'user-1', { country: 'FR' });
    const body = res.json();

    expect(['rollout_included', 'rollout_excluded']).toContain(body.reason);
    expect(typeof body.bucket).toBe('number');
  });

  it('gives the same answer for the same user every time', async () => {
    const first = (await evaluate('new-checkout', 'stable-user', { country: 'FR' })).json().value;

    for (let i = 0; i < 5; i += 1) {
      expect((await evaluate('new-checkout', 'stable-user', { country: 'FR' })).json().value).toBe(first);
    }
  });

  it('needs a userId', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/evaluate/beta-search', payload: {} });
    expect(res.statusCode).toBe(400);
  });

  it('is a 404 for a flag that does not exist', async () => {
    const res = await evaluate('no-such-flag', 'user-1');
    expect(res.statusCode).toBe(404);
  });
});

describe('POST /api/evaluate', () => {
  it('answers every flag in one call, which is what a page load needs', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/evaluate',
      payload: { userId: 'user-1', context: { email: 'ada@internal.example' } },
    });

    const flags = res.json().flags;
    expect(flags['beta-search']).toBe(true);
    expect(flags['dark-mode']).toBe(false);
    // ai-suggestions is 0% rollout but targets internal email addresses.
    expect(flags['ai-suggestions']).toBe(true);
  });

  it('leaves the internal-only flag off for everyone else', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/evaluate',
      payload: { userId: 'user-1', context: { email: 'someone@customer.example' } },
    });

    expect(res.json().flags['ai-suggestions']).toBe(false);
  });
});

describe('audit', () => {
  it('records what a flag looked like before and after', async () => {
    await put('beta-search', { enabled: false, rolloutPercentage: 100 });
    const entry = (await get('/api/audit?flag=beta-search')).json().entries[0];

    // The first question after an incident is what changed.
    expect(entry.action).toBe('update');
    expect(entry.before.enabled).toBe(true);
    expect(entry.after.enabled).toBe(false);
  });

  it('writes the flag and its audit row together or not at all', async () => {
    const before = (await get('/api/audit')).json().entries.length;
    await put('bad-flag', { rolloutPercentage: 500 });
    const after = (await get('/api/audit')).json().entries.length;

    // A rejected change must not leave an audit row claiming it happened.
    expect(after).toBe(before);
  });

  it('newest first', async () => {
    await put('beta-search', { enabled: false });
    await put('beta-search', { enabled: true });

    const entries = (await get('/api/audit?flag=beta-search')).json().entries;
    expect(entries[0].after.enabled).toBe(true);
  });
});
