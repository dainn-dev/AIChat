import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { PosthogService } from '../../observability/posthog.service';
import { UsageService } from '../../usage/usage.service';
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

  it('records spend for the user and never fails the call', async () => {
    const recordSpend = jest.fn().mockRejectedValue(new Error('db down'));
    const usage = { recordSpend } as unknown as UsageService;
    const moduleRef = { get: jest.fn().mockReturnValue(usage) };
    const logger = new AiRequestLogger(
      posthog,
      config({ fast: [1, 1] }),
      moduleRef as unknown as ModuleRef,
    );

    await expect(logger.record(rec())).resolves.toBeUndefined();
    expect(recordSpend).toHaveBeenCalledWith('u1', 1500);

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
