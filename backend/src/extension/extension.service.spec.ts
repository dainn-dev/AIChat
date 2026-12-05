import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { AiPipelineService } from '../ai/pipeline/ai-pipeline.service';
import { AiRequestType, AiSource } from '../ai/enums/source.enum';
import { Tier } from '../common/tiers';
import { UsageMetric } from '../usage/usage.constants';
import { Sku } from '../wallet/price-book';
import { UsageService } from '../usage/usage.service';
import { ExtensionService } from './extension.service';

describe('ExtensionService', () => {
  let completeText: jest.Mock;
  let meter: jest.Mock;
  let service: ExtensionService;
  const usageSummary = { replies_used: 0 };
  const user = (tier: Tier) => ({ sub: 'u1', tier }) as never;

  beforeEach(() => {
    completeText = jest.fn();
    // Runs the work like the real one; hold release is covered by UsageService specs.
    meter = jest.fn((request: { work: () => Promise<unknown> }) =>
      request.work(),
    );
    service = new ExtensionService(
      { completeText } as unknown as AiPipelineService,
      {
        meter,
        getUsageSummary: jest.fn().mockResolvedValue(usageSummary),
      } as unknown as UsageService,
    );
  });

  it('translates, charges assist and returns only the answer', async () => {
    completeText.mockResolvedValue(
      "Here's a thinking process:\n1.  **Analyze:**\n<result>Xin chào</result>",
    );

    const res = await service.translate(user(Tier.Plus), {
      text: 'Hello',
      lang: 'vi',
    });

    expect(res).toEqual({ texts: ['Xin chào'], usage: usageSummary });
    expect(meter).toHaveBeenCalledWith({
      userId: 'u1',
      tier: Tier.Plus,
      charge: expect.objectContaining({
        sku: Sku.TranslateMessage,
        metric: UsageMetric.Assist,
        units: 1,
      }),
      estimate: expect.objectContaining({ charsIn: 5 }),
      surface: 'extension',
      work: expect.any(Function),
    });
    const [prompt, type, ctx, { maxOutputTokens: maxTokens }] =
      completeText.mock.calls[0];
    expect(prompt.user).toContain('Vietnamese');
    expect(type).toBe(AiRequestType.Translate);
    expect(ctx).toEqual({
      source: AiSource.Extension,
      userId: 'u1',
      tier: Tier.Plus,
    });
    expect(maxTokens).toBeGreaterThanOrEqual(800);
  });

  it('allows wallet-funded auto-translate regardless of legacy tier', async () => {
    completeText.mockResolvedValue('<result>Xin chào</result>');
    await expect(
      service.translate(user(Tier.Free), {
        text: 'Hello',
        lang: 'vi',
        auto: true,
      }),
    ).resolves.toMatchObject({ texts: ['Xin chào'] });
    expect(meter).toHaveBeenCalledTimes(1);
  });

  it('fails with AI_BAD_OUTPUT (so the quota is refunded) when only reasoning comes back', async () => {
    completeText.mockResolvedValue(
      'Okay, so the user wants this in Vietnamese.',
    );

    const err = await service
      .translate(user(Tier.Free), { text: 'Hello', lang: 'vi' })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(BadGatewayException);
    expect((err as BadGatewayException).getResponse()).toMatchObject({
      code: 'AI_BAD_OUTPUT',
    });
  });

  it('treats an empty answer as unusable', async () => {
    completeText.mockResolvedValue('<result></result>');
    await expect(
      service.tone(user(Tier.Free), { text: 'hey', tone: 'Formal' }),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('needs a language to translate a draft', async () => {
    await expect(
      service.draft(user(Tier.Free), { text: 'hey', action: 'translate' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    completeText.mockResolvedValue('<result>Hey there</result>');
    await service.draft(user(Tier.Free), { text: 'hey', action: 'proofread' });
    expect(completeText.mock.calls[0][1]).toBe(AiRequestType.Proofread);
  });

  it('returns reply suggestions, and AI_BAD_OUTPUT when there are none', async () => {
    completeText.mockResolvedValueOnce('<result>["Có", "Không"]</result>');
    const res = await service.reply(user(Tier.Pro), {
      conversation: [{ sender: 'them', content: 'Đi không?' }],
      tone: 'Casual',
    });
    expect(res.texts).toEqual(['Có', 'Không']);

    completeText.mockResolvedValueOnce('Okay, so the user wants replies.');
    await expect(
      service.reply(user(Tier.Pro), {
        conversation: [{ sender: 'them', content: 'Đi không?' }],
        tone: 'Casual',
      }),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });
});
