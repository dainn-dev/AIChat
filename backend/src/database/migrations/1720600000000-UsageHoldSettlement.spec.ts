import { QueryRunner } from 'typeorm';
import { UsageHoldSettlement1720600000000 } from './1720600000000-UsageHoldSettlement';

describe('UsageHoldSettlement1720600000000', () => {
  it('adds constrained wallet holds and one ledger link per usage event', async () => {
    const query = jest.fn().mockResolvedValue(undefined);
    await new UsageHoldSettlement1720600000000().up({
      query,
    } as unknown as QueryRunner);
    const sql = query.mock.calls[0][0] as string;
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "held_vnd" bigint');
    expect(sql).toContain('"held_vnd" >= 0 AND "held_vnd" <= "balance_vnd"');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "usage_event_id" uuid');
    expect(sql).toContain('uq_wallet_ledger_usage_event');
    expect(sql).toContain('idx_usage_events_expired_holds');
  });

  it('refuses a generic rollback of monetary state', async () => {
    await expect(new UsageHoldSettlement1720600000000().down()).rejects.toThrow(
      'irreversible',
    );
  });
});
