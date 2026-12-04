import { BadGatewayException } from '@nestjs/common';
import { AiPipelineService } from '../ai/pipeline/ai-pipeline.service';
import { AiRequestType } from '../ai/enums/source.enum';
import { UpgradeRequiredException } from '../common/plans';
import { Tier } from '../common/tiers';
import { UsageMetric } from '../usage/usage.constants';
import { UsageService } from '../usage/usage.service';
import { LiveHintsDto } from './dto/live.dto';
import { LiveService, SilenceGate } from './live.service';

describe('LiveService', () => {
  let pipeline: { completeText: jest.Mock; streamText: jest.Mock };
  let usage: {
    runWithQuota: jest.Mock;
    assertUnderSpendCap: jest.Mock;
    getUsageSummary: jest.Mock;
    refunded: number;
  };
  let service: LiveService;
  const user = (tier: Tier) => ({ sub: 'u1', tier }) as never;
  const hints: LiveHintsDto = {
    preset: 'meeting',
    suggestion_type: 'target',
    spoken: 'en',
    reading: 'vi',
    question: 'Can you take this?',
    recent: '',
    context: '',
  };

  beforeEach(() => {
    pipeline = { completeText: jest.fn(), streamText: jest.fn() };
    usage = {
      refunded: 0,
      // Like the real one: a throw from the work refunds the unit.
      runWithQuota: jest.fn(
        async (_u, _t, _m, work: () => Promise<unknown>) => {
          try {
            return await work();
          } catch (err) {
            usage.refunded++;
            throw err;
          }
        },
      ),
      assertUnderSpendCap: jest.fn().mockResolvedValue(undefined),
      getUsageSummary: jest.fn().mockResolvedValue({}),
    };
    service = new LiveService(
      pipeline as unknown as AiPipelineService,
      usage as unknown as UsageService,
    );
  });

  it('translates subtitles under the spend cap without counting', async () => {
    pipeline.completeText.mockResolvedValue('"Xin chào"');
    const res = await service.translate(user(Tier.Free), {
      text: 'Hello',
      from: 'auto',
      to: 'vi',
    });
    expect(res).toEqual({ text: 'Xin chào' });
    expect(usage.assertUnderSpendCap).toHaveBeenCalledWith('u1', Tier.Free);
    expect(usage.runWithQuota).not.toHaveBeenCalled();
  });

  it('summarizes long dialogue part by part, then merges, for one assist', async () => {
    pipeline.completeText
      .mockResolvedValueOnce('- a')
      .mockResolvedValueOnce('- b')
      .mockResolvedValueOnce('- a\n- b');
    const dialogue = Array.from(
      { length: 2 },
      () => `Me: ${'x'.repeat(15_000)}`,
    ).join('\n');
    const res = await service.summary(user(Tier.Free), {
      dialogue,
      language: 'vi',
    });
    expect(res.text).toBe('- a\n- b');
    expect(pipeline.completeText).toHaveBeenCalledTimes(3);
    expect(pipeline.completeText.mock.calls[2][0].user).toContain('Merge them');
    expect(usage.runWithQuota).toHaveBeenCalledWith(
      'u1',
      Tier.Free,
      UsageMetric.Assist,
      expect.any(Function),
    );
  });

  it('gates copilot and vision by plan before spending', async () => {
    for (const call of [
      () => service.suggest(user(Tier.Free), hints),
      () =>
        service.review(user(Tier.Free), {
          preset: 'meeting',
          dialogue: 'x',
          has_mic: true,
          language: 'vi',
        }),
      () =>
        service.hints(user(Tier.Free), hints, {
          signal: new AbortController().signal,
          delta: jest.fn(),
        }),
      () =>
        service.vision(user(Tier.Free), {
          image: 'data:image/png;base64,AA==',
          language: 'vi',
        }),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(UpgradeRequiredException);
    }
    expect(usage.runWithQuota).not.toHaveBeenCalled();
  });

  it('refunds a review the model did not return as JSON', async () => {
    pipeline.completeText.mockResolvedValue('Sorry, I cannot.');
    await expect(
      service.review(user(Tier.Plus), {
        preset: 'meeting',
        dialogue: 'Me: hi',
        has_mic: true,
        language: 'vi',
      }),
    ).rejects.toBeInstanceOf(BadGatewayException);
    expect(usage.refunded).toBe(1);
  });

  it('returns suggestions metered as copilot', async () => {
    pipeline.completeText.mockResolvedValue('["Sure, I can."]');
    const res = await service.suggest(user(Tier.Plus), hints);
    expect(res.suggestions).toEqual([
      { target: 'Sure, I can.', translation: '' },
    ]);
    expect(usage.runWithQuota.mock.calls[0][2]).toBe(UsageMetric.Copilot);
    expect(pipeline.completeText.mock.calls[0][1]).toBe(AiRequestType.Copilot);
  });

  it('streams hints and refunds a silent one', async () => {
    pipeline.streamText.mockImplementation(
      async (_p, _t, _c, onDelta: (d: string) => void) => {
        for (const d of ['- Yes', ', I can']) onDelta(d);
        return '- Yes, I can';
      },
    );
    const deltas: string[] = [];
    const sink = {
      signal: new AbortController().signal,
      delta: (d: string) => deltas.push(d),
    };
    expect(await service.hints(user(Tier.Pro), hints, sink)).toEqual({
      silent: false,
    });
    expect(deltas.join('')).toBe('- Yes, I can');
    expect(pipeline.streamText.mock.calls[0][4]).toMatchObject({
      signal: sink.signal,
    });

    deltas.length = 0;
    pipeline.streamText.mockImplementation(
      async (_p, _t, _c, onDelta: (d: string) => void) => {
        for (const d of ['NO', 'NE.']) onDelta(d);
        return 'NONE.';
      },
    );
    expect(await service.hints(user(Tier.Pro), hints, sink)).toEqual({
      silent: true,
    });
    expect(deltas).toEqual([]);
    expect(usage.refunded).toBe(1);
  });

  it('reads a frame, and an empty screen is not an error', async () => {
    pipeline.completeText.mockResolvedValue('NONE');
    const res = await service.vision(user(Tier.Plus), {
      image: 'data:image/png;base64,AA==',
      language: 'vi',
    });
    expect(res.text).toBe('');
    expect(pipeline.completeText.mock.calls[0][0].images).toEqual([
      'data:image/png;base64,AA==',
    ]);
    expect(usage.runWithQuota.mock.calls[0][2]).toBe(UsageMetric.Vision);
  });
});

describe('SilenceGate', () => {
  const run = (deltas: string[], end = true) => {
    const out: string[] = [];
    const gate = new SilenceGate({ delta: (d) => out.push(d) });
    deltas.forEach((d) => gate.push(d));
    if (end) gate.flush();
    return out.join('');
  };

  it('holds the silence token and reasoning back', () => {
    expect(run(['N', 'O', 'N', 'E'], false)).toBe('');
    expect(run(['N', 'o way'])).toBe('No way');
    expect(run(['<thi', 'nk>about it</think>', '\n- Point'])).toBe('- Point');
    expect(run(['<think>never ends'], false)).toBe('');
    expect(run(['  - A'])).toBe('- A');
  });
});
