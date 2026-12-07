import { BadGatewayException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiPipelineService, PipelineContext } from './ai-pipeline.service';
import { Normalizer } from './normalizer';
import { ContextBuilder } from './context-builder';
import { OutputValidator } from '../validation/output-validator';
import { AiRequestLogger } from '../logging/ai-request-logger.service';
import { StubLlmProvider } from '../provider/stub-llm.provider';
import { StubMemoryRetriever } from '../memory/stub-memory-retriever';
import {
  LlmCompletionResult,
  LlmProvider,
} from '../provider/llm-provider.interface';
import { Tone } from '../enums/tone.enum';
import { AiRequestType, MessageSender, AiSource } from '../enums/source.enum';
import { OutputLang } from '../enums/output-lang.enum';
import { ChatRole } from '../enums/chat-role.enum';

const ctx: PipelineContext = { source: AiSource.App };

const conversation = [
  {
    sender: MessageSender.Them,
    content: 'hey, what are you up to this weekend?',
  },
  { sender: MessageSender.Me, content: 'not much yet — you?' },
];

function build(provider: LlmProvider, maxRepairRetries = 1) {
  const requestLog = { record: jest.fn().mockResolvedValue(undefined) };
  const config = {
    getOrThrow: () => ({ maxRepairRetries }),
  } as unknown as ConfigService;

  const service = new AiPipelineService(
    provider,
    new StubMemoryRetriever(),
    new Normalizer(),
    new ContextBuilder(),
    new OutputValidator(),
    requestLog as unknown as AiRequestLogger,
    config,
  );
  return { service, requestLog };
}

describe('AiPipelineService', () => {
  it('generateReplies returns tone-tagged candidates and logs the call (AC-R1)', async () => {
    const { service, requestLog } = build(new StubLlmProvider());
    const replies = await service.generateReplies(
      { messages: conversation, tone: Tone.Flirty, count: 2 },
      ctx,
    );
    expect(replies.length).toBe(2);
    expect(replies.every((r) => r.tone === Tone.Flirty)).toBe(true);
    expect(requestLog.record).toHaveBeenCalled();
    expect(requestLog.record.mock.calls[0][0]).toMatchObject({
      type: 'reply',
      source: 'app',
      provider: 'stub',
      status: 'ok',
    });
  });

  it('rewrite returns improved text (AC-R3)', async () => {
    const { service } = build(new StubLlmProvider());
    const out = await service.rewrite({ text: 'ok', tone: Tone.Funny }, ctx);
    expect(typeof out).toBe('string');
    expect(out.length).toBeGreaterThan(0);
  });

  it('analyze returns a clamped score and required fields (AC-N1)', async () => {
    const { service } = build(new StubLlmProvider());
    const res = await service.analyze({ messages: conversation }, ctx);
    expect(res.summary.length).toBeGreaterThan(0);
    expect(Number.isInteger(res.interest_score)).toBe(true);
    expect(res.interest_score).toBeGreaterThanOrEqual(0);
    expect(res.interest_score).toBeLessThanOrEqual(100);
    expect(res.suggested_replies.length).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(res.red_flags)).toBe(true);
  });

  it('analyze degrades (never throws) when the model returns garbage (AC-N2)', async () => {
    const driftProvider: LlmProvider = {
      name: 'drift',
      async complete(): Promise<LlmCompletionResult> {
        return {
          text: 'totally not json, interest is like a million%',
          provider: 'drift',
          model: 'drift-1',
          tokensIn: 10,
          tokensOut: 10,
        };
      },
    };
    const { service } = build(driftProvider, 1);
    const res = await service.analyze({ messages: conversation }, ctx);
    expect(res.degraded).toBe(true);
    expect(res.interest_score).toBe(0);
    expect(res.summary.length).toBeGreaterThan(0);
  });

  it('reply degrades to a usable fallback on garbage output', async () => {
    const driftProvider: LlmProvider = {
      name: 'drift',
      async complete(): Promise<LlmCompletionResult> {
        return {
          text: '???',
          provider: 'drift',
          model: 'drift-1',
          tokensIn: 1,
          tokensOut: 1,
        };
      },
    };
    const { service } = build(driftProvider, 0);
    const replies = await service.generateReplies(
      { messages: conversation, tone: Tone.Mature, count: 3 },
      ctx,
    );
    expect(replies.length).toBeGreaterThanOrEqual(1);
    expect(replies[0].tone).toBe(Tone.Mature);
  });

  it('generateRepliesWithStickers returns replies + sticker tags from ONE provider call', async () => {
    const provider = new StubLlmProvider();
    const spy = jest.spyOn(provider, 'complete');
    const { service } = build(provider);
    const res = await service.generateRepliesWithStickers(
      { messages: conversation, tone: Tone.Friendly, count: 3 },
      ctx,
    );
    expect(res.replies).toHaveLength(3);
    expect(res.stickerTags).toEqual(['great', 'yes']);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0].prompt.system).toContain('sticker_tags');
  });

  it('bad sticker tags neither fail the reply nor trigger a repair retry', async () => {
    const provider: LlmProvider = {
      name: 'tags',
      complete: jest.fn().mockResolvedValue({
        text: JSON.stringify({
          replies: [{ text: 'ok' }],
          sticker_tags: 'not-a-list',
        }),
        provider: 'tags',
        model: 'tags-1',
        tokensIn: 1,
        tokensOut: 1,
      }),
    };
    const { service } = build(provider, 2);
    const res = await service.generateRepliesWithStickers(
      { messages: conversation, tone: Tone.Friendly, count: 3 },
      ctx,
    );
    expect(res).toEqual({
      replies: [{ tone: Tone.Friendly, text: 'ok' }],
      stickerTags: [],
    });
    expect(provider.complete).toHaveBeenCalledTimes(1);
  });

  it('generateReplies does not ask for sticker tags', async () => {
    const provider = new StubLlmProvider();
    const spy = jest.spyOn(provider, 'complete');
    const { service } = build(provider);
    await service.generateReplies(
      { messages: conversation, tone: Tone.Friendly, count: 1 },
      ctx,
    );
    expect(spy.mock.calls[0][0].prompt.system).not.toContain('sticker_tags');
  });

  it('maps provider transport failures to 502, not 500', async () => {
    const failing: LlmProvider = {
      name: 'boom',
      async complete(): Promise<LlmCompletionResult> {
        throw new Error('connection reset');
      },
    };
    const { service, requestLog } = build(failing, 0);
    await expect(
      service.analyze({ messages: conversation }, ctx),
    ).rejects.toBeInstanceOf(BadGatewayException);
    expect(requestLog.record.mock.calls[0][0]).toMatchObject({
      status: 'error',
    });
  });
});

/**
 * Android Phase 0: the keyboard's `lang` must reach the provider prompt and its
 * `contact_label` must scope memory retrieval per contact.
 */
describe('AiPipelineService lang + contact scoping (Android Phase 0)', () => {
  const capture = () => {
    const provider = new StubLlmProvider();
    const spy = jest.spyOn(provider, 'complete');
    return { provider, spy };
  };

  it('puts the requested output language into the reply prompt', async () => {
    const { provider, spy } = capture();
    const { service } = build(provider);
    const replies = await service.generateReplies(
      {
        messages: conversation,
        tone: Tone.Friendly,
        count: 2,
        lang: OutputLang.Vi,
      },
      ctx,
    );
    expect(replies.length).toBeGreaterThanOrEqual(1);
    expect(spy.mock.calls[0][0].prompt.system).toContain('in Vietnamese');
  });

  it('puts the requested output language into the rewrite prompt', async () => {
    const { provider, spy } = capture();
    const { service } = build(provider);
    await service.rewrite(
      { text: 'ok', tone: Tone.Funny, lang: OutputLang.En },
      ctx,
    );
    expect(spy.mock.calls[0][0].prompt.system).toContain('in English');
  });

  it('passes contact-scoped communication style memories into the reply prompt', async () => {
    const provider = new StubLlmProvider();
    const completeSpy = jest.spyOn(provider, 'complete');
    const retriever = {
      retrieve: jest
        .fn()
        .mockResolvedValue([
          { kind: 'style', content: 'Uses short, warm Vietnamese replies.' },
        ]),
    };
    const config = {
      getOrThrow: () => ({ maxRepairRetries: 0 }),
    } as unknown as ConfigService;
    const service = new AiPipelineService(
      provider,
      retriever,
      new Normalizer(),
      new ContextBuilder(),
      new OutputValidator(),
      { record: jest.fn() } as unknown as AiRequestLogger,
      config,
    );

    await service.generateReplies(
      { messages: conversation, tone: Tone.Friendly, count: 1 },
      { source: AiSource.Keyboard, userId: 'u1', contactLabel: 'Linh' },
    );

    expect(completeSpy.mock.calls[0][0].prompt.user).toContain(
      'Uses short, warm Vietnamese replies.',
    );
    expect(retriever.retrieve).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', contactLabel: 'Linh' }),
    );
  });

  it('scopes memory retrieval by ctx.contactLabel', async () => {
    const retriever = { retrieve: jest.fn().mockResolvedValue([]) };
    const config = {
      getOrThrow: () => ({ maxRepairRetries: 0 }),
    } as unknown as ConfigService;
    const service = new AiPipelineService(
      new StubLlmProvider(),
      retriever,
      new Normalizer(),
      new ContextBuilder(),
      new OutputValidator(),
      { record: jest.fn() } as unknown as AiRequestLogger,
      config,
    );
    await service.generateReplies(
      { messages: conversation, tone: Tone.Friendly, count: 1 },
      { source: AiSource.Keyboard, userId: 'u1', contactLabel: 'Linh' },
    );
    expect(retriever.retrieve).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', contactLabel: 'Linh' }),
    );
  });
});

describe('AiPipelineService.proofread', () => {
  it('sends proofread as plain text and falls back to the input on empty output', async () => {
    const okResult: LlmCompletionResult = {
      text: '   ',
      provider: 'test',
      model: 'm',
      tokensIn: 1,
      tokensOut: 1,
    };
    const provider = {
      name: 'test',
      complete: jest.fn().mockResolvedValue(okResult),
    };
    const { service } = build(provider as unknown as LlmProvider);
    await expect(service.proofread({ text: 'helo' }, ctx)).resolves.toBe(
      'helo',
    );
    expect(provider.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        type: AiRequestType.Proofread,
        expectJson: false,
      }),
    );
  });

  it('returns the corrected text from the stub provider', async () => {
    const { service } = build(new StubLlmProvider());
    await expect(service.proofread({ text: 'helo' }, ctx)).resolves.toBe(
      '(proofread) helo',
    );
  });
});

describe('AiPipelineService.summarize', () => {
  const emptyProvider = () => {
    const provider = {
      name: 'test',
      complete: jest.fn().mockResolvedValue({
        text: '',
        provider: 'test',
        model: 'm',
        tokensIn: 1,
        tokensOut: 1,
      } as LlmCompletionResult),
    };
    return { provider, ...build(provider as unknown as LlmProvider) };
  };

  it('falls back to the first 280 chars plus an ellipsis on empty output', async () => {
    const { provider, service } = emptyProvider();
    const text = 'a'.repeat(1000);
    await expect(service.summarize({ text }, ctx)).resolves.toBe(
      'a'.repeat(280) + '…',
    );
    expect(provider.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        type: AiRequestType.Summarize,
        expectJson: false,
      }),
    );
  });

  it('falls back to a short text unchanged, without an ellipsis', async () => {
    const { service } = emptyProvider();
    await expect(service.summarize({ text: 'short' }, ctx)).resolves.toBe(
      'short',
    );
    const exact = 'b'.repeat(280);
    await expect(service.summarize({ text: exact }, ctx)).resolves.toBe(exact);
  });

  it('does not split a surrogate pair when cutting the fallback', async () => {
    const { service } = emptyProvider();
    // The emoji occupies UTF-16 indexes 279-280, so a cut at 280 would orphan it.
    const text = 'a'.repeat(279) + '😀' + 'tail';
    await expect(service.summarize({ text }, ctx)).resolves.toBe(
      'a'.repeat(279) + '…',
    );
  });

  it('returns the stub summary', async () => {
    const { service } = build(new StubLlmProvider());
    await expect(service.summarize({ text: 'hello there' }, ctx)).resolves.toBe(
      '- (summary) hello there',
    );
  });
});

describe('AiPipelineService.compose', () => {
  const emptyProvider = () => {
    const provider = {
      name: 'test',
      complete: jest.fn().mockResolvedValue({
        text: '',
        provider: 'test',
        model: 'm',
        tokensIn: 1,
        tokensOut: 1,
      } as LlmCompletionResult),
    };
    return { provider, ...build(provider as unknown as LlmProvider) };
  };

  it('falls back to the instruction on empty output', async () => {
    const { provider, service } = emptyProvider();
    await expect(
      service.compose({ instruction: 'say hi', tone: Tone.Formal }, ctx),
    ).resolves.toBe('say hi');
    expect(provider.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        type: AiRequestType.Compose,
        expectJson: false,
      }),
    );
  });

  it('returns the stub composition', async () => {
    const { service } = build(new StubLlmProvider());
    await expect(service.compose({ instruction: 'say hi' }, ctx)).resolves.toBe(
      '(composed) say hi',
    );
  });
});

describe('AiPipelineService.chat', () => {
  const turns = [{ role: ChatRole.User, content: 'hi' }];

  it('falls back per language on empty output', async () => {
    const provider = {
      name: 'test',
      complete: jest.fn().mockResolvedValue({
        text: '  ',
        provider: 'test',
        model: 'm',
        tokensIn: 1,
        tokensOut: 1,
      } as LlmCompletionResult),
    };
    const { service } = build(provider as unknown as LlmProvider);
    await expect(service.chat({ turns }, ctx)).resolves.toBe(
      "Sorry, I couldn't answer that. Please try again.",
    );
    await expect(
      service.chat({ turns, lang: OutputLang.Vi }, ctx),
    ).resolves.toBe('Xin lỗi, mình chưa trả lời được. Bạn thử lại nhé.');
    expect(provider.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        type: AiRequestType.Chat,
        expectJson: false,
      }),
    );
  });

  it('returns the stub answer to the last user turn', async () => {
    const { service } = build(new StubLlmProvider());
    await expect(
      service.chat(
        {
          turns: [
            { role: ChatRole.User, content: 'first' },
            { role: ChatRole.Assistant, content: 'ok' },
            { role: ChatRole.User, content: 'second' },
          ],
        },
        ctx,
      ),
    ).resolves.toBe('(assistant) second');
  });

  it('never retrieves memories for chat', async () => {
    const retriever = { retrieve: jest.fn().mockResolvedValue([]) };
    const config = {
      getOrThrow: () => ({ maxRepairRetries: 0 }),
    } as unknown as ConfigService;
    const service = new AiPipelineService(
      new StubLlmProvider(),
      retriever,
      new Normalizer(),
      new ContextBuilder(),
      new OutputValidator(),
      { record: jest.fn() } as unknown as AiRequestLogger,
      config,
    );
    await service.chat({ turns }, { source: AiSource.Keyboard, userId: 'u1' });
    expect(retriever.retrieve).not.toHaveBeenCalled();
  });
});

describe('AiPipelineService.completeText', () => {
  function withModels(
    tierModels: Record<string, string>,
    extra: { visionModel?: string; stream?: jest.Mock } = {},
  ) {
    const provider = {
      ...(extra.stream ? { stream: extra.stream } : {}),
      name: 'test',
      complete: jest.fn().mockResolvedValue({
        text: 'hi',
        provider: 'test',
        model: 'x',
        tokensIn: 1,
        tokensOut: 1,
      }),
    };
    const config = {
      getOrThrow: () => ({
        maxRepairRetries: 0,
        tierModels,
        visionModel: extra.visionModel,
      }),
    } as unknown as ConfigService;
    const service = new AiPipelineService(
      provider as unknown as LlmProvider,
      new StubMemoryRetriever(),
      new Normalizer(),
      new ContextBuilder(),
      new OutputValidator(),
      { record: jest.fn() } as unknown as AiRequestLogger,
      config,
    );
    return { service, provider };
  }
  const prompt = { system: 's', user: 'u' };

  it("routes the call to the plan's model as plain text", async () => {
    const { service, provider } = withModels({ pro: 'best-model' });
    expect(
      await service.completeText(
        prompt,
        AiRequestType.Translate,
        { source: AiSource.Extension, tier: 'pro' as never },
        { maxOutputTokens: 900 },
      ),
    ).toBe('hi');
    expect(provider.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'best-model',
        expectJson: false,
        maxOutputTokens: 900,
      }),
    );
  });

  it('leaves the model to the provider when the plan has none', async () => {
    const { service, provider } = withModels({ pro: 'best-model' });
    await service.completeText(prompt, AiRequestType.Translate, {
      source: AiSource.Extension,
      tier: 'free' as never,
    });
    expect(provider.complete.mock.calls[0][0]).not.toHaveProperty('model');
  });
});

describe('AiPipelineService.streamText / vision', () => {
  const ok = (text: string) => ({
    text,
    provider: 'test',
    model: 'x',
    tokensIn: 1,
    tokensOut: 1,
  });
  function build(provider: Partial<LlmProvider>, visionModel?: string) {
    const requestLog = { record: jest.fn() };
    const config = {
      getOrThrow: () => ({
        maxRepairRetries: 0,
        tierModels: { plus: 'plan-model' },
        visionModel,
      }),
    } as unknown as ConfigService;
    const service = new AiPipelineService(
      { name: 'test', ...provider } as LlmProvider,
      new StubMemoryRetriever(),
      new Normalizer(),
      new ContextBuilder(),
      new OutputValidator(),
      requestLog as unknown as AiRequestLogger,
      config,
    );
    return { service, requestLog };
  }
  const prompt = { system: 's', user: 'u' };
  const ctx = {
    source: AiSource.Extension,
    userId: 'u1',
    tier: 'plus' as never,
  };

  it('streams deltas and logs the whole call once', async () => {
    const stream = jest.fn((_req, onDelta: (d: string) => void) => {
      onDelta('Hel');
      onDelta('lo');
      return Promise.resolve(ok('Hello'));
    });
    const { service, requestLog } = build({ stream, complete: jest.fn() });
    const deltas: string[] = [];
    expect(
      await service.streamText(prompt, AiRequestType.Copilot, ctx, (d) =>
        deltas.push(d),
      ),
    ).toBe('Hello');
    expect(deltas).toEqual(['Hel', 'lo']);
    expect(stream.mock.calls[0][0]).toMatchObject({
      model: 'plan-model',
      expectJson: false,
    });
    expect(requestLog.record).toHaveBeenCalledTimes(1);
  });

  it('falls back to one delta when the provider cannot stream', async () => {
    const { service } = build({
      complete: jest.fn().mockResolvedValue(ok('Whole')),
    });
    const deltas: string[] = [];
    await service.streamText(prompt, AiRequestType.Copilot, ctx, (d) =>
      deltas.push(d),
    );
    expect(deltas).toEqual(['Whole']);
  });

  it('sends images to the vision model when one is set', async () => {
    const complete = jest.fn().mockResolvedValue(ok('A slide'));
    const { service } = build({ complete }, 'eyes');
    await service.completeText(
      { ...prompt, images: ['data:image/jpeg;base64,AA=='] },
      AiRequestType.Vision,
      ctx,
    );
    expect(complete.mock.calls[0][0]).toMatchObject({
      model: 'eyes',
      prompt: { images: ['data:image/jpeg;base64,AA=='] },
    });
  });

  it('maps a stream failure to a 502 without provider details', async () => {
    const { service } = build({
      stream: jest.fn().mockRejectedValue(new Error('key sk-123 rejected')),
      complete: jest.fn(),
    });
    const err = await service
      .streamText(prompt, AiRequestType.Copilot, ctx, () => undefined)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadGatewayException);
    expect(
      JSON.stringify((err as BadGatewayException).getResponse()),
    ).not.toContain('sk-123');
  });
});
