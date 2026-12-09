import type { ComponentChildren, FunctionComponent, JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { SiteAdapter } from '../adapters/types';
import { LANGS, TONES, type ContentRequest, type DraftAction, type Lang, type Tone } from '../core/content-api';
import { conversationFor } from '../core/conversation';
import { replaceText } from '../core/inserter';
import { readText } from '../core/text';
import { askAi, AskError, getSettings, messageOf, setAutoTranslate, setDraftLang } from './client';
import { Consent } from './Consent';
import {
  CloseIcon, CopyIcon, ExpandIcon, InsertIcon, PenIcon, ReplyIcon, ShrinkIcon, SparkIcon,
  SpellIcon, TranslateIcon, WandIcon,
} from './icons';
import { dragProps, type DragHandlers } from './drag';
import { onUserClick } from './mount';

type Icon = FunctionComponent<{ size?: number }>;

const TONE_NAMES: Record<Tone, string> = {
  Friendly: 'Friendly', Casual: 'Casual', Professional: 'Professional',
  Formal: 'Formal', Funny: 'Funny', Flirty: 'Flirty', Mature: 'Mature',
};
const TONE_EMOJI: Record<Tone, string> = {
  Friendly: '😊', Casual: '😎', Professional: '💼', Formal: '🎩', Funny: '😂', Flirty: '😘', Mature: '🧐',
};
const REWRITES: [Exclude<DraftAction, 'translate'>, string, Icon][] = [
  ['improve', 'Improve', WandIcon], ['shorten', 'Shorten', ShrinkIcon],
  ['expand', 'Expand', ExpandIcon], ['proofread', 'Fix spelling & grammar', SpellIcon],
];
type Tab = 'reply' | 'rewrite' | 'translate';
const TABS: [Tab, string, Icon][] = [
  ['reply', 'Suggest replies', ReplyIcon], ['rewrite', 'Rewrite', PenIcon], ['translate', 'Translate draft', TranslateIcon],
];

/** Icon-only button: the label is the tooltip and the accessible name. */
function IconButton({ label, children, ...rest }: JSX.IntrinsicElements['button'] & {
  label: string; children: ComponentChildren;
}) {
  return <button class="ib" title={label} aria-label={label} {...rest}>{children}</button>;
}

/** Where the results belong: checked again before inserting. */
interface Target { composer: HTMLElement; draft: string; chat: string }

const DRAFT_POLL_MS = 400;

export function SuggestButton({ adapter, composer, drag }: {
  adapter: SiteAdapter; composer: HTMLElement; drag: DragHandlers;
}) {
  const dragging = useRef(dragProps(drag)).current;
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('reply');
  const [tone, setTone] = useState<Tone>('Friendly');
  const [lang, setLang] = useState<Lang>('en');
  const [auto, setAuto] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [texts, setTexts] = useState<string[]>([]);
  const [target, setTarget] = useState<Target | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState<(() => void) | null>(null);
  // Results of an abandoned request (tab switched, panel closed) are dropped.
  const runId = useRef(0);

  useEffect(() => {
    if (!open) return;
    getSettings().then((s) => {
      setLang(s.draftLang);
      setAuto(s.autoTranslate);
    }, () => undefined);
    const timer = setInterval(() => setDraft(readText(composer)), DRAFT_POLL_MS);
    return () => clearInterval(timer);
  }, [open, composer]);

  function reset() {
    runId.current++;
    setBusy(false);
    setTexts([]);
    setNote('');
    setError('');
    setRetry(null);
  }

  async function run(request: ContentRequest) {
    reset();
    const id = runId.current;
    setBusy(true);
    const at = { composer, draft: readText(composer), chat: adapter.chatKey() };
    try {
      const result = await askAi(request);
      if (id !== runId.current) return;
      setTarget(at);
      setTexts(result.texts);
    } catch (err) {
      if (id !== runId.current) return;
      if (err instanceof AskError && err.code === 'CONSENT_REQUIRED') {
        setRetry(() => () => {
          if (!adapter.manualOnly) return void run(request);
          setRetry(null);
          setNote('Consent saved. Click the action again to continue.');
        });
      } else setError(messageOf(err));
    } finally {
      if (id === runId.current) setBusy(false);
    }
  }

  function reply() {
    const conversation = conversationFor(adapter, composer);
    if (conversation.length === 0) {
      reset();
      return setError('Could not read any message in this chat.');
    }
    void run({ type: 'ai.reply', conversation, tone });
  }
  const onDraft = (action: DraftAction) =>
    void run({ type: 'ai.draft', text: readText(composer), action, lang });

  async function copy(text: string, message: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNote(message);
    } catch {
      setError('Could not copy.');
    }
  }

  async function insert(text: string) {
    const sameChat = () =>
      target !== null && target.composer === composer && target.chat === adapter.chatKey();
    if (!sameChat() || readText(composer) !== target?.draft) {
      return copy(text, 'The input changed, so it was not overwritten. Copied instead.');
    }
    const result = await replaceText(composer, text, sameChat);
    if (result === 'ok') return setOpen(false);
    await copy(text, `Could not insert (code: ${result}). Copied: press Ctrl+V in the input.`);
  }

  function toggle() {
    reset();
    if (open) return setOpen(false);
    const current = readText(composer);
    setDraft(current);
    setOpen(true);
    setTab(current ? 'rewrite' : 'reply');
    if (!current && !adapter.manualOnly) reply();
  }

  async function toggleAuto(on: boolean) {
    reset();
    try {
      await setAutoTranslate(on);
      setAuto(on);
      if (on) setNote(`Auto-translate is on: pause typing and your text becomes ${LANGS[lang]}.`);
    } catch (err) {
      if (err instanceof AskError && err.code === 'CONSENT_REQUIRED') {
        setRetry(() => () => void toggleAuto(on));
      } else setError(messageOf(err));
    }
  }

  function pickLang(next: Lang) {
    setLang(next);
    reset();
    setDraftLang(next).catch((err) => setError(messageOf(err)));
  }

  const tones = (
    <div class="emojis" role="group" aria-label="Tone">
      {TONES.map((t) => (
        <IconButton class="emoji" label={TONE_NAMES[t]} aria-pressed={t === tone} onClick={() => setTone(t)}>
          {TONE_EMOJI[t]}
        </IconButton>
      ))}
    </div>
  );

  return (
    <div
      onMouseDown={(e) => {
        // Keep focus in the composer, but let the language list open.
        if (!(e.target as Element).closest('select')) e.preventDefault();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          reset();
          setOpen(false);
        }
      }}
    >
      {open && (
        <div class="panel" role="dialog" aria-label="Chippi Assistant">
          <div class="head">
            <span class="title"><SparkIcon /> Chippi</span>
            <div class="tabs" role="tablist">
              {TABS.map(([id, name, Icon]) => (
                <IconButton
                  class="tab" role="tab" label={name} aria-selected={id === tab}
                  onClick={() => {
                    if (id === tab) return;
                    reset();
                    setTab(id);
                  }}
                >
                  <Icon />
                </IconButton>
              ))}
            </div>
            <IconButton class="ib close" label="Close" onClick={toggle}><CloseIcon /></IconButton>
          </div>
          <div class="body">
            {tab === 'reply' ? (
              <div class="bar">
                {tones}
                <IconButton class="primary" label={`Suggest replies (${TONE_NAMES[tone].toLowerCase()})`} disabled={busy} onClick={onUserClick(reply)}>
                  <SparkIcon />
                </IconButton>
              </div>
            ) : tab === 'translate' ? (
              <>
                <div class="bar">
                  <select aria-label="Translate into" title="Translate into" value={lang} onChange={(e) => pickLang(e.currentTarget.value as Lang)}>
                    {Object.entries(LANGS).map(([code, name]) => <option value={code}>{name}</option>)}
                  </select>
                  <IconButton class="primary" label={draft ? `Translate into ${LANGS[lang]}` : 'Type something in the input first'} disabled={busy || !draft} onClick={onUserClick(() => onDraft('translate'))}>
                    <TranslateIcon />
                  </IconButton>
                </div>
                {!adapter.manualOnly && <label class="switch" title="Translate the input automatically when you pause typing">
                  <input
                    type="checkbox" role="switch" checked={auto}
                    onChange={(e) => {
                      const on = e.currentTarget.checked;
                      e.currentTarget.checked = auto; // until saved
                      if (e.isTrusted) void toggleAuto(on);
                    }}
                  />
                  <span>Auto-translate as I type</span>
                </label>}
              </>
            ) : !draft ? (
              <p class="muted">Type something in the input first.</p>
            ) : (
              <>
                <div class="bar">
                  {REWRITES.map(([action, name, Icon]) => (
                    <IconButton label={name} disabled={busy} onClick={onUserClick(() => onDraft(action))}><Icon /></IconButton>
                  ))}
                </div>
                <div class="bar">
                  {tones}
                  <IconButton class="primary tone-go" label={`Make it ${TONE_NAMES[tone].toLowerCase()}`} disabled={busy} onClick={onUserClick(() => void run({ type: 'ai.tone', text: readText(composer), tone }))}>
                    <WandIcon size={14} />
                    <span aria-hidden="true">{TONE_EMOJI[tone]}</span>
                  </IconButton>
                </div>
              </>
            )}
            {busy && (
              <div role="status" aria-label="Working">
                <div class="skeleton" />
              </div>
            )}
            {retry && <Consent onAccept={retry} onError={(e) => setError(messageOf(e))} />}
            {texts.map((t) => (
              <div class="card">
                <p>{t}</p>
                <div class="actions">
                  <IconButton label="Copy" onClick={onUserClick(() => void copy(t, 'Copied.'))}><CopyIcon /></IconButton>
                  {!adapter.manualOnly && <IconButton class="ib insert" label="Insert into the input" onClick={onUserClick(() => void insert(t))}><InsertIcon /></IconButton>}
                </div>
              </div>
            ))}
            {note && <p class="muted" role="status">{note}</p>}
            {error && <p class="error" role="alert">{error}</p>}
          </div>
        </div>
      )}
      <button {...dragging.props} class="round" title="Chippi: suggest, rewrite, translate (drag to move)" aria-label="Chippi: suggest, rewrite, translate" aria-expanded={open} onClick={onUserClick(() => {
        if (!dragging.endedDrag()) toggle();
      })}>
        <SparkIcon />
      </button>
    </div>
  );
}
