import { QueryRunner } from 'typeorm';
import { UsageHistoryOperations1720700000000 } from './1720700000000-UsageHistoryOperations';

describe('UsageHistoryOperations1720700000000', () => {
  it('adds owner history and daily reporting indexes', async () => {
    const query = jest.fn().mockResolvedValue(undefined);
    await new UsageHistoryOperations1720700000000().up({
      query,
    } as unknown as QueryRunner);

    const sql = query.mock.calls[0][0] as string;
    expect(sql).toContain('idx_usage_events_user_created_id');
    expect(sql).toContain('"user_id", "sku", "created_at" DESC, "id" DESC');
    expect(sql).toContain('idx_usage_events_daily_report');
  });

  it('refuses rollback of billing audit query structures', async () => {
    await expect(
      new UsageHistoryOperations1720700000000().down(),
    ).rejects.toThrow('irreversible');
  });
});
