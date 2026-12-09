import {
  TestAccessTokenModule,
  TEST_SESSION_ID,
  TEST_USER_ID,
} from './support/test-access-token.module';
import { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { AddressInfo } from 'net';
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import configuration, { AuthConfig } from '../src/config/configuration';
import { LiveService } from '../src/live/live.service';
import { UsageService } from '../src/usage/usage.service';
import { Charge } from '../src/wallet/price-book';
import { InsufficientBalanceException } from '../src/wallet/exceptions/insufficient-balance.exception';
import { UsageMetric } from '../src/usage/usage.constants';
import { SttGateway } from '../src/stt/stt.gateway';
import {
  STT_UPSTREAM_FACTORY,
  SttRelayService,
} from '../src/stt/stt-relay.service';
import { StubUpstream } from '../src/stt/upstream/stub.upstream';
import {
  BYTES_PER_SECOND,
  SttUpstreamFactory,
} from '../src/stt/upstream/stt-upstream';

/**
 * Speech relay over a real socket (`/v1/stt/stream`), NO database: real
 * gateway, relay and meter over the stub provider; usage counters and the
 * subtitle translation are in-memory mocks. Contract: docs/extension-api.md.
 */
describe('STT relay (e2e, no DB)', () => {
  let app: INestApplication;
  let url: string;
  let token: string;
  const priceVnd = 3; // speech.translate
  const state = { used: 0, balanceVnd: 3_600 };

  const sessions = new Map<string, { held: number; audioMs: number }>();
  const usage = {
    getPriceVersion: jest.fn(async () => 'test-version'),
    createSessionHold: jest.fn(
      async (id: string, tier: string, charge: Charge) => {
        await usage.reserve(id, tier, charge);
        const event = randomUUID();
        sessions.set(event, { held: charge.units, audioMs: 0 });
        return event;
      },
    ),
    increaseSessionHold: jest.fn(
      async (event: string, id: string, tier: string, charge: Charge) => {
        await usage.reserve(id, tier, charge);
        sessions.get(event)!.held += charge.units;
      },
    ),
    recordSessionAudio: jest.fn(async (event: string, ms: number) => {
      sessions.get(event)!.audioMs = ms;
    }),
    settleSession: jest.fn(async (event: string) => {
      const session = sessions.get(event)!;
      const unused = session.held - Math.ceil(session.audioMs / 1000);
      state.used -= unused;
      state.balanceVnd += unused * priceVnd;
      sessions.delete(event);
    }),
    runInSession: jest.fn((...args: unknown[]) =>
      (args[5] as () => Promise<unknown>)(),
    ),
    reserve: jest.fn(async (_u: string, _t: string, charge: Charge) => {
      if (state.balanceVnd < charge.vnd) {
        throw new InsufficientBalanceException({
          metric: charge.metric,
          units: charge.units,
          requiredVnd: charge.vnd,
          balanceVnd: state.balanceVnd,
        });
      }
      state.balanceVnd -= charge.vnd;
      state.used += charge.units;
    }),
    release: jest.fn(async (_u: string, charge: Charge) => {
      state.balanceVnd += charge.vnd;
      state.used -= charge.units;
    }),
    getUsageSummary: jest.fn(async () => ({
      wallet: { currency: 'VND', balance_vnd: state.balanceVnd },
      metrics: {
        stt_seconds: {
          used: state.used,
          limit: null,
          period: 'month',
        },
      },
    })),
    recordSpend: jest.fn(),
  };
  const live = { translate: jest.fn() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
        JwtModule.register({ global: true }),
        TestAccessTokenModule,
      ],
      providers: [
        SttRelayService,
        SttGateway,
        {
          provide: STT_UPSTREAM_FACTORY,
          useValue: ((cfg, events) =>
            new StubUpstream(cfg, events)) satisfies SttUpstreamFactory,
        },
        { provide: UsageService, useValue: usage },
        { provide: LiveService, useValue: live },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.enableShutdownHooks();
    await app.listen(0);
    url = `ws://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/v1/stt/stream`;
    const { jwtAccessSecret } = app
      .get(ConfigService)
      .getOrThrow<AuthConfig>('auth');
    token = await app.get(JwtService).signAsync(
      {
        sub: TEST_USER_ID,
        sid: TEST_SESSION_ID,
        email: 'a@b.com',
        tier: 'free',
      },
      { secret: jwtAccessSecret, expiresIn: '5m' },
    );
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    state.used = 0;
    state.balanceVnd = 3_600;
    live.translate.mockReset();
    live.translate.mockImplementation(
      async (_u: unknown, dto: { text: string }) => ({
        text: `(vi) ${dto.text}`,
      }),
    );
  });

  /** Opens a socket and collects every event until it closes. */
  async function connect() {
    const ws = new WebSocket(url);
    const events: Record<string, unknown>[] = [];
    const closed = new Promise<number>((r) =>
      ws.on('close', (code) => r(code)),
    );
    ws.on('message', (d) => events.push(JSON.parse(String(d))));
    await new Promise((r, j) => {
      ws.once('open', r);
      ws.once('error', j);
    });
    const next = async (type: string) => {
      for (let i = 0; i < 200; i++) {
        const ev = events.find((e) => e.type === type);
        if (ev) return ev;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`no ${type} event; got ${JSON.stringify(events)}`);
    };
    return { ws, events, closed, next };
  }
  const start = (extra: object = {}) =>
    JSON.stringify({ type: 'start', token, from: 'en', to: 'vi', ...extra });
  const audio = (s: number) => Buffer.alloc(Math.round(s * BYTES_PER_SECOND));

  it('transcribes, translates in order, then refunds unused seconds on stop', async () => {
    const c = await connect();
    c.ws.send(
      start({
        terms: ['Kafka'],
        translation_terms: [{ source: 'deploy', target: 'triển khai' }],
      }),
    );
    expect(await c.next('ready')).toEqual({
      type: 'ready',
      remaining_seconds: null,
      translation_mode: 'by_ref',
    });
    expect(state.used).toBe(15);
    expect(state.balanceVnd).toBe(3_555); // one 15 s block × 3₫

    c.ws.send(audio(2));
    c.ws.send(JSON.stringify({ type: 'keepalive' }));
    c.ws.send(JSON.stringify({ type: 'stop' }));
    expect(await c.closed).toBe(1000);

    const kinds = c.events.map((e) => e.type);
    expect(kinds.slice(-1)).toEqual(['done']);
    expect(c.events.filter((e) => e.type === 'original')).toEqual([
      {
        type: 'original',
        ref: 1,
        text: 'speech 1',
        language: 'en',
        speaker: null,
      },
      {
        type: 'original',
        ref: 2,
        text: 'speech 2',
        language: 'en',
        speaker: null,
      },
    ]);
    expect(c.events.filter((e) => e.type === 'translation')).toEqual([
      { type: 'translation', ref: 1, text: '(vi) speech 1' },
      { type: 'translation', ref: 2, text: '(vi) speech 2' },
    ]);
    expect(c.events.at(-1)).toEqual({ type: 'done', used_seconds: 2 });
    expect(live.translate.mock.calls[0][1]).toMatchObject({
      from: 'en',
      to: 'vi',
      terms: [{ source: 'deploy', target: 'triển khai' }],
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(state.used).toBe(2);
    expect(state.balanceVnd).toBe(3_594); // 2 s × 3₫
  });

  it('refuses a bad token, a bad start and audio before start', async () => {
    let c = await connect();
    c.ws.send(start({ token: 'nope' }));
    expect(await c.closed).toBe(4001);
    expect(c.events[0]).toMatchObject({ type: 'error', code: 'UNAUTHORIZED' });

    c = await connect();
    c.ws.send(start({ to: 'Vietnamese', api_key: 'sk-x' }));
    expect(await c.closed).toBe(4000);
    expect(c.events[0]).toMatchObject({ type: 'error', code: 'BAD_REQUEST' });

    c = await connect();
    c.ws.send(audio(0.1));
    expect(await c.closed).toBe(4000);
  });

  it('refuses to start when the wallet cannot afford one second', async () => {
    state.balanceVnd = priceVnd - 1;
    const c = await connect();
    c.ws.send(start());
    expect(await c.closed).toBe(4402);
    expect(c.events[0]).toMatchObject({
      type: 'error',
      code: 'INSUFFICIENT_BALANCE',
    });
    expect(state.used).toBe(0);
  });

  it('uses a final affordable block and stops before forwarding unpaid audio', async () => {
    state.balanceVnd = 3 * priceVnd;
    const c = await connect();
    c.ws.send(start());
    expect(await c.next('ready')).toMatchObject({ remaining_seconds: null });
    expect(state.used).toBe(3);
    for (let i = 0; i < 5; i++) c.ws.send(audio(1));
    expect(await c.closed).toBe(1000);
    expect(c.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'error',
          code: 'INSUFFICIENT_BALANCE',
        }),
      ]),
    );
    expect(c.events.at(-1)).toMatchObject({ type: 'done', used_seconds: 3 });
    expect(state.used).toBe(3);
    expect(state.balanceVnd).toBe(0);
  });

  it('allows two streams per user (tab and mic), not three', async () => {
    const a = await connect();
    const b = await connect();
    a.ws.send(start());
    b.ws.send(start());
    await a.next('ready');
    await b.next('ready');
    const c = await connect();
    c.ws.send(start());
    expect(await c.closed).toBe(4009);

    a.ws.close();
    await a.closed;
    await new Promise((r) => setTimeout(r, 20));
    const d = await connect();
    d.ws.send(start());
    await d.next('ready');
    b.ws.close();
    d.ws.close();
    await Promise.all([b.closed, d.closed]);
    await new Promise((r) => setTimeout(r, 20));
    expect(state.used).toBe(0);
  });

  it('marks wallet-unfunded subtitle translations and says so once', async () => {
    live.translate.mockRejectedValue(
      new InsufficientBalanceException({
        metric: UsageMetric.Assist,
        units: 1,
        requiredVnd: 50,
        balanceVnd: 0,
      }),
    );
    const c = await connect();
    c.ws.send(start());
    await c.next('ready');
    c.ws.send(audio(2));
    c.ws.send(JSON.stringify({ type: 'stop' }));
    await c.closed;
    expect(c.events.filter((e) => e.type === 'translation')).toEqual([
      { type: 'translation', ref: 1, text: '', error: 'INSUFFICIENT_BALANCE' },
      { type: 'translation', ref: 2, text: '', error: 'INSUFFICIENT_BALANCE' },
    ]);
    expect(
      c.events.filter((e) => e.code === 'INSUFFICIENT_BALANCE'),
    ).toHaveLength(1);
  });

  it('times out a socket that never starts', async () => {
    jest.useFakeTimers({
      doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'],
    });
    try {
      const c = await connect();
      jest.advanceTimersByTime(5001);
      jest.useRealTimers();
      expect(await c.closed).toBe(4008);
    } finally {
      jest.useRealTimers();
    }
  });

  it('ignores other upgrade paths', async () => {
    const ws = new WebSocket(url.replace('/v1/stt/stream', '/other'));
    const err = await new Promise((r) => {
      ws.once('error', r);
      ws.once('open', () => r(null));
    });
    expect(err).not.toBeNull();
  });
});
