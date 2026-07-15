import { loadConfig } from '../../src/config';

const original = process.env;

beforeEach(() => {
  process.env = { ...original, ADMIN_TOKEN: 'token' };
});

afterAll(() => {
  process.env = original;
});

describe('loadConfig', () => {
  it('refuses to start without an admin token', () => {
    delete process.env.ADMIN_TOKEN;
    // A flag service that comes up with a guessable admin token is a way for
    // anyone to turn features on in production.
    expect(() => loadConfig()).toThrow(/ADMIN_TOKEN/);
  });

  it('treats an empty admin token as missing', () => {
    process.env.ADMIN_TOKEN = '';
    expect(() => loadConfig()).toThrow(/ADMIN_TOKEN/);
  });

  it('reads values from the environment', () => {
    process.env.PORT = '8080';
    process.env.DATABASE_URL = 'postgres://user:pw@db:5432/flags';

    const config = loadConfig();
    expect(config.port).toBe(8080);
    expect(config.databaseUrl).toBe('postgres://user:pw@db:5432/flags');
    expect(config.adminToken).toBe('token');
  });

  it('has defaults that run locally', () => {
    delete process.env.PORT;
    delete process.env.DATABASE_URL;

    const config = loadConfig();
    expect(config.port).toBe(3000);
    expect(config.logger).toBe(true);
    expect(config.runMigrations).toBe(true);
  });

  it('refuses a port that is not a number', () => {
    process.env.PORT = 'http';
    // NaN passed to listen fails in a way that says nothing about the typo that
    // caused it.
    expect(() => loadConfig()).toThrow(/PORT/);
  });

  it('can turn migrations and logging off', () => {
    process.env.RUN_MIGRATIONS = 'false';
    process.env.LOG_ENABLED = 'false';

    const config = loadConfig();
    expect(config.runMigrations).toBe(false);
    expect(config.logger).toBe(false);
  });
});
