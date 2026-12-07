# Chippi Assistant: web portal

Sign-up and sign-in (email or Google), email verification, password reset,
dashboard with wallet balance and usage history, PayOS top-ups, account
settings (profile, password, privacy, devices, deletion), extension
connection, pricing and legal pages.

```bash
cp .env.example .env.local   # backend, Google, extension and legal identity settings
npm install
npm run dev -- -p 3001       # the backend uses port 3000
```

Use Node 22. Checks: `npm run lint`, `npx next typegen && npx tsc --noEmit`,
`npm run build`.

How it works: see "Web portal" in the repository's `CLAUDE.md`,
`backend/docs/account-api.md`, and the production gate in
`backend/docs/launch-checklist.md`.
