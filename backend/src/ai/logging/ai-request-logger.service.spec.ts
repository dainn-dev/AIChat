import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { PosthogService } from '../../observability/posthog.service';
import { UsageService } from '../../usage/usage.service';
import { AiRequestType, AiSource } from '../enums/source.enum';
import { AiRequestLogger, AiRequestRecord } from './ai-request-logger.service';

describe('AiRequestLogger', () => {
  let query: jest.Mock;
  let recordSpend: jest.Mock;
  let capture: jest.Mock;
  let logger: AiRequestLogger;

  const config = {
    getOrThrow: () => ({
      pricing: {
        default: { inputUsdPer1M: 0.15, outputUsdPer1M: 0.6 },
        models: [],
      },
    }),
  } as unknown as ConfigService;

  const make = (dataSource?: DataSource) =>
    new AiRequestLogger(
      { capture } as unknown as PosthogService,
      { recordSpend } as unknown as UsageService,
      config,
      dataSource,
    );

  const RECORD: AiRequestRecord = {
    userId: 'user-1',
    conversationId: 'conv-1',
    type: AiRequestType.Reply,
    source: AiSource.Keyboard,
    provider: 'openai',
    model: 'gpt-4o-mini-2024-07-18',
    tokensIn: 1000,
    tokensOut: 500,
    latencyMs: 820,
    status: 'ok',
  };

  beforeEach(() => {
    query = jest.fn().mockResolvedValue([]);
    recordSpend = jest.fn().mockResolvedValue(undefined);
    capture = jest.fn();
    logger = make({ query } as unknown as DataSource);
  });

  it('persists a metadata-only ai_requests row with the estimated cost', async () => {
    await logger.record(RECORD);

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('INSERT INTO ai_requests');
    expect(sql).not.toMatch(/payload/);
    expect(params).toEqual([
      'user-1',
      'conv-1',
      'reply',
      'keyboard',
      'openai',
      'gpt-4o-mini-2024-07-18',
      1000,
      500,
      820,
      'ok',
      null,
      450, // 1000 * 0.15 + 500 * 0.6
    ]);
  });

  it('adds the cost to the user spend counter', async () => {
    await logger.record(RECORD);
    expect(recordSpend).toHaveBeenCalledWith('user-1', 450);
    expect(capture).toHaveBeenCalledWith(
      'user-1',
      'ai_request',
      expect.objectContaining({ cost_micro_usd: 450 }),
    );
  });

  it('records a row but no spend for a zero-cost call (stub, failed call)', async () => {
    await logger.record({ ...RECORD, provider: 'stub' });
    await logger.record({
      ...RECORD,
      tokensIn: 0,
      tokensOut: 0,
      status: 'error',
    });

    expect(query).toHaveBeenCalledTimes(2);
    expect(recordSpend).not.toHaveBeenCalled();
  });

  it('skips persistence and spend when there is no user', async () => {
    await logger.record({ ...RECORD, userId: undefined });
    expect(query).not.toHaveBeenCalled();
    expect(recordSpend).not.toHaveBeenCalled();
    expect(capture).toHaveBeenCalledWith(
      'anonymous',
      'ai_request',
      expect.anything(),
    );
  });

  it('never throws when the database or the spend counter fails', async () => {
    query.mockRejectedValue(new Error('db down'));
    recordSpend.mockRejectedValue(new Error('db down'));
    await expect(logger.record(RECORD)).resolves.toBeUndefined();
  });

  it('still records spend with no database wired (DB-less module)', async () => {
    await make(undefined).record(RECORD);
    expect(recordSpend).toHaveBeenCalledWith('user-1', 450);
  });
});
