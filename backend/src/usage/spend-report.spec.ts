import { formatSpendReport, SpendReportRow } from './spend-report';

const row = (over: Partial<SpendReportRow>): SpendReportRow => ({
  day: '2026-11-28',
  source: 'keyboard',
  type: 'reply',
  requests: 10,
  errors: 0,
  tokensIn: 1000,
  tokensOut: 500,
  costMicroUsd: 450,
  ...over,
});

describe('formatSpendReport', () => {
  it('says so when nothing was recorded', () => {
    expect(formatSpendReport({ rows: [], topSpenders: [] }, 7)).toContain(
      'No AI requests recorded.',
    );
  });

  it('totals each day and the whole window in USD', () => {
    const out = formatSpendReport(
      {
        rows: [
          row({}),
          row({ type: 'rewrite', requests: 2, errors: 1, costMicroUsd: 50 }),
          row({ day: '2026-11-27', costMicroUsd: 1_000_000 }),
        ],
        topSpenders: [{ userId: 'u-1', costMicroUsd: 1_000_500 }],
      },
      2,
    );
    expect(out).toContain('2026-11-28  $0.0005  requests=12 errors=1');
    expect(out).toContain('keyboard/rewrite');
    expect(out).toContain('2026-11-27  $1.0000');
    expect(out).toContain('Total: $1.0005');
    expect(out).toContain('u-1  $1.0005');
  });
});
