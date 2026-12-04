import { QueryRunner } from 'typeorm';
import { UsageMetric } from '../../usage/usage.constants';
import { Tier } from '../../common/tiers';
import { PlansAndExtensionUsage1719300000000 } from './1719300000000-PlansAndExtensionUsage';

describe('PlansAndExtensionUsage1719300000000', () => {
  const record = async (direction: 'up' | 'down'): Promise<string[]> => {
    const queries: string[] = [];
    const queryRunner = {
      query: jest.fn((sql: string) => {
        queries.push(sql);
        return Promise.resolve();
      }),
    } as unknown as QueryRunner;
    await new PlansAndExtensionUsage1719300000000()[direction](queryRunner);
    return queries;
  };

  it('adds every tier value the app uses', async () => {
    const q = (await record('up')).join('\n');
    for (const tier of Object.values(Tier).filter(
      (t) => t !== Tier.Free && t !== Tier.Pro,
    )) {
      expect(q).toContain(`ADD VALUE IF NOT EXISTS '${tier}'`);
    }
  });

  it('allows every usage metric in the check constraint', async () => {
    const q = await record('up');
    const check = q.find((s) =>
      /ADD CONSTRAINT "usage_counters_metric_check"/.test(s),
    )!;
    for (const metric of Object.values(UsageMetric))
      expect(check).toContain(`'${metric}'`);
  });

  it('down keeps paid users on a paid plan and removes new metric rows before the old check', async () => {
    const q = await record('down');
    expect(q[0]).toMatch(
      /SET "tier" = 'pro' WHERE "tier" IN \('plus', 'max'\)/,
    );
    const del = q.findIndex((s) => /DELETE FROM "usage_counters"/.test(s));
    const add = q.findIndex((s) => /ADD CONSTRAINT/.test(s));
    expect(del).toBeGreaterThanOrEqual(0);
    expect(del).toBeLessThan(add);
    expect(q[add]).not.toContain('assist');
  });
});
