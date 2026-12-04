import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { User } from '../auth/entities/user.entity';
import { Tier } from '../common/tiers';
import { MailService } from '../mail/mail.service';
import { BillingService } from './billing.service';
import { PaymentOrder } from './entities/payment-order.entity';
import { PaymentGateway } from './payment-gateway';

const DAY = 24 * 3600 * 1000;
const future = (days: number) => new Date(Date.now() + days * DAY);

const order = (over: Partial<PaymentOrder> = {}): PaymentOrder =>
  ({
    id: 'o1',
    orderCode: 100001,
    userId: 'u1',
    tier: 'plus',
    period: 'month',
    days: 30,
    amount: 99000,
    status: 'pending',
    paymentLinkId: 'pl',
    checkoutUrl: 'https://pay/abc',
    linkExpiresAt: new Date(Date.now() + 10 * 60_000),
    reference: null,
    paidAt: null,
    planExpiresAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  }) as PaymentOrder;

describe('BillingService', () => {
  let orders: {
    find: jest.Mock;
    findOne: jest.Mock;
    count: jest.Mock;
    query: jest.Mock;
    update: jest.Mock;
    manager: { transaction: jest.Mock };
  };
  let users: { findOne: jest.Mock; query: jest.Mock };
  let tx: { query: jest.Mock };
  let gateway: jest.Mocked<PaymentGateway> & { enabled: boolean };
  let mail: { send: jest.Mock };
  let service: BillingService;

  const user = (over: Partial<User> = {}) =>
    ({
      id: 'u1',
      email: 'an@example.com',
      tier: Tier.Free,
      tierExpiresAt: null,
      ...over,
    }) as User;

  beforeEach(() => {
    tx = { query: jest.fn().mockResolvedValue([]) };
    orders = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      query: jest
        .fn()
        .mockResolvedValue([{ id: 'o-new', order_code: '100002' }]),
      update: jest.fn(),
      manager: {
        transaction: jest.fn(async (fn: (m: typeof tx) => unknown) => fn(tx)),
      },
    };
    users = {
      findOne: jest.fn().mockResolvedValue(user()),
      query: jest.fn().mockResolvedValue([[], 0]),
    };
    gateway = {
      enabled: true,
      createLink: jest.fn().mockResolvedValue({
        checkoutUrl: 'https://pay/new',
        paymentLinkId: 'pl-new',
      }),
      getStatus: jest.fn(),
      verifyWebhook: jest.fn(),
    };
    mail = { send: jest.fn().mockResolvedValue(undefined) };
    service = new BillingService(
      orders as unknown as Repository<PaymentOrder>,
      users as unknown as Repository<User>,
      gateway,
      mail as unknown as MailService,
      {
        getOrThrow: (ns: string) =>
          ns === 'auth'
            ? { portalUrl: 'https://portal.test' }
            : {
                prices: {
                  plus: { month: 99000, year: 990000 },
                  pro: { month: 249000, year: null },
                  max: { month: null, year: null },
                },
                linkTtlMinutes: 15,
              },
      } as unknown as ConfigService,
    );
  });

  it('lists only plans on sale', () => {
    expect(service.plans()).toEqual([
      { tier: 'plus', period: 'month', days: 30, amount: 99000 },
      { tier: 'plus', period: 'year', days: 365, amount: 990000 },
      { tier: 'pro', period: 'month', days: 30, amount: 249000 },
    ]);
  });

  describe('checkout', () => {
    it('creates an order at the server price and a link back to the portal', async () => {
      const res = await service.checkout('u1', 'plus', 'month');
      expect(res).toEqual({
        order_code: 100002,
        checkout_url: 'https://pay/new',
      });
      expect(orders.query.mock.calls[0][1].slice(0, 5)).toEqual([
        'u1',
        'plus',
        'month',
        30,
        99000,
      ]);
      expect(gateway.createLink).toHaveBeenCalledWith(
        expect.objectContaining({
          orderCode: 100002,
          amount: 99000,
          description: 'CP100002',
          returnUrl: 'https://portal.test/billing/orders/100002',
        }),
      );
      expect(orders.update).toHaveBeenCalledWith('o-new', {
        checkoutUrl: 'https://pay/new',
        paymentLinkId: 'pl-new',
      });
    });

    it('refuses plans not on sale, and answers 503 without PayOS', async () => {
      await expect(
        service.checkout('u1', 'max', 'month'),
      ).rejects.toBeInstanceOf(BadRequestException);
      gateway.enabled = false;
      await expect(
        service.checkout('u1', 'plus', 'month'),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('refuses a smaller plan while a bigger one runs, and plans with no end', async () => {
      users.findOne.mockResolvedValue(
        user({ tier: Tier.Pro, tierExpiresAt: future(5) }),
      );
      await expect(
        service.checkout('u1', 'plus', 'month'),
      ).rejects.toMatchObject({
        response: { code: 'PLAN_DOWNGRADE' },
      });
      users.findOne.mockResolvedValue(
        user({ tier: Tier.Plus, tierExpiresAt: null }),
      );
      await expect(
        service.checkout('u1', 'plus', 'month'),
      ).rejects.toBeInstanceOf(ConflictException);
      // A bigger plan or a renewal is fine.
      users.findOne.mockResolvedValue(
        user({ tier: Tier.Plus, tierExpiresAt: future(5) }),
      );
      await expect(
        service.checkout('u1', 'pro', 'month'),
      ).resolves.toBeDefined();
    });

    it('reuses a pending link and limits new checkouts', async () => {
      orders.findOne.mockResolvedValueOnce(order());
      await expect(service.checkout('u1', 'plus', 'month')).resolves.toEqual({
        order_code: 100001,
        checkout_url: 'https://pay/abc',
      });
      expect(gateway.createLink).not.toHaveBeenCalled();

      orders.count.mockResolvedValue(10);
      await expect(
        service.checkout('u1', 'plus', 'month'),
      ).rejects.toBeInstanceOf(HttpException);
      expect(orders.query).not.toHaveBeenCalled();
    });

    it('cancels the order when PayOS fails', async () => {
      gateway.createLink.mockRejectedValue(new Error('payos: 500'));
      await expect(
        service.checkout('u1', 'plus', 'month'),
      ).rejects.toBeInstanceOf(BadGatewayException);
      expect(orders.update).toHaveBeenCalledWith('o-new', {
        status: 'cancelled',
      });
    });
  });

  describe('fulfill', () => {
    const row = (over: Record<string, unknown> = {}) => ({
      id: 'o1',
      user_id: 'u1',
      tier: 'plus',
      days: 30,
      amount: 99000,
      status: 'pending',
      ...over,
    });

    it('marks the order paid and extends the plan, once', async () => {
      const end = future(10);
      tx.query
        .mockResolvedValueOnce([row()])
        .mockResolvedValueOnce([
          { email: 'an@example.com', tier: 'plus', tier_expires_at: end },
        ]);
      expect(await service.fulfill(100001, 99000, 'FT1')).toBe('paid');

      const sql = tx.query.mock.calls.map((c) => c[0] as string);
      expect(sql[0]).toMatch(
        /FROM payment_orders\s+WHERE order_code = \$1 FOR UPDATE/,
      );
      expect(sql[1]).toMatch(/FROM users WHERE id = \$1 FOR UPDATE/);
      const [, tier, expiresAt] = tx.query.mock.calls[2][1];
      expect(tier).toBe('plus');
      expect((expiresAt as Date).getTime()).toBeCloseTo(
        end.getTime() + 30 * DAY,
        -4,
      );
      expect(tx.query.mock.calls[3][1][1]).toBe('FT1');
      await new Promise((r) => setImmediate(r));
      expect(mail.send.mock.calls[0][0].subject).toBe(
        'Your Chippi Plus plan is active',
      );

      tx.query.mockReset().mockResolvedValueOnce([row({ status: 'paid' })]);
      expect(await service.fulfill(100001, 99000, 'FT1')).toBe('already_paid');
      expect(tx.query).toHaveBeenCalledTimes(1);
    });

    it('applies nothing for unknown orders or short payments', async () => {
      tx.query.mockResolvedValueOnce([]);
      expect(await service.fulfill(123, 3000, null)).toBe('unknown');
      tx.query.mockResolvedValueOnce([row()]);
      expect(await service.fulfill(100001, 9000, null)).toBe('underpaid');
      expect(tx.query).toHaveBeenCalledTimes(2);
    });

    it('records the payment of a deleted account without a plan', async () => {
      tx.query.mockResolvedValueOnce([row({ user_id: null })]);
      expect(await service.fulfill(100001, 99000, null)).toBe('paid');
      expect(tx.query.mock.calls[1][0]).toMatch(
        /UPDATE payment_orders SET status = 'paid'/,
      );
      expect(mail.send).not.toHaveBeenCalled();
    });
  });

  describe('webhook and order status', () => {
    it('rejects a bad signature and ignores failed transfers', async () => {
      gateway.verifyWebhook.mockReturnValueOnce(null);
      await expect(service.handleWebhook({})).rejects.toBeInstanceOf(
        BadRequestException,
      );
      gateway.verifyWebhook.mockReturnValueOnce({
        orderCode: 1,
        amount: 1,
        reference: null,
        success: false,
      });
      expect(await service.handleWebhook({})).toBe('ignored');
      expect(orders.manager.transaction).not.toHaveBeenCalled();
    });

    it('asks PayOS about a pending order and applies a payment it reports', async () => {
      orders.findOne.mockResolvedValueOnce(order()).mockResolvedValueOnce(
        order({
          status: 'paid',
          paidAt: new Date(),
          planExpiresAt: future(30),
        }),
      );
      gateway.getStatus.mockResolvedValue({
        status: 'paid',
        amountPaid: 99000,
        reference: 'FT9',
      });
      const fulfill = jest.spyOn(service, 'fulfill').mockResolvedValue('paid');
      const view = await service.order('u1', 100001);
      expect(fulfill).toHaveBeenCalledWith(100001, 99000, 'FT9');
      expect(view).toMatchObject({ status: 'paid', checkout_url: null });

      // Polled again at once: PayOS is not asked twice.
      orders.findOne
        .mockResolvedValueOnce(order())
        .mockResolvedValueOnce(order());
      await service.order('u1', 100001);
      expect(gateway.getStatus).toHaveBeenCalledTimes(1);
    });

    it('only shows the user their own orders', async () => {
      orders.findOne.mockResolvedValueOnce(null);
      await expect(service.order('u2', 100001)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(orders.findOne.mock.calls[0][0]).toEqual({
        where: { orderCode: 100001, userId: 'u2' },
      });
    });

    it('shows a lapsed pending link as expired', async () => {
      gateway.enabled = false;
      orders.findOne.mockResolvedValueOnce(
        order({ linkExpiresAt: new Date(Date.now() - 1000) }),
      );
      expect(await service.order('u1', 100001)).toMatchObject({
        status: 'expired',
        checkout_url: null,
      });
    });
  });
});
