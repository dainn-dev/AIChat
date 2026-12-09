# AIChat web extension

Chrome/Edge, Manifest V3 (WXT, TypeScript, Preact).

```bash
npm ci
npm run build        # → dist/chrome-mv3 ("Load unpacked")
npm run typecheck && npm test
```

Every AI feature (translate, tone, draft, reply, live subtitles, copilot,
summary, screen reading) goes through the Chippi service. Build against an API
that provides `/v1/ext/*`, `/v1/live/*`, and `/v1/stt/stream`, and a portal
that provides `/connect-extension` and `/billing`. Run the [backend](../backend/README.md) and [portal](../web/README.md) locally
to exercise sign-in and the extension API. See the
[extension API contract](../backend/docs/extension-api.md).

The extension holds no provider URL, model or key; the server charges the
published wallet price and releases the hold when provider work fails. There
is no own-API-key mode: provider keys saved by older builds are deleted when
the service worker starts (`purgeOwnKeySettings`).

Build-time URLs (defaults are for local dev):

```bash
WXT_API_URL=https://api.example.com WXT_PORTAL_URL=https://app.example.com npm run build
```

They are written into `lib/config.js` and the bundle, and set the manifest's
`host_permissions` (API) and `externally_connectable` (portal).

### Sign-in

1. Popup → **Sign in** opens `<portal>/connect-extension`.
2. The portal sends `chippi.ping`, then `chippi.connect` with a fresh
   `client: "extension"` session. `myjavis/background.js` accepts these only
   from the portal origin.
3. The service worker stores the tokens under `chippi_auth` in
   `storage.local` (trusted contexts only) and is the only code that
   refreshes them (`myjavis/lib/auth.js`). Other pages ask it for an access
   token (`{ to: 'sw', type: 'token' }`).

The portal needs the extension id in `NEXT_PUBLIC_EXTENSION_IDS`. An unpacked
build gets an id from its folder path, so it changes from machine to machine
unless the manifest has a `key`. Set `WXT_EXTENSION_KEY` at build time to pin it:

```bash
# once: create a key pair (keep the .pem private, never commit it)
openssl genrsa 2048 | openssl pkcs8 -topk8 -nocrypt -out chippi-extension.pem
# public key (base64 DER) -> WXT_EXTENSION_KEY
openssl rsa -in chippi-extension.pem -pubout -outform DER | openssl base64 -A
# resulting extension id -> NEXT_PUBLIC_EXTENSION_IDS
openssl rsa -in chippi-extension.pem -pubout -outform DER | sha256sum | head -c32 | tr '0-9a-f' 'a-p'

WXT_EXTENSION_KEY='<base64 public key>' npm run build
```

A PEM public key is accepted too. Do not set it for Chrome Web Store uploads:
the store assigns its own id (list both ids in `NEXT_PUBLIC_EXTENSION_IDS`).

### Chat-page requests

- Requests from chat pages are re-validated field by field (`core/content-api.ts`)
  before they are sent to the service; prompts are built server-side.
- `spike/probe.js` is the phase 0 DOM probe (usage is in its header). It is not shipped.

## Live subtitles & copilot (MyJavis)

`myjavis/` is the former standalone MyJavis extension (plain JS, no build step).
`wxt.config.ts` copies its pages and scripts into the build as is, and
`entrypoints/background.ts` imports `myjavis/background.js`. It opens from the
popup (**Phụ đề & Copilot**) or with `Alt+Shift+J`; its settings are on the
extension's options page. Its tests run with `npm test` (`node --test`).

Storage keys: `aichat_settings` (AIChat); `settings` and `chippi_auth`
(MyJavis). Messages: MyJavis uses `to: 'sw' | 'offscreen' | 'ui'`,
AIChat uses `type` only, and each listener ignores the other's.
