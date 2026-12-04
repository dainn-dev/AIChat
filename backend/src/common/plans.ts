import { HttpException, HttpStatus } from '@nestjs/common';
import { Tier, TIER_ORDER } from './tiers';

/** Gated capabilities. Counted limits are in `usage.<tier>` instead. */
export enum Feature {
  /** Translate the chat input automatically when the user stops typing. */
  AutoTranslate = 'auto_translate',
  /** Interview / meeting copilot: suggestions, summaries, reviews. */
  Copilot = 'copilot',
  /** Read slides / screens with a vision model. */
  Vision = 'vision',
  /** Speak one language, the call hears another (TTS into the call). */
  VoiceTranslate = 'voice_translate',
  /** Use the user's own LLM / speech API keys instead of the service's. */
  ByoKey = 'byo_key',
}

export const PLAN_FEATURES: Record<Tier, ReadonlySet<Feature>> = {
  [Tier.Free]: new Set(),
  [Tier.Plus]: new Set([
    Feature.AutoTranslate,
    Feature.Copilot,
    Feature.Vision,
  ]),
  [Tier.Pro]: new Set([
    Feature.AutoTranslate,
    Feature.Copilot,
    Feature.Vision,
    Feature.VoiceTranslate,
  ]),
  [Tier.Max]: new Set(Object.values(Feature)),
};

export const hasFeature = (tier: Tier, feature: Feature): boolean =>
  PLAN_FEATURES[tier]?.has(feature) ?? false;

/** The cheapest tier that includes `feature`. */
export function cheapestTierWith(feature: Feature): Tier {
  return TIER_ORDER.find((t) => hasFeature(t, feature)) ?? Tier.Max;
}

/**
 * Thrown when the user's plan lacks a feature. HTTP 403 with the stable code
 * `UPGRADE_REQUIRED`; `details` tell the client which plan to offer.
 */
export class UpgradeRequiredException extends HttpException {
  constructor(feature: Feature) {
    const required = cheapestTierWith(feature);
    super(
      {
        code: 'UPGRADE_REQUIRED',
        message: `This feature needs the ${required[0]!.toUpperCase()}${required.slice(1)} plan or higher.`,
        details: { feature, required_tier: required },
      },
      HttpStatus.FORBIDDEN,
    );
  }
}

/** Throws {@link UpgradeRequiredException} unless `tier` includes `feature`. */
export function assertFeature(tier: Tier, feature: Feature): void {
  if (!hasFeature(tier, feature)) throw new UpgradeRequiredException(feature);
}
