# AIChat web extension

Chrome/Edge, Manifest V3 (WXT, TypeScript, Preact).

```bash
npm ci
npm run build        # → dist/chrome-mv3 ("Load unpacked")
npm run typecheck && npm test
```

Translate and suggest call the OpenAI-compatible LLM configured on the options
page (shared with MyJavis: `llm_url`, `llm_model`, `llm_api_key`); there is no
sign-in and no AIChat backend. "Grant access & test" there grants the host
permission the background needs to reach it.

- The background is the only code that calls the LLM; the API key is in
  `storage.local`, restricted to trusted contexts (content scripts cannot read it).
- Requests from chat pages are re-validated field by field (`core/content-api.ts`);
  prompts treat chat text as data (`core/prompts.ts`).
- `spike/probe.js` is the phase 0 DOM probe (usage is in its header). It is not shipped.

## Live subtitles & copilot (MyJavis)

`myjavis/` is the former standalone MyJavis extension (plain JS, no build step).
`wxt.config.ts` copies its pages and scripts into the build as is, and
`entrypoints/background.ts` imports `myjavis/background.js`. It opens from the
popup (**Phụ đề & Copilot**) or with `Alt+Shift+J`; its settings are on the
extension's options page. Its tests run with `npm test` (`node --test`).

Storage keys: `aichat_settings` (AIChat); `settings` and
`secrets` (MyJavis). Messages: MyJavis uses `to: 'sw' | 'offscreen' | 'ui'`,
AIChat uses `type` only, and each listener ignores the other's.
