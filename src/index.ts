import { loadConfig } from './config';
import { migrate } from './db/migrate';
import { createPool } from './db/pool';
import { buildServer } from './server';

async function main(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl);

  if (config.runMigrations) {
    const ran = await migrate(pool);
    if (ran.length) console.log(`applied migrations: ${ran.join(', ')}`);
  }

  const app = buildServer({ config, pool });
  await app.listen({ port: config.port, host: '0.0.0.0' });
  console.log(`feature flags listening on :${config.port}`);

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`${signal} received, draining`);
    try {
      await app.close();
      await pool.end();
      process.exit(0);
    } catch (error) {
      console.error('shutdown failed', error);
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((error) => {
  console.error('failed to start', error);
  process.exit(1);
});
