import { bucketFor } from './bucket';
import type { Evaluation, EvaluationContext, Flag, Rule } from './types';

/**
 * Everything compares as a string.
 *
 * A rule saying `plan in [pro]` should match whether the caller sent "pro" or,
 * for a numeric attribute, 42 or "42". Callers send JSON from a dozen languages
 * and they do not agree about types, so the alternative is a rule that silently
 * never matches.
 */
function asString(value: string | number | boolean | undefined): string | undefined {
  if (value === undefined || value === null) return undefined;
  return String(value);
}

export function ruleMatches(rule: Rule, context: EvaluationContext): boolean {
  const actual = asString(context[rule.attribute]);

  // A missing attribute is not a match, including for not_in. If the caller does
  // not know the user's country, "country not in DE" is not something we know to
  // be true, and guessing true here would leak a feature to everyone whose context
  // happened to be incomplete.
  if (actual === undefined) return false;

  switch (rule.operator) {
    case 'in':
      return rule.values.includes(actual);
    case 'not_in':
      return !rule.values.includes(actual);
    case 'equals':
      return rule.values.length > 0 && rule.values[0] === actual;
    case 'contains':
      return rule.values.some((v) => actual.includes(v));
    default:
      // An operator we do not know is not a reason to serve the feature.
      return false;
  }
}

/**
 * Decide whether a flag is on for this caller.
 *
 * Order is the whole design:
 *
 *   1. Disabled wins over everything. It is the kill switch, and a kill switch
 *      that a targeting rule can override is not a kill switch. When something is
 *      on fire at 3am nobody wants to reason about rules.
 *   2. The first matching rule decides, and it can serve false. That is how you
 *      exclude one enterprise customer from a rollout that is otherwise going out.
 *   3. Otherwise the percentage rollout, bucketed stickily.
 *
 * Pure. No database, no clock, no randomness, so the same inputs always give the
 * same answer and every case here is testable in memory.
 */
export function evaluate(flag: Flag, userId: string, context: EvaluationContext = {}): Evaluation {
  if (!flag.enabled) {
    return { value: false, reason: 'flag_disabled' };
  }

  for (let i = 0; i < flag.rules.length; i += 1) {
    if (ruleMatches(flag.rules[i], context)) {
      return { value: flag.rules[i].serve, reason: 'rule_match', ruleIndex: i };
    }
  }

  const bucket = bucketFor(flag.key, userId);
  const included = flag.rolloutPercentage >= 100 || bucket < flag.rolloutPercentage;

  return {
    value: included,
    reason: included ? 'rollout_included' : 'rollout_excluded',
    bucket,
  };
}

/** Evaluate every flag at once, which is what a page load actually needs. */
export function evaluateAll(
  flags: Flag[],
  userId: string,
  context: EvaluationContext = {},
): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  for (const flag of flags) {
    result[flag.key] = evaluate(flag, userId, context).value;
  }
  return result;
}
