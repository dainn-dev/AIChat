import { QueryRunner } from 'typeorm';
import { AiRequestsCostCompatibility1720400000000 } from './1720400000000-AiRequestsCostCompatibility';

describe('AiRequestsCostCompatibility1720400000000', () => {
  it('adds every logger metadata column idempotently', async () => {
    const query = jest.fn().mockResolvedValue(undefined);
    const runner = { query } as unknown as QueryRunner;

    await new AiRequestsCostCompatibility1720400000000().up(runner);

    expect(query).toHaveBeenCalledTimes(1);
    const sql = query.mock.calls[0][0] as string;
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "model" text');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "error_code" text');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "cost_micro_usd" bigint');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "usage_event_id" uuid');
  });

  it('does not remove columns during rollback', async () => {
    await expect(
      new AiRequestsCostCompatibility1720400000000().down(),
    ).resolves.toBeUndefined();
  });
});
