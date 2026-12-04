import { QueryRunner } from 'typeorm';
import { AccountAuth1719400000000 } from './1719400000000-AccountAuth';

describe('AccountAuth1719400000000', () => {
  const record = async (direction: 'up' | 'down'): Promise<string[]> => {
    const queries: string[] = [];
    const queryRunner = {
      query: jest.fn((sql: string) => {
        queries.push(sql);
        return Promise.resolve();
      }),
    } as unknown as QueryRunner;
    await new AccountAuth1719400000000()[direction](queryRunner);
    return queries;
  };

  it('creates hashed single-use tokens that cascade with the user', async () => {
    const q = (await record('up')).join('\n');
    expect(q).toContain('"password_hash" DROP NOT NULL');
    expect(q).toMatch(
      /UNIQUE INDEX "uq_users_google_sub".*WHERE "google_sub" IS NOT NULL/,
    );
    expect(q).toMatch(/REFERENCES "users" \("id"\) ON DELETE CASCADE/);
    expect(q).toContain(
      `CHECK ("purpose" IN ('verify_email', 'reset_password'))`,
    );
    expect(q).toContain(`CHECK ("client" IN ('web', 'extension', 'mobile'))`);
  });

  it('down fills missing passwords before restoring NOT NULL', async () => {
    const q = await record('down');
    const fill = q.findIndex((s) => s.includes(`SET "password_hash" = '!'`));
    const notNull = q.findIndex((s) => s.includes('SET NOT NULL'));
    expect(fill).toBeGreaterThan(-1);
    expect(fill).toBeLessThan(notNull);
  });
});
