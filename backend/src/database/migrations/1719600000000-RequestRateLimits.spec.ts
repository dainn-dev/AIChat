import { QueryRunner } from 'typeorm';
import { RequestRateLimits1719600000000 } from './1719600000000-RequestRateLimits';

describe('RequestRateLimits1719600000000', () => {
  const record = async (direction: 'up' | 'down'): Promise<string> => {
    const queries: string[] = [];
    const queryRunner = {
      query: jest.fn((sql: string) => {
        queries.push(sql);
        return Promise.resolve();
      }),
    } as unknown as QueryRunner;
    await new RequestRateLimits1719600000000()[direction](queryRunner);
    return queries.join('\n');
  };

  it('stores only an opaque counter key with bounded windows', async () => {
    const sql = await record('up');
    expect(sql).toContain('CREATE TABLE "request_rate_limits"');
    expect(sql).toContain('"key_hash" char(64) PRIMARY KEY');
    expect(sql).toContain('"window_ends_at" timestamptz NOT NULL');
    expect(sql).toContain('CHECK ("count" > 0)');
    expect(sql).toContain('idx_request_rate_limits_window_end');
    expect(sql).not.toMatch(/email|ip_address|user_id/);
  });

  it('is reversible', async () => {
    await expect(record('down')).resolves.toContain(
      'DROP TABLE "request_rate_limits"',
    );
  });
});
