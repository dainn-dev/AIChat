import { render, type ComponentChild } from 'preact';

const CSS = `
:host { all: initial; display: inline; color-scheme: light dark; font: 12px/1.4 system-ui, sans-serif; }
* { box-sizing: border-box; font: inherit; }
button, select { border: 1px solid #8886; border-radius: 8px; padding: 4px 8px; cursor: pointer; background: light-dark(#fff, #2b2c30); color: light-dark(#1f1f1f, #e8e8e8); }
button:disabled { opacity: .6; cursor: default; }
button:focus-visible { outline: 2px solid #4a7dff; }
.icon { display: inline-flex; vertical-align: middle; margin: 0 4px; padding: 2px; user-select: none; border-color: transparent; background: transparent; color: light-dark(#5f6368, #b5b8bd); }
.icon:hover { color: light-dark(#2451c7, #9db8ff); background: #8883; }
.round { border-radius: 50%; padding: 6px; background: #2451c7; color: #fff; border: 0; display: flex; box-shadow: 0 1px 4px #0005; }
.result { display: block; margin: 2px 0 4px; padding: 4px 8px; border-left: 3px solid #4a7dff; white-space: pre-wrap; overflow-wrap: anywhere; color: light-dark(#1f1f1f, #e8e8e8); }
.error { color: light-dark(#b3261e, #ff8a80); margin: 4px 0; }
.panel { --line: light-dark(#e3e5ea, #3a3c42); --soft: light-dark(#f3f5f9, #2a2c31); --accent: light-dark(#2451c7, #9db8ff); position: absolute; right: 0; bottom: 40px; width: 290px; font-size: 11.5px; max-width: calc(100vw - 24px); max-height: min(70vh, max(160px, calc(var(--room, 100vh) - 16px))); overflow: auto; border-radius: 12px; border: 1px solid var(--line); background: light-dark(#fff, #1e1f22); color: light-dark(#1f1f1f, #e8e8e8); box-shadow: 0 8px 32px #0006; }
.head { position: sticky; top: 0; z-index: 1; background: light-dark(#fff, #1e1f22); display: flex; align-items: center; gap: 6px; padding: 6px 6px 6px 10px; border-bottom: 1px solid var(--line); }
.title { font-weight: 700; font-size: 12px; display: flex; gap: 5px; align-items: center; letter-spacing: .04em; }
.title svg { color: var(--accent); }
.tabs { display: flex; gap: 2px; margin-left: auto; padding: 2px; border-radius: 8px; background: var(--soft); }
.ib, .tab { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 7px; background: transparent; color: inherit; }
.tab { width: 30px; height: 26px; border-radius: 6px; opacity: .75; }
.tab[aria-selected=true] { opacity: 1; color: var(--accent); background: light-dark(#fff, #43464d); box-shadow: 0 1px 3px #0003; }
.close { margin-left: 2px; opacity: .7; }
.body { display: grid; gap: 8px; padding: 8px 10px 10px; }
.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.bar > .ib { border: 1px solid var(--line); width: 34px; height: 30px; color: var(--accent); }
.emojis { display: flex; flex-wrap: wrap; gap: 2px; flex: 1; }
.emoji { width: 28px; height: 28px; padding: 0; border: 1px solid transparent; border-radius: 50%; background: transparent; font-size: 15px; line-height: 1; filter: grayscale(.6); opacity: .75; }
.emoji[aria-pressed=true] { border-color: var(--accent); filter: none; opacity: 1; background: var(--soft); }
.bar select { flex: 1; min-width: 0; padding: 5px 6px; }
.primary { display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 30px; padding: 0; border: 0; border-radius: 8px; background: #2451c7; color: #fff; margin-left: auto; }
.card { display: flex; align-items: flex-start; border: 1px solid var(--line); border-radius: 9px; }
.card > p { flex: 1; min-width: 0; padding: 6px 4px 6px 9px; white-space: pre-wrap; overflow-wrap: anywhere; }
.actions { display: flex; flex-shrink: 0; gap: 2px; padding: 3px; }
.actions .ib { width: 26px; height: 24px; color: var(--accent); }
.actions .insert { background: var(--soft); }
.ib:hover:enabled, .tab:hover, .emoji:hover { background: #8882; filter: none; opacity: 1; }
.skeleton { height: 40px; border-radius: 9px; background: var(--soft); animation: pulse 1.2s infinite; }
@keyframes pulse { 50% { opacity: .45; } }
@media (prefers-reduced-motion: reduce) { .skeleton { animation: none; } }
.muted { opacity: .7; font-size: 10.5px; }
p { margin: 0; }
`;
let sheet: CSSStyleSheet | undefined;

export function createHost(): HTMLElement {
  const host = document.createElement('span');
  host.setAttribute('data-aichat', '');
  const root = host.attachShadow({ mode: 'closed' });
  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
  }
  root.adoptedStyleSheets = [sheet];
  // Keep our events away from the page (it would open threads, steal keys…).
  for (const type of ['click', 'mousedown', 'mouseup', 'pointerdown', 'keydown', 'keyup', 'keypress']) {
    host.addEventListener(type, (e) => e.stopPropagation());
  }
  roots.set(host, root);
  return host;
}

const roots = new WeakMap<HTMLElement, ShadowRoot>();

export function renderInto(host: HTMLElement, node: ComponentChild): void {
  const root = roots.get(host);
  if (root) render(node, root);
}

/** Scripts on the page must not be able to spend the user's quota. */
export const onUserClick = (fn: () => void) => (e: MouseEvent) => {
  if (e.isTrusted) fn();
};
