import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { Repository } from 'typeorm';
import { PosthogService } from '../../observability/posthog.service';
import { UsageService } from '../../usage/usage.service';
import { UsageContext } from '../../usage/usage-context';
import { AiRequest } from '../entities/ai-request.entity';
import { AiRequestType, AiSource } from '../enums/source.enum';
import { AiRequestLogger, AiRequestRecord } from './ai-request-logger.service';

describe('AiRequestLogger spend', () => {
  const posthog = { capture: jest.fn() } as unknown as PosthogService;
  const config = (prices: Record<string, [number, number]>) =>
    ({ get: () => ({ prices }) }) as unknown as ConfigService;
  const rec = (over: Partial<AiRequestRecord> = {}): AiRequestRecord => ({
    userId: 'u1',
    type: AiRequestType.Translate,
    source: AiSource.Extension,
    provider: 'p',
    model: 'fast',
    tokensIn: 1000,
    tokensOut: 500,
    latencyMs: 10,
    status: 'ok',
    ...over,
  });

  it('prices a call in micro-USD by model, then by default', () => {
    const logger = new AiRequestLogger(
      posthog,
      config({ fast: [0.1, 0.4], default: [1, 2] }),
    );
    expect(logger.costMicroUsd(rec())).toBe(1000 * 0.1 + 500 * 0.4);
    expect(logger.costMicroUsd(rec({ model: 'other' }))).toBe(1000 + 1000);
    expect(new AiRequestLogger(posthog).costMicroUsd(rec())).toBe(0);
  });

  it('persists exactly one metadata-only row per provider call', async () => {
    const insert = jest.fn().mockResolvedValue(undefined);
    const requests = { insert } as unknown as Repository<AiRequest>;
    const logger = new AiRequestLogger(
      posthog,
      config({ fast: [0.1, 0.4] }),
      undefined,
      requests,
    );

    await logger.record(rec());

    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u1',
        usageEventId: null,
        type: AiRequestType.Translate,
        source: AiSource.Extension,
        provider: 'p',
        model: 'fast',
        tokensIn: 1000,
        tokensOut: 500,
        latencyMs: 10,
        status: 'ok',
        costMicroUsd: '300',
      }),
    );
    const inserted = insert.mock.calls[0][0] as Record<string, unknown>;
    expect(inserted).not.toHaveProperty('requestPayload');
    expect(inserted).not.toHaveProperty('responsePayload');
  });

  it('links provider rows to the active async-local usage event', async () => {
    const insert = jest.fn().mockResolvedValue(undefined);
    const context = new UsageContext();
    const logger = new AiRequestLogger(
      posthog,
      config({}),
      undefined,
      { insert } as unknown as Repository<AiRequest>,
      context,
    );
    await context.run(
      '11111111-1111-4111-8111-111111111111',
      () => logger.record(rec()),
      'v2',
    );
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        usageEventId: '11111111-1111-4111-8111-111111111111',
      }),
    );
  });

  it('never fails the AI call when audit persistence fails', async () => {
    const requests = {
      insert: jest.fn().mockRejectedValue(new Error('db down')),
    } as unknown as Repository<AiRequest>;
    const logger = new AiRequestLogger(
      posthog,
      config({}),
      undefined,
      requests,
    );
    await expect(logger.record(rec())).resolves.toBeUndefined();
  });

  it('records spend for the user and never fails the call', async () => {
    const recordSpend = jest.fn().mockRejectedValue(new Error('db down'));
    const recordProviderUsage = jest.fn().mockResolvedValue(undefined);
    const providerCostMicroUsd = jest.fn(
      (
        _provider: string,
        model: string,
        _input: number,
        _output: number,
        version?: string,
      ) =>
        Promise.resolve(
          model === 'unpriced' ? 0 : version === 'v2' ? 2000 : 1500,
        ),
    );
    const usage = {
      recordSpend,
      recordProviderUsage,
      providerCostMicroUsd,
    } as unknown as UsageService;
    const moduleRef = { get: jest.fn().mockReturnValue(usage) };
    const context = new UsageContext();
    const logger = new AiRequestLogger(
      posthog,
      config({ fast: [1, 1] }),
      moduleRef as unknown as ModuleRef,
      undefined,
      context,
    );

    await expect(
      context.run(
        '11111111-1111-4111-8111-111111111111',
        () => logger.record(rec()),
        'v2',
      ),
    ).resolves.toBeUndefined();
    expect(recordSpend).toHaveBeenCalledWith('u1', 2000);
    expect(providerCostMicroUsd).toHaveBeenCalledWith(
      'p',
      'fast',
      1000,
      500,
      'v2',
    );
    expect(recordProviderUsage).toHaveBeenCalledWith({
      tokensIn: 1000,
      tokensOut: 500,
      costMicroUsd: 2000,
      provider: 'p',
      model: 'fast',
      errorCode: undefined,
    });

    recordSpend.mockClear();
    await logger.record(rec({ userId: undefined }));
    await logger.record(rec({ model: 'unpriced' }));
    expect(recordSpend).not.toHaveBeenCalled();
  });

  it('skips spend when no UsageService is in the app (DB-less hosts)', async () => {
    const moduleRef = {
      get: jest.fn(() => {
        throw new Error('not found');
      }),
    };
    const logger = new AiRequestLogger(
      posthog,
      config({ fast: [1, 1] }),
      moduleRef as unknown as ModuleRef,
    );
    await expect(logger.record(rec())).resolves.toBeUndefined();
    await logger.record(rec());
    expect(moduleRef.get).toHaveBeenCalledTimes(1);
  });
});
