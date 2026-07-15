/** Attributes the caller knows about whoever they are asking on behalf of. */
export type EvaluationContext = Record<string, string | number | boolean>;

export type Operator = 'in' | 'not_in' | 'equals' | 'contains';

export interface Rule {
  attribute: string;
  operator: Operator;
  values: string[];
  /** What to do when the rule matches. A rule can force a flag off, not just on. */
  serve: boolean;
}

export interface Flag {
  key: string;
  description: string;
  /** The kill switch. Off means off for everyone, whatever the rules say. */
  enabled: boolean;
  /** 0 to 100. Applied only when no rule matched. */
  rolloutPercentage: number;
  rules: Rule[];
  updatedAt: string;
  updatedBy: string;
}

export type EvaluationReason =
  | 'flag_disabled'
  | 'rule_match'
  | 'rollout_included'
  | 'rollout_excluded';

export interface Evaluation {
  value: boolean;
  reason: EvaluationReason;
  /** Which rule decided it, when one did. */
  ruleIndex?: number;
  /** Where this user landed, 0 to 99. Useful when someone asks "why me".  */
  bucket?: number;
}
