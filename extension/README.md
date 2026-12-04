# AIChat web extension

Chrome/Edge, Manifest V3 (WXT, TypeScript, Preact).

```bash
npm ci
npm run build        # → dist/chrome-mv3 ("Load unpacked")
npm run typecheck && npm test
```

Every AI feature (translate, tone, draft, reply, live subtitles, copilot,
summary, screen reading) goes through the Chippi backend
(`backend/docs/extension-api.md`). The extension holds no provider URL, model
or key; the server picks them and meters the plan.

Build-time URLs (defaults are for local dev):

```bash
WXT_API_URL=https://api.example.com WXT_PORTAL_URL=https://app.example.com npm run build
```

They are written into `lib/config.js` and the bundle, and set the manifest's
`host_permissions` (API) and `externally_connectable` (portal).

### Sign-in

1. Popup → **Sign in** opens `<portal>/connect-extension`.
2. The portal sends `chippi.ping`, then `chippi.connect` with a fresh
   `client: "extension"` session (`backend/docs/account-api.md`).
   `myjavis/background.js` accepts these only from the portal origin.
3. The service worker stores the tokens under `chippi_auth` in
   `storage.local` (trusted contexts only) and is the only code that
   refreshes them (`myjavis/lib/auth.js`). Other pages ask it for an access
   token (`{ to: 'sw', type: 'token' }`).

The portal needs the extension id in `NEXT_PUBLIC_EXTENSION_IDS`. An unpacked
build gets an id from its folder path, so it changes from machine to machine
unless the manifest has a `key`.

### Own API keys (Max plan)

On Max, the options page can switch to the user's own LLM and speech keys
(`own_keys`). They live in `storage.local` and are used only while the plan is
Max; on any other plan the backend is used.

- Requests from chat pages are re-validated field by field (`core/content-api.ts`);
  prompts for own keys treat chat text as data (`core/prompts.ts`).
- `spike/probe.js` is the phase 0 DOM probe (usage is in its header). It is not shipped.

## Live subtitles & copilot (MyJavis)

`myjavis/` is the former standalone MyJavis extension (plain JS, no build step).
`wxt.config.ts` copies its pages and scripts into the build as is, and
`entrypoints/background.ts` imports `myjavis/background.js`. It opens from the
popup (**Phụ đề & Copilot**) or with `Alt+Shift+J`; its settings are on the
extension's options page. Its tests run with `npm test` (`node --test`).

Storage keys: `aichat_settings` (AIChat); `settings`, `secrets` and
`chippi_auth` (MyJavis). Messages: MyJavis uses `to: 'sw' | 'offscreen' | 'ui'`,
AIChat uses `type` only, and each listener ignores the other's.
