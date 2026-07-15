export interface Config {
  port: number;
  databaseUrl: string;
  /** Needed to change a flag, not to read one. */
  adminToken: string;
  logger: boolean;
  runMigrations: boolean;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`missing required env var: ${name}`);
  return value;
}

function numberFrom(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`env var ${name} must be a non-negative number, got: ${raw}`);
  }
  return value;
}

export function loadConfig(): Config {
  return {
    port: numberFrom('PORT', 3000),
    databaseUrl: process.env.DATABASE_URL ?? 'postgres://flags:flags@localhost:5432/flags',
    // Required rather than defaulted. A flag service that comes up with a guessable
    // admin token is a way for anyone to turn features on in production.
    adminToken: required('ADMIN_TOKEN'),
    logger: process.env.LOG_ENABLED !== 'false',
    runMigrations: process.env.RUN_MIGRATIONS !== 'false',
  };
}
