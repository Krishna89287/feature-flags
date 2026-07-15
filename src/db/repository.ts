import type { Pool, PoolClient } from 'pg';
import type { Flag, Rule } from '../flags/types';

interface FlagRow {
  key: string;
  description: string;
  enabled: boolean;
  rollout_percentage: number;
  rules: Rule[];
  updated_at: Date;
  updated_by: string;
}

function toFlag(row: FlagRow): Flag {
  return {
    key: row.key,
    description: row.description,
    enabled: row.enabled,
    rolloutPercentage: row.rollout_percentage,
    rules: row.rules,
    updatedAt: row.updated_at.toISOString(),
    updatedBy: row.updated_by,
  };
}

export async function listFlags(db: Pool | PoolClient): Promise<Flag[]> {
  const { rows } = await db.query<FlagRow>(
    `SELECT key, description, enabled, rollout_percentage, rules, updated_at, updated_by
       FROM flags ORDER BY key`,
  );
  return rows.map(toFlag);
}

export async function getFlag(db: Pool | PoolClient, key: string): Promise<Flag | null> {
  const { rows } = await db.query<FlagRow>(
    `SELECT key, description, enabled, rollout_percentage, rules, updated_at, updated_by
       FROM flags WHERE key = $1`,
    [key],
  );
  return rows[0] ? toFlag(rows[0]) : null;
}

export interface FlagInput {
  description?: string;
  enabled?: boolean;
  rolloutPercentage?: number;
  rules?: Rule[];
}

/**
 * Write a flag and its audit row together.
 *
 * One transaction, because a change with no audit trail is worse than no change:
 * the first question after an incident is what changed, and an audit log with
 * holes in it cannot answer that. If either write fails, neither happened.
 */
export async function upsertFlag(
  pool: Pool,
  key: string,
  input: FlagInput,
  actor: string,
): Promise<Flag> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const before = await getFlag(client, key);

    const { rows } = await client.query<FlagRow>(
      `INSERT INTO flags (key, description, enabled, rollout_percentage, rules, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, now())
       ON CONFLICT (key) DO UPDATE SET
         description        = COALESCE(EXCLUDED.description, flags.description),
         enabled            = EXCLUDED.enabled,
         rollout_percentage = EXCLUDED.rollout_percentage,
         rules              = EXCLUDED.rules,
         updated_by         = EXCLUDED.updated_by,
         updated_at         = now()
       RETURNING key, description, enabled, rollout_percentage, rules, updated_at, updated_by`,
      [
        key,
        input.description ?? before?.description ?? '',
        input.enabled ?? before?.enabled ?? false,
        input.rolloutPercentage ?? before?.rolloutPercentage ?? 0,
        JSON.stringify(input.rules ?? before?.rules ?? []),
        actor,
      ],
    );

    const after = toFlag(rows[0]);

    await client.query(
      `INSERT INTO flag_audit (flag_key, action, before, after, actor)
       VALUES ($1, $2, $3::jsonb, $4::jsonb, $5)`,
      [
        key,
        before ? 'update' : 'create',
        before ? JSON.stringify(before) : null,
        JSON.stringify(after),
        actor,
      ],
    );

    await client.query('COMMIT');
    return after;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function deleteFlag(pool: Pool, key: string, actor: string): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const before = await getFlag(client, key);
    if (!before) {
      await client.query('COMMIT');
      return false;
    }

    await client.query(`DELETE FROM flags WHERE key = $1`, [key]);
    // The audit row outlives the flag on purpose. "Where did this flag go" is a
    // question someone will ask, and no foreign key means the answer survives.
    await client.query(
      `INSERT INTO flag_audit (flag_key, action, before, after, actor)
       VALUES ($1, 'delete', $2::jsonb, NULL, $3)`,
      [key, JSON.stringify(before), actor],
    );

    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export interface AuditEntry {
  id: string;
  flagKey: string;
  action: string;
  before: Flag | null;
  after: Flag | null;
  actor: string;
  createdAt: string;
}

export async function listAudit(pool: Pool, limit = 50, flagKey?: string): Promise<AuditEntry[]> {
  const { rows } = await pool.query(
    `SELECT id, flag_key, action, before, after, actor, created_at
       FROM flag_audit
      WHERE ($2::text IS NULL OR flag_key = $2)
      ORDER BY created_at DESC, id DESC
      LIMIT $1`,
    [limit, flagKey ?? null],
  );

  return rows.map((row) => ({
    id: String(row.id),
    flagKey: row.flag_key,
    action: row.action,
    before: row.before,
    after: row.after,
    actor: row.actor,
    createdAt: row.created_at.toISOString(),
  }));
}
