import type { Pool } from 'pg';
import { upsertFlag } from './repository';

/** A believable set: one mid-rollout, one off, one fully out, one targeted. */
export const SEED_FLAGS = [
  {
    key: 'new-checkout',
    description: 'Rebuilt checkout flow',
    enabled: true,
    rolloutPercentage: 45,
    // Order is the logic here, and it is easy to get backwards. The first matching
    // rule wins, so the exclusion has to come before the country rule. With them
    // the other way round, a DE customer who asked to be left out matches
    // "country in DE -> on" first and gets the feature anyway, and the opt-out
    // sits there in the list looking like it works.
    rules: [
      // One customer who asked to be left out. This is why a rule serves a value
      // rather than just matching: exclusion is as common as inclusion.
      { attribute: 'accountId', operator: 'equals' as const, values: ['acct-legacy-01'], serve: false },
      { attribute: 'country', operator: 'in' as const, values: ['DE', 'AT'], serve: true },
    ],
  },
  {
    key: 'dark-mode',
    description: 'Dark theme across the app',
    enabled: false,
    rolloutPercentage: 0,
    rules: [],
  },
  {
    key: 'beta-search',
    description: 'New search backend',
    enabled: true,
    rolloutPercentage: 100,
    rules: [],
  },
  {
    key: 'ai-suggestions',
    description: 'Suggested replies, internal only for now',
    enabled: true,
    rolloutPercentage: 0,
    rules: [{ attribute: 'email', operator: 'contains' as const, values: ['@internal.example'], serve: true }],
  },
];

export async function seed(pool: Pool): Promise<number> {
  for (const flag of SEED_FLAGS) {
    await upsertFlag(pool, flag.key, flag, 'seed');
  }
  return SEED_FLAGS.length;
}
