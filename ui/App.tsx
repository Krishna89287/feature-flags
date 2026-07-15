import { useCallback, useEffect, useState } from 'react';
import {
  evaluateFlag,
  hasToken,
  listAudit,
  listFlags,
  removeFlag,
  saveFlag,
  setToken,
  type AuditEntry,
  type Flag,
} from './api';

function timeAgo(iso: string): string {
  const seconds = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

function describeRule(rule: Flag['rules'][number]): string {
  const op = { in: 'in', not_in: 'not in', equals: 'is', contains: 'contains' }[rule.operator];
  return `${rule.attribute} ${op} ${rule.values.join(', ')} -> ${rule.serve ? 'on' : 'off'}`;
}

function TokenGate({ onSet }: { onSet: () => void }): JSX.Element {
  const [value, setValue] = useState('');

  return (
    <form
      className="gate"
      onSubmit={(e) => {
        e.preventDefault();
        setToken(value);
        onSet();
      }}
    >
      <h2>Admin token</h2>
      <p className="muted">
        Needed to change a flag. Reading is open. Kept in memory only, so a refresh asks again.
      </p>
      <input
        type="password"
        value={value}
        placeholder="ADMIN_TOKEN"
        onChange={(e) => setValue(e.target.value)}
        aria-label="Admin token"
      />
      <button type="submit" disabled={!value}>
        Continue
      </button>
    </form>
  );
}

function FlagCard({
  flag,
  onChange,
  onError,
}: {
  flag: Flag;
  onChange: () => void;
  onError: (message: string) => void;
}): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [rollout, setRollout] = useState(flag.rolloutPercentage);

  // The server is the truth. If someone else moved this flag while the page was
  // open, a refresh should show their value rather than the stale one in state.
  useEffect(() => setRollout(flag.rolloutPercentage), [flag.rolloutPercentage]);

  const update = async (body: Partial<Flag>) => {
    setBusy(true);
    try {
      await saveFlag(flag.key, {
        enabled: flag.enabled,
        rolloutPercentage: flag.rolloutPercentage,
        rules: flag.rules,
        description: flag.description,
        ...body,
      });
      onChange();
    } catch (error) {
      onError((error as Error).message);
      setRollout(flag.rolloutPercentage);
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className={`flag ${flag.enabled ? '' : 'off'}`}>
      <header>
        <div>
          <h3>{flag.key}</h3>
          {flag.description && <p className="muted">{flag.description}</p>}
        </div>
        <button
          className={`toggle ${flag.enabled ? 'on' : ''}`}
          disabled={busy}
          onClick={() => update({ enabled: !flag.enabled })}
          aria-label={`Turn ${flag.key} ${flag.enabled ? 'off' : 'on'}`}
          aria-pressed={flag.enabled}
        >
          <span />
        </button>
      </header>

      <div className="rollout">
        <label htmlFor={`rollout-${flag.key}`}>
          Rollout <strong>{rollout}%</strong>
        </label>
        <input
          id={`rollout-${flag.key}`}
          type="range"
          min={0}
          max={100}
          value={rollout}
          disabled={!flag.enabled || busy}
          onChange={(e) => setRollout(Number(e.target.value))}
          // Commit on release, not on every pixel. Dragging from 0 to 50 would
          // otherwise be fifty writes and fifty audit rows.
          onMouseUp={() => rollout !== flag.rolloutPercentage && update({ rolloutPercentage: rollout })}
          onTouchEnd={() => rollout !== flag.rolloutPercentage && update({ rolloutPercentage: rollout })}
          onKeyUp={() => rollout !== flag.rolloutPercentage && update({ rolloutPercentage: rollout })}
        />
      </div>

      {flag.rules.length > 0 && (
        <ul className="rules">
          {flag.rules.map((rule, i) => (
            <li key={i}>
              <code>{describeRule(rule)}</code>
            </li>
          ))}
        </ul>
      )}

      <footer className="muted">
        {timeAgo(flag.updatedAt)} by {flag.updatedBy}
        <button
          className="link danger"
          disabled={busy}
          onClick={() => {
            if (!confirm(`Delete ${flag.key}? Any code still reading it will get false.`)) return;
            removeFlag(flag.key).then(onChange).catch((e) => onError((e as Error).message));
          }}
        >
          delete
        </button>
      </footer>
    </article>
  );
}

function Tester({ flags }: { flags: Flag[] }): JSX.Element {
  const [key, setKey] = useState('');
  const [userId, setUserId] = useState('');
  const [attrs, setAttrs] = useState('');
  const [result, setResult] = useState<string | null>(null);

  useEffect(() => {
    if (!key && flags.length) setKey(flags[0].key);
  }, [flags, key]);

  const run = async () => {
    let context: Record<string, string> = {};
    if (attrs.trim()) {
      try {
        context = JSON.parse(attrs);
      } catch {
        setResult('That context is not valid JSON.');
        return;
      }
    }

    try {
      const r = await evaluateFlag(key, userId, context);
      const detail =
        r.reason === 'rule_match'
          ? `rule ${r.ruleIndex}`
          : r.bucket !== undefined
            ? `bucket ${r.bucket}`
            : '';
      setResult(`${r.value ? 'ON' : 'OFF'}: ${r.reason} ${detail}`.trim());
    } catch (error) {
      setResult((error as Error).message);
    }
  };

  return (
    <section className="tester">
      <h2>Why is it on for this user?</h2>
      <p className="muted">
        The question someone actually asks, usually while a customer is on the phone.
      </p>
      <div className="row">
        <select value={key} onChange={(e) => setKey(e.target.value)} aria-label="Flag">
          {flags.map((f) => (
            <option key={f.key}>{f.key}</option>
          ))}
        </select>
        <input
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          placeholder="user id"
          aria-label="User id"
        />
        <input
          value={attrs}
          onChange={(e) => setAttrs(e.target.value)}
          placeholder='{"country":"DE"}'
          aria-label="Context"
        />
        <button onClick={run} disabled={!key || !userId}>
          Evaluate
        </button>
      </div>
      {result && <output className="result">{result}</output>}
    </section>
  );
}

export default function App(): JSX.Element {
  const [ready, setReady] = useState(hasToken());
  const [flags, setFlags] = useState<Flag[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      setFlags(await listFlags());
      if (hasToken()) setAudit(await listAudit());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh, ready]);

  if (!ready) return <TokenGate onSet={() => setReady(true)} />;

  return (
    <main>
      <header className="top">
        <h1>Feature flags</h1>
        <span className="muted">{flags.length} flags</span>
      </header>

      {error && <div className="error">{error}</div>}
      {loading && <p className="muted">Loading…</p>}
      {!loading && flags.length === 0 && <p className="muted">No flags yet.</p>}

      <div className="grid">
        {flags.map((flag) => (
          <FlagCard key={flag.key} flag={flag} onChange={refresh} onError={setError} />
        ))}
      </div>

      {flags.length > 0 && <Tester flags={flags} />}

      {audit.length > 0 && (
        <section className="audit">
          <h2>What changed</h2>
          <ul>
            {audit.slice(0, 8).map((entry) => (
              <li key={entry.id}>
                <code>{entry.flagKey}</code> {entry.action}
                {entry.before && entry.after && entry.before.enabled !== entry.after.enabled
                  ? ` (${entry.before.enabled ? 'on' : 'off'} to ${entry.after.enabled ? 'on' : 'off'})`
                  : ''}
                <span className="muted">
                  {' '}
                  by {entry.actor}, {timeAgo(entry.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
