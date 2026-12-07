import { QueryRunner } from 'typeorm';
import { BillingOrderCodeFloor1719950000000 } from './1719950000000-BillingOrderCodeFloor';

describe('BillingOrderCodeFloor1719950000000', () => {
  it('does nothing without preserved credit orders', async () => {
    const query = jest.fn();
    const runner = {
      hasTable: jest.fn().mockResolvedValue(false),
      query,
    } as unknown as QueryRunner;
    await new BillingOrderCodeFloor1719950000000().up(runner);
    expect(query).not.toHaveBeenCalled();
  });

  it('moves the plan order sequence above the largest legacy order', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ floor: '100123' }])
      .mockResolvedValueOnce([]);
    const runner = {
      hasTable: jest.fn().mockResolvedValue(true),
      query,
    } as unknown as QueryRunner;
    await new BillingOrderCodeFloor1719950000000().up(runner);
    expect(query.mock.calls[0][0]).toContain('MAX("order_code")');
    expect(query.mock.calls[1][0]).toContain(
      "setval('payment_order_code_seq'::regclass",
    );
    expect(query.mock.calls[1][1]).toEqual(['100123']);
  });
});
