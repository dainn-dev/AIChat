import { DataSource } from 'typeorm';
import { Tier } from '../../common/tiers';
import { PosthogService } from '../../observability/posthog.service';
import {
  AiReportsController,
  ReportAction,
  ReportReason,
  ReportSurface,
} from './ai-reports.controller';

describe('AiReportsController', () => {
  it('stores the report and emits content-free analytics', async () => {
    const query = jest.fn().mockResolvedValue([{ id: 'report-1' }]);
    const capture = jest.fn();
    const controller = new AiReportsController(
      { query } as unknown as DataSource,
      { capture } as unknown as PosthogService,
    );

    await expect(
      controller.create(
        {
          sub: 'user-1',
          sid: 'session-1',
          email: 'person@example.com',
          tier: Tier.Free,
        },
        {
          surface: ReportSurface.Keyboard,
          action: ReportAction.Reply,
          content: 'reported output',
        },
      ),
    ).resolves.toEqual({ id: 'report-1' });

    expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO'), [
      'user-1',
      'keyboard',
      'reply',
      'inappropriate',
      'reported output',
    ]);
    expect(capture).toHaveBeenCalledWith('user-1', 'ai_content_reported', {
      surface: 'keyboard',
      action: 'reply',
      reason: 'inappropriate',
    });
    expect(capture.mock.calls[0][2]).not.toHaveProperty('content');
  });

  it('keeps the selected reason', async () => {
    const query = jest.fn().mockResolvedValue([{ id: 'report-2' }]);
    const controller = new AiReportsController(
      { query } as unknown as DataSource,
      { capture: jest.fn() } as unknown as PosthogService,
    );

    await controller.create(
      {
        sub: 'user-1',
        sid: 'session-1',
        email: 'person@example.com',
        tier: Tier.Free,
      },
      {
        surface: ReportSurface.Extension,
        action: ReportAction.Translate,
        reason: ReportReason.Inaccurate,
        content: 'incorrect translation',
      },
    );

    expect(query.mock.calls[0][1][3]).toBe('inaccurate');
  });
});
