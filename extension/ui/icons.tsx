import type { ComponentChildren } from 'preact';

// Lucide-style 24×24 line icons. Decorative: the button carries the label.
const Svg = ({ size = 16, children }: { size?: number; children: ComponentChildren }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width={2} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {children}
  </svg>
);
type P = { size?: number };

export const TranslateIcon = (p: P) => (
  <Svg {...p}><path d="M4 5h9M8.5 3v2M11 5c-1 4-3.5 6.5-7 8M6 8c1 2.5 3 4.2 6 5M12 21l4.5-10L21 21M13.7 17.5h5.6" /></Svg>
);
export const SparkIcon = (p: P) => (
  <Svg {...p}><path d="M12 3l1.9 5.6 5.6 1.9-5.6 1.9L12 18l-1.9-5.6-5.6-1.9 5.6-1.9zM19 16v4M17 18h4" /></Svg>
);
/** Speech bubble: reply. */
export const ReplyIcon = (p: P) => (
  <Svg {...p}><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /><path d="M8.5 12h.01M12 12h.01M15.5 12h.01" /></Svg>
);
/** Pencil: rewrite. */
export const PenIcon = (p: P) => (
  <Svg {...p}><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z" /><path d="M14.5 5.5l3 3" /></Svg>
);
/** Magic wand: improve. */
export const WandIcon = (p: P) => (
  <Svg {...p}><path d="M4 20L15 9M13 7l2-2 4 4-2 2zM18 2v3M21 5h-3M8 3v2M9 4H7M20 13v2M21 14h-2" /></Svg>
);
/** Arrows in: shorten. */
export const ShrinkIcon = (p: P) => (
  <Svg {...p}><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" /></Svg>
);
/** Arrows out: expand. */
export const ExpandIcon = (p: P) => (
  <Svg {...p}><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></Svg>
);
/** "ab" with a check: proofread. */
export const SpellIcon = (p: P) => (
  <Svg {...p}><path d="M3 12l3-8 3 8M4.1 9h3.8M12 4v8h3a2 2 0 0 0 0-4h-3M12 8h2.5a2 2 0 0 0 0-4H12M10 18l3 3 7-7" /></Svg>
);
/** Speaker with a waveform: change tone. */
export const ToneIcon = (p: P) => (
  <Svg {...p}><path d="M11 5L6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" /></Svg>
);
export const CopyIcon = (p: P) => (
  <Svg {...p}><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></Svg>
);
/** Arrow into a line: insert into the input. */
export const InsertIcon = (p: P) => (
  <Svg {...p}><path d="M12 3v12M7 10l5 5 5-5M4 21h16" /></Svg>
);
export const CloseIcon = (p: P) => (
  <Svg {...p}><path d="M18 6L6 18M6 6l12 12" /></Svg>
);
export const SendIcon = (p: P) => (
  <Svg {...p}><path d="M22 2L11 13M22 2l-7 20-4-9-9-4z" /></Svg>
);
export const RefreshIcon = (p: P) => (
  <Svg {...p}><path d="M21 12a9 9 0 1 1-2.6-6.4L21 8M21 3v5h-5" /></Svg>
);
/** Closed captions: live subtitles. */
export const CaptionsIcon = (p: P) => (
  <Svg {...p}><rect x="2" y="5" width="20" height="14" rx="3" /><path d="M10 10.5a2.5 2.5 0 1 0 0 3M17 10.5a2.5 2.5 0 1 0 0 3" /></Svg>
);
export const GearIcon = (p: P) => (
  <Svg {...p}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></Svg>
);
export const VoiceIcon = (p: P) => (
  <Svg {...p}><rect x="5" y="2" width="6" height="11" rx="3" /><path d="M2 10a6 6 0 0 0 12 0M8 16v4M15 9h7M18.5 7v2M20 9c-.6 2.4-2 3.9-4 4.8M17 11c.6 1.4 1.7 2.4 3.3 2.9" /></Svg>
);
export const PlayIcon = (p: P) => (
  <Svg {...p}><path d="M7 4l13 8-13 8z" /></Svg>
);
