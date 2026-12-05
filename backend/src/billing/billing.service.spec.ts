import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { User } from '../auth/entities/user.entity';
import { UsageEvent } from '../usage/entities/usage-event.entity';
import { UsageService } from '../usage/usage.service';
import { MailService } from '../mail/mail.service';
import { WalletService } from '../wallet/wallet.service';
import { BillingService } from './billing.service';
import { WalletTopupOrder } from './entities/wallet-topup-order.entity';
import { PaymentGateway } from './payment-gateway';
import { PRICE_BOOK, PRICE_BOOK_VERSION, Sku } from '../wallet/price-book';

const order = (over: Partial<WalletTopupOrder> = {}): WalletTopupOrder =>
  ({
    id: 'o1',
    orderCode: 100001,
    userId: 'u1',
    amountVnd: 100_000,
    status: 'pending',
    paymentLinkId: 'pl',
    checkoutUrl: 'https://pay/abc',
    linkExpiresAt: new Date(Date.now() + 10 * 60_000),
    reference: null,
    paidAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  }) as WalletTopupOrder;

describe('BillingService', () => {
  let orders: {
    find: jest.Mock;
    findOne: jest.Mock;
    count: jest.Mock;
    query: jest.Mock;
    update: jest.Mock;
    manager: { transaction: jest.Mock };
  };
  let users: { findOne: jest.Mock };
  let tx: { query: jest.Mock };
  let usageEvents: { query: jest.Mock };
  let usage: { getPublicPriceBook: jest.Mock };
  let gateway: jest.Mocked<PaymentGateway> & { enabled: boolean };
  let wallet: {
    minTopupVnd: number;
    maxTopupVnd: number;
    topupStepVnd: number;
    priceBookVersion: string;
    prices: jest.Mock;
    balance: jest.Mock;
    history: jest.Mock;
    creditTopup: jest.Mock;
  };
  let mail: { send: jest.Mock };
  let service: BillingService;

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
        transaction: jest.fn(async (fn: (manager: typeof tx) => unknown) =>
          fn(tx),
        ),
      },
    };
    users = {
      findOne: jest.fn().mockResolvedValue({ id: 'u1' } as User),
    };
    usageEvents = { query: jest.fn().mockResolvedValue([]) };
    usage = {
      getPublicPriceBook: jest.fn().mockResolvedValue({
        version: PRICE_BOOK_VERSION,
        prices: PRICE_BOOK.map((rule) => ({
          sku: rule.sku,
          unit: rule.unit,
          base_vnd: rule.base_vnd,
          per_block_vnd: rule.per_block_vnd,
          block_chars: rule.block_chars,
          min_fee_vnd: 10,
          input_vnd_per_1k: 0,
          output_vnd_per_1k: 0,
          vnd_per_second: rule.unit === 'second' ? rule.base_vnd : 0,
          vnd_per_image: 0,
        })),
      }),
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
    wallet = {
      minTopupVnd: 10_000,
      maxTopupVnd: 10_000_000,
      topupStepVnd: 1_000,
      priceBookVersion: PRICE_BOOK_VERSION,
      prices: jest.fn().mockReturnValue(PRICE_BOOK),
      balance: jest.fn().mockResolvedValue(25_000),
      history: jest.fn().mockResolvedValue([]),
      creditTopup: jest.fn().mockResolvedValue(125_000),
    };
    mail = { send: jest.fn().mockResolvedValue(undefined) };
    service = new BillingService(
      orders as unknown as Repository<WalletTopupOrder>,
      users as unknown as Repository<User>,
      usageEvents as unknown as Repository<UsageEvent>,
      gateway,
      wallet as unknown as WalletService,
      usage as unknown as UsageService,
      mail as unknown as MailService,
      {
        getOrThrow: (namespace: string) =>
          namespace === 'auth'
            ? { portalUrl: 'https://portal.test' }
            : { linkTtlMinutes: 15 },
      } as unknown as ConfigService,
    );
  });

  it('publishes wallet top-up boundaries and the database price book', async () => {
    await expect(service.config()).resolves.toEqual({
      currency: 'VND',
      enabled: true,
      min_topup_vnd: 10_000,
      max_topup_vnd: 10_000_000,
      topup_step_vnd: 1_000,
      price_book_version: PRICE_BOOK_VERSION,
      min_charge_vnd: 10,
      prices: expect.any(Array),
    });
  });

  it('returns owner-scoped itemized usage without provider cost or content', async () => {
    const createdAt = new Date('2026-12-05T10:00:00Z');
    usageEvents.query
      .mockResolvedValueOnce([
        {
          id: '11111111-1111-4111-8111-111111111111',
          sku: 'translate.message',
          surface: 'extension',
          status: 'settled',
          charged_vnd: '22',
          chars_in: '200',
          audio_ms: '0',
          images: 0,
          created_at: createdAt,
          settled_at: createdAt,
        },
      ])
      .mockResolvedValueOnce([{ charged_vnd: '22' }]);

    const page = await service.usageHistory('u1', {});
    expect(page.items[0]).toEqual(
      expect.objectContaining({
        sku: 'translate.message',
        charged_vnd: 22,
        size: { chars: 200 },
      }),
    );
    expect(page.totals).toEqual({ charged_vnd: 22 });
    expect(usageEvents.query.mock.calls[0][0]).toContain('user_id = $1');
    expect(usageEvents.query.mock.calls[0][0]).not.toContain('provider_cost');
  });

  it('keeps totals independent of cursor and passes contiguous filter parameters', async () => {
    usageEvents.query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ charged_vnd: '44' }]);
    const cursor = Buffer.from(
      JSON.stringify({
        created_at: '2026-12-05T10:00:00.000Z',
        id: '11111111-1111-4111-8111-111111111111',
      }),
    ).toString('base64url');

    await expect(
      service.usageHistory('u1', {
        sku: Sku.TranslateMessage,
        from: '2026-12-01',
        to: '2026-12-05',
        cursor,
      }),
    ).resolves.toMatchObject({ totals: { charged_vnd: 44 } });

    expect(usageEvents.query.mock.calls[0][1]).toEqual([
      'u1',
      'translate.message',
      '2026-12-01',
      '2026-12-05',
      '2026-12-05T10:00:00.000Z',
      '11111111-1111-4111-8111-111111111111',
    ]);
    expect(usageEvents.query.mock.calls[1][0]).not.toContain(
      '(created_at, id)',
    );
    expect(usageEvents.query.mock.calls[1][1]).toEqual([
      'u1',
      'translate.message',
      '2026-12-01',
      '2026-12-05',
    ]);
  });

  it('hides another user usage detail behind 404', async () => {
    usageEvents.query.mockResolvedValueOnce([]);
    await expect(
      service.usageDetail('u1', '11111111-1111-4111-8111-111111111111'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(usageEvents.query.mock.calls[0][1]).toEqual([
      'u1',
      '11111111-1111-4111-8111-111111111111',
    ]);
  });

  it('returns balance, orders and ledger in the authenticated overview', async () => {
    orders.find.mockResolvedValue([
      order({ status: 'paid', paidAt: new Date() }),
    ]);
    const result = await service.overview('u1');
    expect(result.balance_vnd).toBe(25_000);
    expect(result.orders[0]).toMatchObject({
      order_code: 100001,
      amount_vnd: 100_000,
      status: 'paid',
      checkout_url: null,
    });
    expect(wallet.history).toHaveBeenCalledWith('u1', 50);
  });

  describe('checkout', () => {
    it('creates an exact-amount order and PayOS link back to the portal', async () => {
      await expect(service.checkout('u1', 123_000)).resolves.toEqual({
        order_code: 100002,
        checkout_url: 'https://pay/new',
      });
      expect(orders.query.mock.calls[0][1]).toEqual([
        'u1',
        123_000,
        expect.any(Date),
      ]);
      expect(gateway.createLink).toHaveBeenCalledWith(
        expect.objectContaining({
          orderCode: 100002,
          amount: 123_000,
          description: 'CW100002',
          returnUrl: 'https://portal.test/billing/orders/100002',
        }),
      );
      expect(orders.update).toHaveBeenCalledWith('o-new', {
        checkoutUrl: 'https://pay/new',
        paymentLinkId: 'pl-new',
      });
    });

    it.each([9_000, 10_001, 10_001_000, 1.5, Number.NaN])(
      'rejects invalid amount %p',
      async (amount) => {
        await expect(service.checkout('u1', amount)).rejects.toMatchObject({
          response: { code: 'INVALID_TOPUP_AMOUNT' },
        });
        expect(orders.query).not.toHaveBeenCalled();
      },
    );

    it('answers 503 when PayOS is unavailable', async () => {
      gateway.enabled = false;
      await expect(service.checkout('u1', 10_000)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });

    it('reuses a matching pending link and limits new checkouts', async () => {
      orders.findOne.mockResolvedValueOnce(order());
      await expect(service.checkout('u1', 100_000)).resolves.toEqual({
        order_code: 100001,
        checkout_url: 'https://pay/abc',
      });
      expect(gateway.createLink).not.toHaveBeenCalled();

      orders.findOne.mockResolvedValueOnce(null);
      orders.count.mockResolvedValue(10);
      await expect(service.checkout('u1', 100_000)).rejects.toBeInstanceOf(
        HttpException,
      );
      expect(orders.query).not.toHaveBeenCalled();
    });

    it('cancels the order when PayOS link creation fails', async () => {
      gateway.createLink.mockRejectedValue(new Error('payos: 500'));
      await expect(service.checkout('u1', 100_000)).rejects.toBeInstanceOf(
        BadGatewayException,
      );
      expect(orders.update).toHaveBeenCalledWith('o-new', {
        status: 'cancelled',
      });
    });
  });

  describe('fulfill', () => {
    const row = (over: Record<string, unknown> = {}) => ({
      id: 'o1',
      user_id: 'u1',
      amount_vnd: 100_000,
      status: 'pending',
      ...over,
    });

    it('credits the expected amount and marks the order paid exactly once', async () => {
      tx.query
        .mockResolvedValueOnce([row()])
        .mockResolvedValueOnce([{ email: 'an@example.com' }])
        .mockResolvedValueOnce([]);

      await expect(service.fulfill(100001, 150_000, 'FT1')).resolves.toBe(
        'paid',
      );
      expect(tx.query.mock.calls[0][0]).toMatch(
        /FROM wallet_topup_orders[\s\S]*FOR UPDATE/,
      );
      expect(wallet.creditTopup).toHaveBeenCalledWith(tx, 'u1', 100_000, 'o1');
      expect(tx.query.mock.calls[2][0]).toContain(
        "SET status = 'paid', paid_at = now()",
      );
      expect(tx.query.mock.calls[2][1]).toEqual(['o1', 'FT1']);
      await new Promise((resolve) => setImmediate(resolve));
      expect(mail.send.mock.calls[0][0].subject).toBe(
        'Your Chippi wallet has been credited',
      );

      tx.query.mockReset().mockResolvedValueOnce([row({ status: 'paid' })]);
      await expect(service.fulfill(100001, 100_000, 'FT1')).resolves.toBe(
        'already_paid',
      );
      expect(wallet.creditTopup).toHaveBeenCalledTimes(1);
    });

    it('does nothing for unknown orders and underpayments', async () => {
      tx.query.mockResolvedValueOnce([]);
      await expect(service.fulfill(123, 100_000, null)).resolves.toBe(
        'unknown',
      );
      tx.query.mockResolvedValueOnce([row()]);
      await expect(service.fulfill(100001, 99_999, null)).resolves.toBe(
        'underpaid',
      );
      expect(wallet.creditTopup).not.toHaveBeenCalled();
    });

    it('records payment for a deleted account without crediting funds', async () => {
      tx.query.mockResolvedValueOnce([row({ user_id: null })]);
      await expect(service.fulfill(100001, 100_000, null)).resolves.toBe(
        'paid',
      );
      expect(wallet.creditTopup).not.toHaveBeenCalled();
      expect(tx.query.mock.calls[1][0]).toContain('UPDATE wallet_topup_orders');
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
      await expect(service.handleWebhook({})).resolves.toBe('ignored');
      expect(orders.manager.transaction).not.toHaveBeenCalled();
    });

    it('reconciles a pending order with PayOS', async () => {
      orders.findOne
        .mockResolvedValueOnce(order())
        .mockResolvedValueOnce(order({ status: 'paid', paidAt: new Date() }));
      gateway.getStatus.mockResolvedValue({
        status: 'paid',
        amountPaid: 100_000,
        reference: 'FT9',
      });
      const fulfill = jest.spyOn(service, 'fulfill').mockResolvedValue('paid');
      const view = await service.order('u1', 100001);
      expect(fulfill).toHaveBeenCalledWith(100001, 100_000, 'FT9');
      expect(view).toMatchObject({ status: 'paid', checkout_url: null });
    });

    it('only shows the owner their orders', async () => {
      await expect(service.order('u2', 100001)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(orders.findOne).toHaveBeenCalledWith({
        where: { orderCode: 100001, userId: 'u2' },
      });
    });

    it('renders a lapsed pending link as expired', async () => {
      gateway.enabled = false;
      orders.findOne.mockResolvedValueOnce(
        order({ linkExpiresAt: new Date(Date.now() - 1000) }),
      );
      await expect(service.order('u1', 100001)).resolves.toMatchObject({
        status: 'expired',
        checkout_url: null,
      });
    });
  });
});
