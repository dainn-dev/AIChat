import { BadGatewayException } from '@nestjs/common';
import { AiPipelineService } from '../ai/pipeline/ai-pipeline.service';
import { AiSource, MessageSender } from '../ai/enums/source.enum';
import { OutputLang } from '../ai/enums/output-lang.enum';
import { Tone } from '../ai/enums/tone.enum';
import { ChatRole } from '../ai/enums/chat-role.enum';
import { Tier } from '../common/tiers';
import { ConversationsService } from '../conversations/conversations.service';
import { UsageService } from '../usage/usage.service';
import { KeyboardReplyDto } from './dto/keyboard.dto';
import { KeyboardService, PERSIST_TIMEOUT_MS } from './keyboard.service';

/**
 * Keyboard reply orchestration (Android Phase 0): lang/contact_label reach the
 * pipeline, persistence runs only after a successful generation, and a slow or
 * failing persistence never fails or stalls the reply.
 */
const USAGE = {
  replies_used: 1,
  replies_limit: 20,
  screenshots_used: 0,
  screenshots_limit: 5,
};
const user = { sub: 'user-1', email: 'a@b.com', tier: Tier.Free };
const suggestions = [{ tone: Tone.Friendly, text: 'ok nhé' }];
const STICKER_TAGS = ['ok', 'thanks'];

function build() {
  const pipeline = {
    generateRepliesWithStickers: jest
      .fn()
      .mockResolvedValue({ replies: suggestions, stickerTags: STICKER_TAGS }),
    rewrite: jest.fn().mockResolvedValue('rewritten'),
    proofread: jest.fn().mockResolvedValue('proofread'),
    summarize: jest.fn().mockResolvedValue('summarize'),
    compose: jest.fn().mockResolvedValue('compose'),
    chat: jest.fn().mockResolvedValue('chat'),
  };
  const usage = {
    runWithCharge: jest.fn(
      async (_u: string, _t: unknown, _m: unknown, fn: () => unknown) => fn(),
    ),
    getUsageSummary: jest.fn().mockResolvedValue(USAGE),
  };
  const conversations = {
    persistKeyboardCapture: jest.fn().mockResolvedValue('conv-1'),
  };
  const service = new KeyboardService(
    pipeline as unknown as AiPipelineService,
    usage as unknown as UsageService,
    conversations as unknown as ConversationsService,
  );
  return { service, pipeline, usage, conversations };
}

const dto = (over: Partial<KeyboardReplyDto> = {}): KeyboardReplyDto => ({
  platform: 'zalo',
  contact_label: 'Linh',
  conversation: [{ sender: MessageSender.Them, content: 'hi' }],
  tone: Tone.Friendly,
  ...over,
});

describe('KeyboardService.reply (Android Phase 0)', () => {
  afterEach(() => jest.useRealTimers());

  it('passes lang to the pipeline and contact_label as the memory scope', async () => {
    const { service, pipeline } = build();
    await service.reply(user, dto({ lang: OutputLang.Vi }));
    expect(pipeline.generateRepliesWithStickers).toHaveBeenCalledWith(
      expect.objectContaining({ lang: OutputLang.Vi, count: 3 }),
      {
        source: AiSource.Keyboard,
        userId: 'user-1',
        contactLabel: 'Linh',
      },
    );
  });

  it('returns suggestions, sticker_tags, conversation_id and usage', async () => {
    const { service, conversations } = build();
    const res = await service.reply(user, dto({ remember: true }));
    expect(res).toEqual({
      suggestions,
      sticker_tags: STICKER_TAGS,
      conversation_id: 'conv-1',
      usage: USAGE,
    });
    expect(conversations.persistKeyboardCapture).toHaveBeenCalledWith({
      userId: 'user-1',
      platform: 'zalo',
      contactLabel: 'Linh',
      remember: true,
      messages: dto().conversation,
    });
  });

  it('returns sticker_tags: [] when the pipeline suggests none', async () => {
    const { service, pipeline } = build();
    pipeline.generateRepliesWithStickers.mockResolvedValue({
      replies: suggestions,
      stickerTags: [],
    });
    const res = await service.reply(user, dto());
    expect(res.sticker_tags).toEqual([]);
  });

  it('returns conversation_id: null when persistence is gated off', async () => {
    const { service, conversations } = build();
    conversations.persistKeyboardCapture.mockResolvedValue(null);
    const res = await service.reply(user, dto());
    expect(res.conversation_id).toBeNull();
    expect(res.suggestions).toEqual(suggestions);
  });

  it('does NOT persist when generation fails', async () => {
    const { service, pipeline, conversations } = build();
    pipeline.generateRepliesWithStickers.mockRejectedValue(
      new BadGatewayException('AI provider is temporarily unavailable.'),
    );
    await expect(service.reply(user, dto())).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    expect(conversations.persistKeyboardCapture).not.toHaveBeenCalled();
  });

  it('still replies when persistence rejects unexpectedly', async () => {
    const { service, conversations } = build();
    conversations.persistKeyboardCapture.mockRejectedValue(new Error('boom'));
    const res = await service.reply(user, dto());
    expect(res.suggestions).toEqual(suggestions);
    expect(res.conversation_id).toBeNull();
  });

  it('stops waiting for a slow persistence after PERSIST_TIMEOUT_MS', async () => {
    jest.useFakeTimers();
    const { service, conversations } = build();
    conversations.persistKeyboardCapture.mockReturnValue(
      new Promise(() => undefined), // never settles
    );
    const pending = service.reply(user, dto());
    await jest.advanceTimersByTimeAsync(PERSIST_TIMEOUT_MS);
    const res = await pending;
    expect(res.conversation_id).toBeNull();
    expect(res.suggestions).toEqual(suggestions);
  });
});

describe('KeyboardService.rewrite (Android Phase 0)', () => {
  it('passes lang through to the pipeline', async () => {
    const { service, pipeline } = build();
    await service.rewrite(user, {
      text: 'ok',
      tone: Tone.Funny,
      lang: OutputLang.En,
    });
    expect(pipeline.rewrite).toHaveBeenCalledWith(
      { text: 'ok', tone: Tone.Funny, lang: OutputLang.En },
      { source: AiSource.Keyboard, userId: 'user-1' },
    );
  });
});

describe('KeyboardService.proofread', () => {
  it('meters the call and returns the corrected text with usage', async () => {
    const { service, pipeline, usage } = build();
    pipeline.proofread.mockResolvedValue('hello');
    const res = await service.proofread(user, { text: 'helo' });
    expect(pipeline.proofread).toHaveBeenCalledWith(
      { text: 'helo' },
      { source: AiSource.Keyboard, userId: 'user-1' },
    );
    expect(usage.runWithCharge).toHaveBeenCalled();
    expect(res).toEqual({ text: 'hello', usage: USAGE });
  });

  it('does not fetch usage when the provider fails', async () => {
    const { service, pipeline, usage } = build();
    pipeline.proofread.mockRejectedValue(new BadGatewayException());
    await expect(service.proofread(user, { text: 'x' })).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    expect(usage.getUsageSummary).not.toHaveBeenCalled();
  });
});

describe('KeyboardService.summarize', () => {
  it('meters the call and returns the summary with usage', async () => {
    const { service, pipeline, usage } = build();
    pipeline.summarize.mockResolvedValue('- point');
    const res = await service.summarize(user, {
      text: 'long',
      lang: OutputLang.Vi,
    });
    expect(pipeline.summarize).toHaveBeenCalledWith(
      { text: 'long', lang: OutputLang.Vi },
      { source: AiSource.Keyboard, userId: 'user-1' },
    );
    expect(usage.runWithCharge).toHaveBeenCalled();
    expect(res).toEqual({ text: '- point', usage: USAGE });
  });

  it('does not fetch usage when the provider fails', async () => {
    const { service, pipeline, usage } = build();
    pipeline.summarize.mockRejectedValue(new BadGatewayException());
    await expect(service.summarize(user, { text: 'x' })).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    expect(usage.getUsageSummary).not.toHaveBeenCalled();
  });
});

describe('KeyboardService.compose', () => {
  it('meters the call and returns the text with usage', async () => {
    const { service, pipeline, usage } = build();
    pipeline.compose.mockResolvedValue('Dear landlord');
    const res = await service.compose(user, {
      instruction: 'thank landlord',
      tone: Tone.Formal,
      lang: OutputLang.En,
    });
    expect(pipeline.compose).toHaveBeenCalledWith(
      { instruction: 'thank landlord', tone: Tone.Formal, lang: OutputLang.En },
      { source: AiSource.Keyboard, userId: 'user-1' },
    );
    expect(usage.runWithCharge).toHaveBeenCalled();
    expect(res).toEqual({ text: 'Dear landlord', usage: USAGE });
  });

  it('does not fetch usage when the provider fails', async () => {
    const { service, pipeline, usage } = build();
    pipeline.compose.mockRejectedValue(new BadGatewayException());
    await expect(
      service.compose(user, { instruction: 'x' }),
    ).rejects.toBeInstanceOf(BadGatewayException);
    expect(usage.getUsageSummary).not.toHaveBeenCalled();
  });
});

describe('KeyboardService.chat', () => {
  const messages = [{ role: ChatRole.User, content: 'hi' }];

  it('meters the call, returns text with usage and persists nothing', async () => {
    const { service, pipeline, usage, conversations } = build();
    pipeline.chat.mockResolvedValue('Hello!');
    const res = await service.chat(user, { messages, lang: OutputLang.En });
    expect(pipeline.chat).toHaveBeenCalledWith(
      { turns: messages, lang: OutputLang.En },
      { source: AiSource.Keyboard, userId: 'user-1' },
    );
    expect(usage.runWithCharge).toHaveBeenCalled();
    expect(conversations.persistKeyboardCapture).not.toHaveBeenCalled();
    expect(res).toEqual({ text: 'Hello!', usage: USAGE });
  });

  it('does not fetch usage when the provider fails', async () => {
    const { service, pipeline, usage } = build();
    pipeline.chat.mockRejectedValue(new BadGatewayException());
    await expect(service.chat(user, { messages })).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    expect(usage.getUsageSummary).not.toHaveBeenCalled();
  });
});
