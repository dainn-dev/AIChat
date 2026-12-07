/**
 * Phase 0 DOM probe. Paste into the DevTools console of WhatsApp Web, Messenger,
 * Zalo Web or Google Chat with a chat open. It sends nothing over the network and prints
 * only structure: tags, attribute names, class names and counts. Text, names,
 * ids and attribute values are never printed (except role, contenteditable and
 * dir, which are UI constants).
 *
 *   aichatProbe()               structure around messages and the composer
 *   aichatInsert()              tries to insert a marker into the EMPTY focused
 *                               composer after 3s; never presses send. Delete
 *                               the marker yourself afterwards.
 */
(() => {
  const SAFE_VALUES = ['role', 'contenteditable', 'dir'];
  const describe = (el) => ({
    tag: el.tagName.toLowerCase(),
    classes: String(el.getAttribute('class') ?? '').slice(0, 120),
    attrs: [...el.attributes]
      .map((a) => (SAFE_VALUES.includes(a.name) ? `${a.name}=${a.value}` : a.name))
      .filter((n) => n !== 'class' && n !== 'style'),
  });
  const ancestors = (el, depth = 8) => {
    const out = [];
    for (let n = el; n && n !== document.body && out.length < depth; n = n.parentElement) {
      out.push(describe(n));
    }
    return out;
  };
  const composers = () =>
    [...document.querySelectorAll('[contenteditable="true"], textarea')].filter(
      (el) => el.getClientRects().length > 0,
    );
  const CANDIDATES = [
    '[role=row]', '[role=gridcell]', '[role=listitem]', '[role=article]',
    '[data-id]', '[data-pre-plain-text]', '.message-in', '.message-out',
    '[dir=auto]', '[data-testid]', '.chat-message',
    // Google Chat
    '[data-topic-id]', '[data-message-id]', '[data-member-id]', '[data-user-id]',
    '[jsname=bgckF]', '[data-is-own-message]', '[role=main]', '[role=list]', '[class*=message]',
  ];

  window.aichatProbe = () => {
    const report = { host: location.host, frames: [], counts: {}, samples: {}, composers: [] };
    for (const selector of CANDIDATES) {
      const found = [...document.querySelectorAll(selector)];
      report.counts[selector] = found.length;
      const last = found.at(-1);
      if (last) report.samples[selector] = ancestors(last);
    }
    // Google Chat may render the chat inside an iframe: host only, no path.
    report.frames = [...document.querySelectorAll('iframe')].map((f) => {
      let host = '';
      try { host = new URL(f.src).host; } catch { /* no usable src */ }
      return { host, visible: f.getClientRects().length > 0, width: f.clientWidth };
    });
    report.composers = composers().map((el) => ancestors(el, 5));
    console.log(JSON.stringify(report, null, 1));
  };

  window.aichatInsert = async () => {
    console.log('Click into the empty chat input within 3 seconds…');
    await new Promise((r) => setTimeout(r, 3000));
    const el = document.activeElement;
    if (!composers().includes(el)) return console.log('No composer is focused.');
    const value = () => ('value' in el ? el.value : el.innerText).trim();
    if (value()) return console.log('The input is not empty; nothing was changed.');
    const marker = 'aichat-test';
    const methods = {
      paste: () => {
        const data = new DataTransfer();
        data.setData('text/plain', marker);
        el.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        );
      },
      execCommand: () => document.execCommand('insertText', false, marker),
    };
    for (const [name, insert] of Object.entries(methods)) {
      insert();
      await new Promise((r) => setTimeout(r, 400));
      if (value()) {
        return console.log(
          `${name}: ${value() === marker ? 'OK' : 'changed the input, but not exactly'}. Type one more character, check it is kept, then delete the marker.`,
        );
      }
      console.log(`${name}: no effect`);
    }
  };
  console.log('Ready: aichatProbe() / aichatInsert()');
})();
