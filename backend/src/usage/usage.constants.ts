/** Tiers are owned by `common/tiers.ts`; re-exported for the usage module's callers. */
export { Tier } from '../common/tiers';

/**
 * A metered action. Each value is the `metric` key persisted on a
 * `usage_counters` row — keep these strings stable, they are part of the data
 * (and of the `usage_counters_metric_check` constraint).
 */
export enum UsageMetric {
  Reply = 'reply',
  Screenshot = 'screenshot',
  /** Extension chat tools: translate, rewrite, tone, reply suggestions. */
  Assist = 'assist',
  Copilot = 'copilot',
  Vision = 'vision',
  /** Seconds of audio sent to speech recognition. */
  SttSeconds = 'stt_seconds',
  /** Characters spoken by text-to-speech. */
  TtsChars = 'tts_chars',
}

/** How often a metric's counter starts again from zero (UTC). */
export type UsagePeriod = 'day' | 'month';

export const METRIC_PERIOD: Record<UsageMetric, UsagePeriod> = {
  [UsageMetric.Reply]: 'day',
  [UsageMetric.Screenshot]: 'day',
  [UsageMetric.Assist]: 'day',
  [UsageMetric.Copilot]: 'day',
  [UsageMetric.Vision]: 'day',
  [UsageMetric.SttSeconds]: 'month',
  [UsageMetric.TtsChars]: 'month',
};
