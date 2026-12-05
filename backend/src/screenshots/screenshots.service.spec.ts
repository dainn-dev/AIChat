import { BadRequestException, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AiPipelineService } from '../ai/pipeline/ai-pipeline.service';
import { AiSource, MessageSender } from '../ai/enums/source.enum';
import { Tier } from '../common/tiers';
import { UsageMetric } from '../usage/usage.constants';
import { UsageService } from '../usage/usage.service';
import { requestCharge, Sku } from '../wallet/price-book';
import { CreateScreenshotDto } from './dto/create-screenshot.dto';
import { OcrFailedException } from './exceptions/ocr-failed.exception';
import { ScreenshotsService } from './screenshots.service';
import { MAX_STORED_MESSAGES_PER_CONVERSATION } from '../conversations/message-retention';

const USER = 'user-1';
const USAGE = {
  replies_used: 0,
  replies_limit: 20,
  screenshots_used: 1,
  screenshots_limit: 5,
};

describe('ScreenshotsService', () => {
  let service: ScreenshotsService;
  let usage: jest.Mocked<Pick<UsageService, 'meter' | 'getUsageSummary'>>;
  let pipeline: jest.Mocked<Pick<AiPipelineService, 'analyze'>>;
  let dataSourceQuery: jest.Mock;
  let managerQuery: jest.Mock;

  /** Queue per-call return values for the transaction manager's raw queries. */
  const queueManager = (...results: unknown[]): void => {
    results.forEach((r) => managerQuery.mockResolvedValueOnce(r));
  };

  beforeEach(() => {
    managerQuery = jest.fn();
    dataSourceQuery = jest.fn();

    const manager = { query: managerQuery } as unknown as EntityManager;
    const dataSource = {
      query: dataSourceQuery,
      transaction: jest.fn((cb: (m: EntityManager) => Promise<unknown>) =>
        cb(manager),
      ),
    } as unknown as DataSource;

    usage = {
      meter: jest.fn((request) => request.work() as never),
      getUsageSummary: jest.fn().mockResolvedValue(USAGE),
    };
    pipeline = { analyze: jest.fn() };

    service = new ScreenshotsService(
      dataSource,
      usage as unknown as UsageService,
      pipeline as unknown as AiPipelineService,
    );
  });

  const validDto = (): CreateScreenshotDto => ({
    ocr_text: 'me: hey\nthem: hi',
    extracted_messages: [
      { sender: MessageSender.Me, content: 'hey' },
      { sender: MessageSender.Them, content: 'hi' },
    ],
  });

  describe('ingest', () => {
    it('persists a new conversation, messages, and screenshot, and reports usage (AC-O1)', async () => {
      // createConversation → nextPosition → insertMessages → insertScreenshot
      queueManager([{ id: 'conv-1' }], [{ next: 0 }], [], [{ id: 'shot-1' }]);

      const res = await service.ingest(USER, Tier.Free, validDto());

      expect(res.screenshot_id).toBe('shot-1');
      expect(res.conversation_id).toBe('conv-1');
      expect(res.extracted_messages).toHaveLength(2);
      expect(res.usage).toEqual(USAGE);

      // Upload is free: nothing calls an AI provider.
      expect(usage.meter).not.toHaveBeenCalled();

      // Messages were written with the OCR source.
      const insert = managerQuery.mock.calls.find((c) =>
        String(c[0]).includes('INSERT INTO messages'),
      );
      expect(insert).toBeDefined();
      expect(String(insert![0])).toContain("'ocr'");
    });

    it('creates the conversation with source=ocr by default (Android Phase 0)', async () => {
      queueManager([{ id: 'conv-1' }], [{ next: 0 }], [], [{ id: 'shot-1' }]);
      await service.ingest(USER, Tier.Free, validDto());
      const [sql, params] = managerQuery.mock.calls[0];
      expect(sql).toMatch(/INSERT INTO conversations .*source/s);
      expect(params[3]).toBe('ocr');
    });

    it('creates the conversation with source=share for the Share surface', async () => {
      queueManager([{ id: 'conv-1' }], [{ next: 0 }], [], [{ id: 'shot-1' }]);
      await service.ingest(USER, Tier.Free, validDto(), AiSource.Share);
      expect(managerQuery.mock.calls[0][1][3]).toBe('share');
    });

    it('rejects a blank OCR result without charging (AC-O2)', async () => {
      const dto = { ...validDto(), ocr_text: '   ' };

      await expect(service.ingest(USER, Tier.Free, dto)).rejects.toBeInstanceOf(
        OcrFailedException,
      );
      expect(usage.meter).not.toHaveBeenCalled();
      expect(managerQuery).not.toHaveBeenCalled();
    });

    it('rejects a payload with no extracted messages without charging (AC-O2)', async () => {
      const dto = { ...validDto(), extracted_messages: [] };

      await expect(service.ingest(USER, Tier.Free, dto)).rejects.toBeInstanceOf(
        OcrFailedException,
      );
      expect(usage.meter).not.toHaveBeenCalled();
    });

    it('treats messages with only whitespace content as an OCR failure (AC-O2)', async () => {
      const dto = {
        ...validDto(),
        extracted_messages: [{ sender: MessageSender.Me, content: '   ' }],
      };

      await expect(service.ingest(USER, Tier.Free, dto)).rejects.toBeInstanceOf(
        OcrFailedException,
      );
      expect(usage.meter).not.toHaveBeenCalled();
    });

    it('appends to an owned conversation and 404s on an unowned one', async () => {
      // Ownership check passes, then persist runs.
      dataSourceQuery.mockResolvedValueOnce([{ id: 'conv-9' }]);
      queueManager([{ id: 'conv-9' }], [{ next: 4 }], [], [{ id: 'shot-2' }]);

      const dto = { ...validDto(), conversation_id: 'conv-9' };
      const res = await service.ingest(USER, Tier.Free, dto);
      expect(res.conversation_id).toBe('conv-9');
      // Re-checked and locked inside the transaction before appending.
      expect(managerQuery.mock.calls[0]).toEqual([
        expect.stringMatching(/FROM conversations .*FOR UPDATE/s),
        ['conv-9', USER],
      ]);

      // Unowned conversation → 404, nothing charged.
      dataSourceQuery.mockResolvedValueOnce([]);
      usage.meter.mockClear();
      await expect(
        service.ingest(USER, Tier.Free, {
          ...validDto(),
          conversation_id: 'x',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(usage.meter).not.toHaveBeenCalled();
    });
  });

  describe('ingest retention cap (security M4)', () => {
    const trimCall = () =>
      managerQuery.mock.calls.find(([sql]) =>
        /DELETE FROM messages WHERE conversation_id = \$1 AND position <=/.test(
          sql as string,
        ),
      );

    it('drops the oldest messages once an append passes MAX_STORED_MESSAGES_PER_CONVERSATION', async () => {
      dataSourceQuery.mockResolvedValueOnce([{ id: 'conv-9' }]);
      // Positions 0..1999 stored; the 2 new messages get 2000 and 2001.
      queueManager(
        [{ id: 'conv-9' }],
        [{ next: MAX_STORED_MESSAGES_PER_CONVERSATION }],
        [],
        [],
        [{ id: 'shot-3' }],
      );
      await service.ingest(USER, Tier.Free, {
        ...validDto(),
        conversation_id: 'conv-9',
      });
      // Keeps positions 2..2001 (the newest 2,000).
      expect(trimCall()?.[1]).toEqual(['conv-9', 1]);
      const order = managerQuery.mock.calls.map(([sql]) =>
        /INSERT INTO messages/.test(sql as string)
          ? 'insert'
          : /DELETE FROM messages/.test(sql as string)
            ? 'trim'
            : /INSERT INTO screenshots/.test(sql as string)
              ? 'screenshot'
              : 'other',
      );
      expect(order).toEqual(['other', 'other', 'insert', 'trim', 'screenshot']);
    });

    it('does not trim while the conversation stays within the cap', async () => {
      // New conversation: positions 0 and 1 only.
      queueManager([{ id: 'conv-new' }], [{ next: 0 }], [], [{ id: 'shot-4' }]);
      await service.ingest(USER, Tier.Free, validDto());
      expect(trimCall()).toBeUndefined();
    });

    it('404s (inside the transaction) when the conversation was erased after the ownership pre-check', async () => {
      dataSourceQuery.mockResolvedValueOnce([{ id: 'conv-9' }]);
      queueManager([]); // FOR UPDATE re-check finds nothing
      await expect(
        service.ingest(USER, Tier.Free, {
          ...validDto(),
          conversation_id: 'conv-9',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(managerQuery).toHaveBeenCalledTimes(1);
    });
  });

  describe('ingest into a keyboard conversation', () => {
    const intoKeyboard = () =>
      service.ingest(USER, Tier.Free, {
        ...validDto(),
        conversation_id: 'conv-kb',
      });

    it('is rejected 400 CONVERSATION_NOT_APPENDABLE before any charge', async () => {
      dataSourceQuery.mockResolvedValueOnce([{ source: 'keyboard' }]);
      const err = await intoKeyboard().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as BadRequestException).getResponse()).toEqual(
        expect.objectContaining({ code: 'CONVERSATION_NOT_APPENDABLE' }),
      );
      expect(usage.meter).not.toHaveBeenCalled();
      expect(managerQuery).not.toHaveBeenCalled();
    });

    it('is also rejected by the in-transaction re-check (nothing inserted)', async () => {
      dataSourceQuery.mockResolvedValueOnce([{ source: 'ocr' }]);
      queueManager([{ source: 'keyboard' }]);
      await expect(intoKeyboard()).rejects.toBeInstanceOf(BadRequestException);
      expect(managerQuery).toHaveBeenCalledTimes(1);
    });
  });

  describe('analyze', () => {
    it('runs the pipeline over the screenshot conversation and returns usage', async () => {
      dataSourceQuery
        .mockResolvedValueOnce([{ conversation_id: 'conv-1' }]) // screenshot lookup
        .mockResolvedValueOnce([
          { sender: 'me', content: 'hey' },
          { sender: 'them', content: 'hi' },
        ]); // messages
      pipeline.analyze.mockResolvedValue({
        summary: 's',
        interest_score: 60,
        suggested_replies: [],
        red_flags: [],
        degraded: false,
      });

      const res = await service.analyze(USER, Tier.Free, 'shot-1');

      expect(pipeline.analyze).toHaveBeenCalledWith(
        {
          messages: [
            { sender: 'me', content: 'hey' },
            { sender: 'them', content: 'hi' },
          ],
        },
        expect.objectContaining({ userId: USER, conversationId: 'conv-1' }),
      );
      expect(res.interest_score).toBe(60);
      expect(res.usage).toEqual(USAGE);
      // The analysis is the charged step: one flat chat.analyze.
      expect(usage.meter).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: USER,
          tier: Tier.Free,
          charge: expect.objectContaining({ sku: Sku.ChatAnalyze }),
          estimate: expect.objectContaining({ charsIn: 5, images: 1 }),
          surface: 'screenshot',
          work: expect.any(Function),
        }),
      );
      expect(requestCharge(UsageMetric.Screenshot, Sku.ChatAnalyze).vnd).toBe(
        150,
      );
    });

    it('charges every analysis, so re-analyzing is never free', async () => {
      pipeline.analyze.mockResolvedValue({
        summary: 's',
        interest_score: 60,
        suggested_replies: [],
        red_flags: [],
        degraded: false,
      });
      for (let i = 0; i < 2; i++) {
        dataSourceQuery
          .mockResolvedValueOnce([{ conversation_id: 'conv-1' }])
          .mockResolvedValueOnce([{ sender: 'them', content: 'hi' }]);
        await service.analyze(USER, Tier.Free, 'shot-1');
      }
      expect(usage.meter).toHaveBeenCalledTimes(2);
    });

    it('does not charge when there is nothing to analyze', async () => {
      dataSourceQuery
        .mockResolvedValueOnce([{ conversation_id: 'conv-1' }])
        .mockResolvedValueOnce([]);
      await expect(
        service.analyze(USER, Tier.Free, 'shot-1'),
      ).rejects.toThrow();
      expect(usage.meter).not.toHaveBeenCalled();
    });

    it('404s when the screenshot is missing or not owned', async () => {
      dataSourceQuery.mockResolvedValueOnce([]);
      await expect(
        service.analyze(USER, Tier.Free, 'missing'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
