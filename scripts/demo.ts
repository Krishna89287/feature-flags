/**
 * Show what the rules and the rollout actually do. Needs Postgres: docker compose up -d
 */
import type { Config } from '../src/config';
import { migrate } from '../src/db/migrate';
import { createPool } from '../src/db/pool';
import { seed } from '../src/db/seed';
import { getFlag } from '../src/db/repository';
import { evaluate } from '../src/flags/evaluate';
import { isInRollout } from '../src/flags/bucket';
import type { EvaluationContext, Flag } from '../src/flags/types';

const config: Config = {
  port: 0,
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://flags:flags@localhost:5432/flags',
  adminToken: 'demo',
  logger: false,
  runMigrations: false,
};

function show(flag: Flag, userId: string, context: EvaluationContext, note = ''): void {
  const r = evaluate(flag, userId, context);
  const detail =
    r.reason === 'rule_match' ? `rule ${r.ruleIndex}` : r.bucket !== undefined ? `bucket ${r.bucket}` : '';
  const who = `${userId} ${JSON.stringify(context)}`.padEnd(46);
  console.log(`  ${who} ${(r.value ? 'ON' : 'OFF').padEnd(4)} ${r.reason.padEnd(18)} ${detail}${note}`);
}

async function main(): Promise<void> {
  const pool = createPool(config.databaseUrl);
  await migrate(pool);
  await seed(pool);

  const checkout = (await getFlag(pool, 'new-checkout')) as Flag;
  const darkMode = (await getFlag(pool, 'dark-mode')) as Flag;

  console.log('\nnew-checkout: enabled, 45% rollout, targets DE and AT, excludes one account\n');
  show(checkout, 'user-1', { country: 'DE' });
  show(checkout, 'user-1', { country: 'AT' });
  show(checkout, 'user-1', { country: 'FR' });
  show(checkout, 'user-2', { country: 'FR' });
  show(checkout, 'user-1', { country: 'DE', accountId: 'acct-legacy-01' }, '  <- opted out');
  show(checkout, 'user-1', {}, '  <- no country known');

  console.log('\ndark-mode is switched off, so nothing else matters\n');
  show(darkMode, 'user-1', { country: 'DE' });

  console.log('\nthe same user always lands in the same place\n');
  const answers = new Set(Array.from({ length: 20 }, () => evaluate(checkout, 'user-7', {}).value));
  console.log(`  20 evaluations of user-7 gave ${answers.size} distinct answer\n`);

  console.log('one user, five flags: the bucket has to differ per flag\n');
  for (const key of ['new-checkout', 'dark-mode', 'beta-search', 'ai-suggestions', 'billing-v2']) {
    const bucket = evaluate({ ...checkout, key, rules: [] }, 'user-7', {}).bucket;
    console.log(`  ${key.padEnd(18)} bucket ${bucket}`);
  }
  console.log('\n  hashing the user alone would put them in the same bucket every time,');
  console.log('  so the same unlucky people would meet every half-built feature at once.\n');

  console.log('ramping a rollout only ever adds people\n');
  const users = Array.from({ length: 1000 }, (_, i) => `user-${i}`);
  let previous: string[] = [];
  for (const percentage of [10, 25, 50, 75]) {
    const included = users.filter((u) => isInRollout('ramp-demo', u, percentage));
    const dropped = previous.filter((u) => !included.includes(u));
    console.log(
      `  ${String(percentage).padStart(3)}%  ${String(included.length).padStart(4)} of 1000 users   dropped from before: ${dropped.length}`,
    );
    previous = included;
  }
  console.log('');

  await pool.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
