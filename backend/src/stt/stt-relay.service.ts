import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import WebSocket, { RawData } from 'ws';
import { AccessTokenService } from '../auth/access-token.service';
import { AuthenticatedUser } from '../auth/jwt-payload';
import { SttConfig } from '../config/configuration';
import { LiveService } from '../live/live.service';
import { InsufficientBalanceException } from '../wallet/exceptions/insufficient-balance.exception';
import { UsageService } from '../usage/usage.service';
import { speechCharge, Sku } from '../wallet/price-book';
import { SttStartDto } from './dto/stt-start.dto';
import { SttMeter } from './stt-meter';
import { SttClose, SttServerEvent } from './stt-protocol';
import {
  SttStreamConfig,
  SttUpstream,
  SttUpstreamFactory,
  within,
} from './upstream/stt-upstream';

export const STT_UPSTREAM_FACTORY = Symbol('STT_UPSTREAM_FACTORY');

const START_TIMEOUT_MS = 5000;
const TRANSLATE_WAIT_MS = 8000;

/**
 * Speech-to-text relay (`/v1/stt/stream`). One instance serves every socket;
 * each connection runs one {@link SttSession}. The provider key, URL and
 * model stay on the server: clients speak the relay protocol only.
 */
@Injectable()
export class SttRelayService {
  private readonly logger = new Logger(SttRelayService.name);
  /** Open streams per user (this instance). */
  private readonly active = new Map<string, number>();
  private readonly sessions = new Set<SttSession>();

  constructor(
    private readonly accessTokens: AccessTokenService,
    private readonly config: ConfigService,
    private readonly usage: UsageService,
    private readonly live: LiveService,
    @Inject(STT_UPSTREAM_FACTORY)
    private readonly upstreams: SttUpstreamFactory,
  ) {}

  handle(socket: WebSocket): void {
    const session = new SttSession(socket, this);
    this.sessions.add(session);
    socket.once('close', () => this.sessions.delete(session));
  }

  /** Closes every stream (shutdown), refunding unused seconds. */
  async closeAll(): Promise<void> {
    await Promise.allSettled([...this.sessions].map((s) => s.shutdown()));
  }

  // ── used by SttSession ────────────────────────────────────

  async authenticate(dto: SttStartDto): Promise<AuthenticatedUser | null> {
    return this.accessTokens.authenticate(dto.token);
  }

  acquire(userId: string): boolean {
    const max = this.config.getOrThrow<SttConfig>('stt').maxStreamsPerUser;
    const n = this.active.get(userId) ?? 0;
    if (n >= max) return false;
    this.active.set(userId, n + 1);
    return true;
  }

  releaseSlot(userId: string): void {
    const n = (this.active.get(userId) ?? 1) - 1;
    if (n > 0) this.active.set(userId, n);
    else this.active.delete(userId);
  }

  meter(user: AuthenticatedUser, cfg: SttStreamConfig): SttMeter {
    const sku =
      cfg.mode === 'transcribe' ? Sku.SpeechTranscribe : Sku.SpeechTranslate;
    const config = this.config.getOrThrow<SttConfig>('stt');
    return new SttMeter(this.usage, user.sub, user.tier, {
      sessionMeter: this.usage,
      chargeForSeconds: (seconds) => speechCharge(seconds, sku),
      audioProvider:
        config.provider === 'soniox'
          ? { provider: 'soniox', model: config.sonioxModel }
          : config.provider === 'deepgram'
            ? { provider: 'deepgram', model: config.deepgramModel }
            : undefined,
      priceVersion: this.usage.getPriceVersion(sku),
    });
  }

  upstream(...args: Parameters<SttUpstreamFactory>): SttUpstream {
    return this.upstreams(...args);
  }

  translate(
    user: AuthenticatedUser,
    cfg: SttStreamConfig,
    text: string,
  ): Promise<string> {
    if (cfg.mode === 'transcribe') return Promise.resolve('');
    return this.live
      .translate(user, {
        text: text.slice(0, 2000),
        from: cfg.from,
        to: cfg.to,
        two_way: cfg.twoWay,
        terms: cfg.translationTerms,
      })
      .then((r) => r.text);
  }

  log(message: string, err?: unknown): void {
    this.logger.warn(
      message +
        (err ? `: ${err instanceof Error ? err.message : String(err)}` : ''),
    );
  }
}

/** One relay connection: start → audio ↔ results → stop / close. */
export class SttSession {
  private state: 'waiting' | 'starting' | 'streaming' | 'stopping' | 'closed' =
    'waiting';
  private user?: AuthenticatedUser;
  private cfg?: SttStreamConfig;
  private meter?: SttMeter;
  private upstream?: SttUpstream;
  private slot = false;
  private ref = 0;
  /** Relay-side translations, delivered in utterance order. */
  private tail: Promise<void> = Promise.resolve();
  private balanceErrorSent = false;
  private readonly startTimer: NodeJS.Timeout;

  constructor(
    private readonly socket: WebSocket,
    private readonly relay: SttRelayService,
  ) {
    this.startTimer = setTimeout(
      () =>
        this.fail(
          SttClose.StartTimeout,
          'START_TIMEOUT',
          'Send the start message first.',
        ),
      START_TIMEOUT_MS,
    );
    socket.on(
      'message',
      (data, isBinary) => void this.onMessage(data, isBinary),
    );
    socket.on('close', () => void this.cleanup());
    socket.on('error', () => void this.cleanup());
  }

  private async onMessage(data: RawData, isBinary: boolean): Promise<void> {
    if (isBinary) {
      if (this.state !== 'streaming') {
        if (this.state === 'waiting') {
          this.fail(
            SttClose.BadRequest,
            'BAD_REQUEST',
            'Send the start message before audio.',
          );
        }
        return;
      }
      const pcm = Array.isArray(data)
        ? Buffer.concat(data)
        : Buffer.from(data as Buffer);
      if (!this.meter!.add(pcm.length)) {
        this.send(
          this.meter!.failedUnavailable ? unavailableError() : balanceError(),
        );
        await this.stop();
        return;
      }
      this.upstream!.send(pcm);
      return;
    }
    let msg: { type?: unknown };
    try {
      msg = JSON.parse(String(data)) as { type?: unknown };
    } catch {
      return this.fail(
        SttClose.BadRequest,
        'BAD_REQUEST',
        'Messages must be JSON.',
      );
    }
    if (msg.type === 'start' && this.state === 'waiting')
      return this.start(msg);
    if (msg.type === 'stop') return this.stop();
    if (msg.type === 'keepalive') return;
    if (this.state === 'waiting') {
      this.fail(
        SttClose.BadRequest,
        'BAD_REQUEST',
        'Send the start message first.',
      );
    }
  }

  private async start(raw: unknown): Promise<void> {
    this.state = 'starting';
    clearTimeout(this.startTimer);
    const dto = plainToInstance(SttStartDto, raw);
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    if (errors.length) {
      const fields = errors.map((e) => e.property).join(', ');
      return this.fail(
        SttClose.BadRequest,
        'BAD_REQUEST',
        `Invalid start message: ${fields}.`,
      );
    }
    let user: AuthenticatedUser | null;
    try {
      user = await this.relay.authenticate(dto);
    } catch (err) {
      this.relay.log('Speech session authentication failed', err);
      return this.fail(SttClose.Unavailable, 'STT_UNAVAILABLE', unavailable);
    }
    if (!user) {
      return this.fail(
        SttClose.Unauthorized,
        'UNAUTHORIZED',
        'Invalid or expired access token.',
      );
    }
    // Each await may outlive the socket: cleanup has then already run, so
    // whatever is taken after it must be given back here.
    if (this.isClosed()) return;
    if (!this.relay.acquire(user.sub)) {
      return this.fail(
        SttClose.TooManyStreams,
        'TOO_MANY_STREAMS',
        'Too many open speech streams.',
      );
    }
    this.user = user;
    this.slot = true;
    this.cfg = {
      from: dto.from,
      to: dto.to,
      twoWay: dto.two_way ?? false,
      mode: dto.mode ?? (dto.to ? 'translate' : 'transcribe'),
      terms: dto.terms ?? [],
      translationTerms: dto.translation_terms ?? [],
      endpointDelayMs: dto.endpoint_delay_ms ?? 2000,
    };

    const meter = this.relay.meter(user, this.cfg);
    let remaining: null;
    try {
      remaining = await meter.start();
    } catch (err) {
      if (err instanceof InsufficientBalanceException) {
        return this.fail(
          SttClose.InsufficientBalance,
          'INSUFFICIENT_BALANCE',
          balanceError().message,
        );
      }
      this.relay.log('speech wallet reservation failed', err);
      return this.fail(SttClose.Unavailable, 'STT_UNAVAILABLE', unavailable);
    }
    if (this.isClosed()) {
      // Cleanup already freed the slot but never saw this meter.
      await meter.settle();
      return;
    }
    this.meter = meter;

    const upstream = this.relay.upstream(this.cfg, {
      original: (text, meta) => this.original(text, meta),
      translation: (text) => this.send({ type: 'translation', text }),
      provisional: (text) => this.send({ type: 'provisional', text }),
      endpoint: () => this.send({ type: 'endpoint' }),
      failed: (detail) => {
        if (this.state !== 'streaming') return;
        this.relay.log('speech provider closed', detail);
        this.fail(SttClose.Unavailable, 'STT_UNAVAILABLE', unavailable);
      },
    });
    this.upstream = upstream;
    try {
      await upstream.open();
    } catch (err) {
      this.relay.log('speech provider refused the stream', err);
      return this.fail(SttClose.Unavailable, 'STT_UNAVAILABLE', unavailable);
    }
    if (this.isClosed()) {
      upstream.close();
      return;
    }
    this.state = 'streaming';
    this.send({
      type: 'ready',
      remaining_seconds: remaining,
      translation_mode: upstream.translates ? 'running' : 'by_ref',
    });
  }

  private original(
    text: string,
    meta: { language: string | null; speaker: string | null },
  ): void {
    const ref = ++this.ref;
    this.send({ type: 'original', ref, text, ...meta });
    if (
      this.upstream?.translates ||
      this.cfg?.mode === 'transcribe' ||
      !text.trim()
    )
      return;
    const job = this.meter!.runInSession(() =>
      this.relay.translate(this.user!, this.cfg!, text),
    ).then(
      (t) => ({ t }),
      (err: unknown) => ({ err }),
    );
    this.tail = this.tail
      .then(() => job)
      .then((r) => {
        if ('t' in r) return this.send({ type: 'translation', ref, text: r.t });
        const insufficient = r.err instanceof InsufficientBalanceException;
        if (!insufficient) this.relay.log('subtitle translation failed', r.err);
        this.send({
          type: 'translation',
          ref,
          text: '',
          error: insufficient ? 'INSUFFICIENT_BALANCE' : 'TRANSLATION_FAILED',
        });
        if (insufficient && !this.balanceErrorSent) {
          this.balanceErrorSent = true;
          this.send(balanceError());
        }
      });
  }

  /** Client asked to stop (or the quota ran out): flush, then close. */
  private async stop(): Promise<void> {
    if (this.state !== 'streaming') {
      if (this.state === 'waiting') this.close(SttClose.Done);
      return;
    }
    this.state = 'stopping';
    await this.upstream!.finish().catch(() => undefined);
    await within(this.tail, TRANSLATE_WAIT_MS);
    this.send({
      type: 'done',
      used_seconds: Math.ceil(this.meter!.usedSeconds),
    });
    this.close(SttClose.Done);
  }

  /** Server shutdown. */
  async shutdown(): Promise<void> {
    if (this.state !== 'closed') {
      this.send({
        type: 'error',
        code: 'SERVER_SHUTDOWN',
        message: 'The server is restarting. Reconnect.',
      });
      this.close(SttClose.ServerShutdown);
    }
    await this.cleanup();
  }

  private fail(code: number, errorCode: string, message: string): void {
    this.send({ type: 'error', code: errorCode, message });
    this.close(code);
  }

  private send(event: SttServerEvent): void {
    if (this.socket.readyState === WebSocket.OPEN)
      this.socket.send(JSON.stringify(event));
  }

  private close(code: number): void {
    if (
      this.socket.readyState === WebSocket.OPEN ||
      this.socket.readyState === WebSocket.CONNECTING
    ) {
      this.socket.close(code);
    }
    void this.cleanup();
  }

  private isClosed(): boolean {
    return this.socket.readyState !== WebSocket.OPEN;
  }

  private cleanupDone?: Promise<void>;

  /** Once: close the provider, refund unused seconds, free the slot. */
  private cleanup(): Promise<void> {
    this.cleanupDone ??= (async () => {
      this.state = 'closed';
      clearTimeout(this.startTimer);
      this.upstream?.close();
      if (this.slot && this.user) {
        this.slot = false;
        this.relay.releaseSlot(this.user.sub);
      }
      await this.meter
        ?.settle()
        .catch((err: unknown) => this.relay.log('speech refund failed', err));
    })();
    return this.cleanupDone;
  }
}

const unavailable =
  'Speech recognition is temporarily unavailable. Reconnect to retry.';

const balanceError = (): Extract<SttServerEvent, { type: 'error' }> => ({
  type: 'error',
  code: 'INSUFFICIENT_BALANCE',
  message: 'Your wallet balance is too low. Add funds to continue.',
});

const unavailableError = (): Extract<SttServerEvent, { type: 'error' }> => ({
  type: 'error',
  code: 'STT_UNAVAILABLE',
  message: unavailable,
});
