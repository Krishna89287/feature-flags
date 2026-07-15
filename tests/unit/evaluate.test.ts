import { evaluate, evaluateAll, ruleMatches } from '../../src/flags/evaluate';
import type { Flag, Rule } from '../../src/flags/types';

function flag(overrides: Partial<Flag> = {}): Flag {
  return {
    key: 'test-flag',
    description: '',
    enabled: true,
    rolloutPercentage: 0,
    rules: [],
    updatedAt: '2026-07-15T00:00:00.000Z',
    updatedBy: 'test',
    ...overrides,
  };
}

const rule = (o: Partial<Rule> = {}): Rule => ({
  attribute: 'country',
  operator: 'in',
  values: ['DE'],
  serve: true,
  ...o,
});

describe('ruleMatches', () => {
  it('matches in and not_in', () => {
    expect(ruleMatches(rule({ operator: 'in', values: ['DE', 'AT'] }), { country: 'DE' })).toBe(true);
    expect(ruleMatches(rule({ operator: 'in', values: ['DE'] }), { country: 'FR' })).toBe(false);
    expect(ruleMatches(rule({ operator: 'not_in', values: ['DE'] }), { country: 'FR' })).toBe(true);
    expect(ruleMatches(rule({ operator: 'not_in', values: ['DE'] }), { country: 'DE' })).toBe(false);
  });

  it('matches equals and contains', () => {
    expect(ruleMatches(rule({ operator: 'equals', values: ['DE'] }), { country: 'DE' })).toBe(true);
    expect(ruleMatches(rule({ operator: 'equals', values: ['DE'] }), { country: 'DEX' })).toBe(false);
    expect(
      ruleMatches(rule({ attribute: 'email', operator: 'contains', values: ['@internal.'] }), {
        email: 'ada@internal.example',
      }),
    ).toBe(true);
  });

  it('does not match when the attribute is missing, not even not_in', () => {
    // "country not in DE" is not something we know to be true when we have no idea
    // what the country is. Guessing true would ship the feature to everyone whose
    // context happened to arrive incomplete.
    expect(ruleMatches(rule({ operator: 'not_in', values: ['DE'] }), {})).toBe(false);
    expect(ruleMatches(rule({ operator: 'in', values: ['DE'] }), {})).toBe(false);
  });

  it('compares numbers and booleans as strings', () => {
    // Callers send JSON from a dozen languages and disagree about types. The
    // alternative is a rule that silently never matches.
    expect(ruleMatches(rule({ attribute: 'plan', operator: 'in', values: ['42'] }), { plan: 42 })).toBe(
      true,
    );
    expect(
      ruleMatches(rule({ attribute: 'beta', operator: 'equals', values: ['true'] }), { beta: true }),
    ).toBe(true);
  });

  it('does not match an operator it does not know', () => {
    const weird = { ...rule(), operator: 'regex' } as unknown as Rule;
    // Fail closed. An unknown operator is not a reason to serve a feature.
    expect(ruleMatches(weird, { country: 'DE' })).toBe(false);
  });

  it('does not match an empty equals', () => {
    expect(ruleMatches(rule({ operator: 'equals', values: [] }), { country: 'DE' })).toBe(false);
  });
});

describe('evaluate', () => {
  it('is off when the flag is disabled, whatever the rules say', () => {
    // The kill switch has to be a kill switch. At 3am nobody wants to work out
    // whether some rule still forces it on.
    const result = evaluate(
      flag({ enabled: false, rolloutPercentage: 100, rules: [rule({ serve: true })] }),
      'user-1',
      { country: 'DE' },
    );

    expect(result.value).toBe(false);
    expect(result.reason).toBe('flag_disabled');
  });

  it('lets the first matching rule decide', () => {
    const result = evaluate(flag({ rules: [rule({ serve: true })] }), 'user-1', { country: 'DE' });

    expect(result.value).toBe(true);
    expect(result.reason).toBe('rule_match');
    expect(result.ruleIndex).toBe(0);
  });

  it('lets a rule serve false, overriding the rollout', () => {
    // Excluding one enterprise customer from a rollout everyone else is getting.
    const result = evaluate(
      flag({
        rolloutPercentage: 100,
        rules: [rule({ attribute: 'accountId', operator: 'equals', values: ['acct-1'], serve: false })],
      }),
      'user-1',
      { accountId: 'acct-1' },
    );

    expect(result.value).toBe(false);
    expect(result.reason).toBe('rule_match');
  });

  it('lets a broad rule swallow a specific exclusion put after it', () => {
    // Not a bug, but the trap. First match wins, so an opt-out listed below a
    // broad include never runs, and it sits in the list looking like it works.
    // The seed had exactly this the wrong way round until the demo printed ON for
    // the account that had asked to be left out.
    const wrongOrder = flag({
      rules: [
        rule({ attribute: 'country', operator: 'in', values: ['DE'], serve: true }),
        rule({ attribute: 'accountId', operator: 'equals', values: ['acct-1'], serve: false }),
      ],
    });

    const result = evaluate(wrongOrder, 'user-1', { country: 'DE', accountId: 'acct-1' });
    expect(result.value).toBe(true);
    expect(result.ruleIndex).toBe(0);

    // The same rules, ordered the way you meant them.
    const rightOrder = flag({ rules: [wrongOrder.rules[1], wrongOrder.rules[0]] });
    const excluded = evaluate(rightOrder, 'user-1', { country: 'DE', accountId: 'acct-1' });

    expect(excluded.value).toBe(false);
    expect(excluded.ruleIndex).toBe(0);
  });

  it('stops at the first match, so order is the priority', () => {
    const result = evaluate(
      flag({
        rules: [
          rule({ attribute: 'country', operator: 'in', values: ['DE'], serve: false }),
          rule({ attribute: 'country', operator: 'in', values: ['DE'], serve: true }),
        ],
      }),
      'user-1',
      { country: 'DE' },
    );

    expect(result.value).toBe(false);
    expect(result.ruleIndex).toBe(0);
  });

  it('falls through to the rollout when no rule matches', () => {
    const result = evaluate(flag({ rolloutPercentage: 100, rules: [rule()] }), 'user-1', {
      country: 'FR',
    });

    expect(result.value).toBe(true);
    expect(result.reason).toBe('rollout_included');
    expect(result.bucket).toBeDefined();
  });

  it('says why, and where the user landed', () => {
    const result = evaluate(flag({ rolloutPercentage: 0 }), 'user-1');

    // "Why is it off for me" is the actual question, usually with a customer on
    // the phone. A bare false does not answer it.
    expect(result.value).toBe(false);
    expect(result.reason).toBe('rollout_excluded');
    expect(typeof result.bucket).toBe('number');
  });

  it('is off at 0% and on at 100% for everyone', () => {
    for (let i = 0; i < 100; i += 1) {
      expect(evaluate(flag({ rolloutPercentage: 0 }), `user-${i}`).value).toBe(false);
      expect(evaluate(flag({ rolloutPercentage: 100 }), `user-${i}`).value).toBe(true);
    }
  });

  it('gives the same answer every time for the same user', () => {
    const f = flag({ rolloutPercentage: 50 });
    const first = evaluate(f, 'user-7').value;

    for (let i = 0; i < 50; i += 1) {
      expect(evaluate(f, 'user-7').value).toBe(first);
    }
  });

  it('works with no context at all', () => {
    expect(() => evaluate(flag({ rules: [rule()] }), 'user-1')).not.toThrow();
    expect(evaluate(flag({ rules: [rule()] }), 'user-1').reason).toBe('rollout_excluded');
  });
});

describe('evaluateAll', () => {
  it('answers every flag in one go', () => {
    const result = evaluateAll(
      [
        flag({ key: 'a', rolloutPercentage: 100 }),
        flag({ key: 'b', enabled: false }),
        flag({ key: 'c', rolloutPercentage: 0 }),
      ],
      'user-1',
    );

    expect(result).toEqual({ a: true, b: false, c: false });
  });

  it('is empty for no flags', () => {
    expect(evaluateAll([], 'user-1')).toEqual({});
  });

  it('agrees with evaluate', () => {
    const flags = [flag({ key: 'x', rolloutPercentage: 50 }), flag({ key: 'y', rolloutPercentage: 50 })];
    const all = evaluateAll(flags, 'user-9');

    for (const f of flags) {
      expect(all[f.key]).toBe(evaluate(f, 'user-9').value);
    }
  });
});
