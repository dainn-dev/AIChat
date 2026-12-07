import { QueryRunner } from 'typeorm';
import { AiContentReportsCompatibility1720100000000 } from './1720100000000-AiContentReportsCompatibility';

describe('AiContentReportsCompatibility1720100000000', () => {
  it('preserves the table created by the historical production migration', async () => {
    const query = jest.fn();
    const runner = {
      hasTable: jest.fn().mockResolvedValue(true),
      query,
    } as unknown as QueryRunner;

    await new AiContentReportsCompatibility1720100000000().up(runner);

    expect(query).not.toHaveBeenCalled();
  });

  it('creates the reporting table and review index on a fresh database', async () => {
    const query = jest.fn().mockResolvedValue(undefined);
    const runner = {
      hasTable: jest.fn().mockResolvedValue(false),
      query,
    } as unknown as QueryRunner;

    await new AiContentReportsCompatibility1720100000000().up(runner);

    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0]).toContain(
      'CREATE TABLE "ai_content_reports"',
    );
    expect(query.mock.calls[0][0]).toContain('ON DELETE CASCADE');
    expect(query.mock.calls[1][0]).toContain(
      'CREATE INDEX "idx_ai_content_reports_open"',
    );
  });

  it('never drops reports during rollback', async () => {
    await expect(
      new AiContentReportsCompatibility1720100000000().down(),
    ).resolves.toBeUndefined();
  });
});
