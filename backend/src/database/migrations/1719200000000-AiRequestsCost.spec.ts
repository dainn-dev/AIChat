import { QueryRunner } from 'typeorm';
import { AiRequestsCost1719200000000 } from './1719200000000-AiRequestsCost';

/** DDL assertions for the ai_requests cost/model columns. */
describe('AiRequestsCost1719200000000', () => {
  const record = async (direction: 'up' | 'down'): Promise<string> => {
    const queries: string[] = [];
    const queryRunner = {
      query: jest.fn((sql: string) => {
        queries.push(sql);
        return Promise.resolve();
      }),
    } as unknown as QueryRunner;
    await new AiRequestsCost1719200000000()[direction](queryRunner);
    return queries.join('\n');
  };

  it('adds model, error_code and a NOT NULL DEFAULT 0 cost column', async () => {
    const sql = await record('up');
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS "model" text/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS "error_code" text/);
    expect(sql).toMatch(
      /ADD COLUMN IF NOT EXISTS "cost_micro_usd" bigint NOT NULL DEFAULT 0/,
    );
    expect(sql).toMatch(
      /CREATE INDEX IF NOT EXISTS "idx_ai_requests_created_at"/,
    );
  });

  it('drops everything it added on down', async () => {
    const sql = await record('down');
    expect(sql).toMatch(/DROP INDEX IF EXISTS "idx_ai_requests_created_at"/);
    for (const col of ['cost_micro_usd', 'error_code', 'model']) {
      expect(sql).toContain(`DROP COLUMN IF EXISTS "${col}"`);
    }
  });
});
