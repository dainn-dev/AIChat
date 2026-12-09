import type { Metric, Sku, Tier, WalletPrice } from "./api";

/** Legacy tier labels remain visible only for old account records. */
export const TIER_NAMES: Record<Tier, string> = {
  free: "Free",
  plus: "Plus",
  pro: "Pro",
  max: "Max",
};

export const METRIC_DETAILS: Record<Metric, { label: string; unit: string }> = {
  reply: { label: "Keyboard reply", unit: "reply" },
  screenshot: { label: "Screenshot analysis", unit: "image" },
  assist: { label: "Translate, rewrite, reply or summary", unit: "assist" },
  copilot: { label: "Meeting copilot", unit: "request" },
  vision: { label: "Screen reading", unit: "image" },
  stt_seconds: { label: "Live speech recognition", unit: "second" },
  tts_chars: { label: "Text to speech", unit: "character" },
};

export type PriceGroup = "translate" | "writing" | "replies" | "meetings";

export const PRICE_GROUPS: { id: PriceGroup; title: string; note?: string }[] =
  [
    { id: "translate", title: "Translate messages" },
    { id: "writing", title: "Write and edit" },
    {
      id: "replies",
      title: "Replies, assistant and screenshots",
      note: "Uploading a screenshot is free; only its AI analysis is charged.",
    },
    {
      id: "meetings",
      title: "Meetings",
      note: "Tab audio and your microphone are separate speech streams, each charged per second.",
    },
  ];

/** What each priced operation is, in words a customer understands. */
export const SKU_DETAILS: Record<
  Sku,
  { label: string; group: PriceGroup; hidden?: boolean }
> = {
  "translate.message": {
    label: "Translate a message (click, auto-translate or keyboard)",
    group: "translate",
  },
  "write.edit": {
    label: "Improve, shorten, proofread or change tone",
    group: "writing",
  },
  "write.expand": { label: "Expand a draft", group: "writing" },
  "write.compose": { label: "Write with AI (keyboard)", group: "writing" },
  "reply.suggest": { label: "Reply suggestions", group: "replies" },
  "assistant.chat": { label: "Ask AI (keyboard)", group: "replies" },
  "text.summarize": { label: "Summarize a long message", group: "replies" },
  "chat.analyze": { label: "Analyze a chat screenshot", group: "replies" },
  "speech.translate": {
    label: "Live subtitles with translation",
    group: "meetings",
  },
  "speech.transcribe": {
    label: "Live subtitles without translation",
    group: "meetings",
    hidden: true,
  },
  "live.subtitle_line": {
    label: "Subtitle line translated separately",
    group: "meetings",
    hidden: true,
  },
  "live.summary": { label: "Meeting summary", group: "meetings" },
  "live.suggest": {
    label: "Answer suggestions in a meeting",
    group: "meetings",
  },
  "live.hints": {
    label: "Early hints while others speak (free when there is nothing to say)",
    group: "meetings",
  },
  "live.review": {
    label: "Meeting minutes or interview review",
    group: "meetings",
  },
  "live.vision": { label: "Read the screen", group: "meetings" },
};

/** Cost-plus price description using the same dimensions as backend settlement. */
export function describePrice(rule: WalletPrice, units = {
  second: "per second", minute: "per minute", input: "1k input tokens",
  output: "1k output tokens", image: "image", base: "base", min: "min",
}): string {
  if (rule.unit === "second") {
    return `${formatVnd(rule.vnd_per_second)} ${units.second} (${formatVnd(rule.vnd_per_second * 60)} ${units.minute})`;
  }
  const dimensions = [
    rule.input_vnd_per_1k
      ? `${formatVnd(rule.input_vnd_per_1k)} / ${units.input}`
      : "",
    rule.output_vnd_per_1k
      ? `${formatVnd(rule.output_vnd_per_1k)} / ${units.output}`
      : "",
    rule.vnd_per_image ? `${formatVnd(rule.vnd_per_image)} / ${units.image}` : "",
  ].filter(Boolean);
  return `${formatVnd(rule.base_vnd)} ${units.base}${dimensions.length ? ` + ${dimensions.join(" + ")}` : ""} (${units.min} ${formatVnd(rule.min_fee_vnd)})`;
}

/** Usage history shown on the dashboard. */
export const METERS: {
  metric: Metric;
  label: string;
  unit: "count" | "minutes";
}[] = [
  {
    metric: "assist",
    label: "Assists (translate, rewrite, reply)",
    unit: "count",
  },
  { metric: "copilot", label: "Meeting copilot", unit: "count" },
  { metric: "vision", label: "Screen reading", unit: "count" },
  { metric: "stt_seconds", label: "Live speech recognition", unit: "minutes" },
];

export const formatVnd = (value: number) => `${value.toLocaleString("vi-VN")}₫`;

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
