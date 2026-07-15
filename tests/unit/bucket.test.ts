import { bucketFor, isInRollout } from '../../src/flags/bucket';

describe('bucketFor', () => {
  it('always gives the same bucket for the same user and flag', () => {
    // The whole point. A user who sees the feature on Monday sees it on Tuesday.
    const first = bucketFor('new-checkout', 'user-42');
    for (let i = 0; i < 100; i += 1) {
      expect(bucketFor('new-checkout', 'user-42')).toBe(first);
    }
  });

  it('stays inside 0 to 99', () => {
    for (let i = 0; i < 1000; i += 1) {
      const bucket = bucketFor('flag', `user-${i}`);
      expect(bucket).toBeGreaterThanOrEqual(0);
      expect(bucket).toBeLessThan(100);
    }
  });

  it('does not put the same user in the same bucket for every flag', () => {
    // This is the bug that hides. Hash the user alone and the same unlucky people
    // land in every experiment at once, so one customer meets every half-built
    // feature while another never sees any. Nobody notices until someone asks why
    // the same account keeps finding the rough edges.
    const user = 'user-42';
    const buckets = ['flag-a', 'flag-b', 'flag-c', 'flag-d', 'flag-e'].map((f) => bucketFor(f, user));

    expect(new Set(buckets).size).toBeGreaterThan(1);
  });

  it('spreads users roughly evenly', () => {
    const counts = new Array(10).fill(0);
    for (let i = 0; i < 10_000; i += 1) {
      counts[Math.floor(bucketFor('some-flag', `user-${i}`) / 10)] += 1;
    }

    // Ten deciles of 10,000 users. A rollout that quietly favours one tenth of the
    // key space would make every percentage a lie.
    for (const count of counts) {
      expect(count).toBeGreaterThan(800);
      expect(count).toBeLessThan(1200);
    }
  });

  it('gives different users different buckets', () => {
    const buckets = new Set(Array.from({ length: 200 }, (_, i) => bucketFor('flag', `user-${i}`)));
    expect(buckets.size).toBeGreaterThan(50);
  });
});

describe('isInRollout', () => {
  it('lets nobody in at 0 and everybody in at 100', () => {
    for (let i = 0; i < 200; i += 1) {
      expect(isInRollout('flag', `user-${i}`, 0)).toBe(false);
      expect(isInRollout('flag', `user-${i}`, 100)).toBe(true);
    }
  });

  it('lets in about the percentage asked for', () => {
    const included = Array.from({ length: 10_000 }, (_, i) =>
      isInRollout('checkout', `user-${i}`, 25),
    ).filter(Boolean).length;

    expect(included / 10_000).toBeGreaterThan(0.23);
    expect(included / 10_000).toBeLessThan(0.27);
  });

  it('only ever adds users as the rollout grows', () => {
    // Ramping 10% to 20% must not drop anyone who already had the feature. Taking
    // it away from someone mid rollout is the thing users actually complain about,
    // and it happens the moment bucketing is not monotonic.
    const users = Array.from({ length: 500 }, (_, i) => `user-${i}`);

    for (let percentage = 0; percentage < 100; percentage += 10) {
      const before = users.filter((u) => isInRollout('ramp', u, percentage));
      const after = users.filter((u) => isInRollout('ramp', u, percentage + 10));

      for (const user of before) {
        expect(after).toContain(user);
      }
    }
  });

  it('treats a nonsense percentage as a closed door or an open one', () => {
    expect(isInRollout('flag', 'user', -10)).toBe(false);
    expect(isInRollout('flag', 'user', 200)).toBe(true);
  });
});
