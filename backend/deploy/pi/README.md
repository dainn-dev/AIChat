# Deploying Chippi on the Raspberry Pi

The production portal `https://chippi.dainn.online` and API
`https://chat-api.dainn.online` run on the Raspberry Pi (arm64, Debian 13) as a
Docker Compose stack in `~/aichat`.

| Service | What it is | Reachable from |
|---|---|---|
| `db` | PostgreSQL 16 + pgvector, data in `aichat_pgdata` | compose network only |
| `redis` | BullMQ queue for memory extraction | compose network only |
| `migrate` | Runs pending TypeORM migrations, then exits | — |
| `api` | NestJS backend | `127.0.0.1:3010` on the Pi |
| `web` | Next.js standalone portal | `127.0.0.1:3011` on the Pi |
| `tunnel` | Dedicated Cloudflare tunnel `aichat` | outbound only |

Database, Redis and application ports are not publicly exposed. Cloudflare
Tunnel is the only public ingress.

## Files on the Pi

```text
~/aichat/
  compose.yml
  cloudflared.yml
  init-env.sh
  .env              secrets, chmod 600; never commit or replace wholesale
  tunnel.json       Cloudflare credential, chmod 400; never commit
  backend/          backend build context
  web/              portal build context
  backups/          pre-deploy database/source backups
```

## First setup

1. Copy committed source from the repo root:

   ```bash
   git archive --format=tar origin/main backend web |
     ssh dainn@<pi> 'mkdir -p ~/aichat && tar -x -C ~/aichat'
   scp backend/deploy/pi/{compose.yml,cloudflared.yml,init-env.sh} dainn@<pi>:aichat/
   ```

2. On the Pi, run `cd ~/aichat && sh init-env.sh`. It generates database,
   JWT and request-limit secrets on the Pi. Fill in provider, billing, Google,
   extension and legal identity settings in `.env`; do not regenerate this
   file later.
3. Create the tunnel and routes:

   ```bash
   cloudflared tunnel create aichat
   cloudflared tunnel route dns aichat chat-api.dainn.online
   cloudflared tunnel route dns aichat chippi.dainn.online
   ```

   Copy its credential JSON to `~/aichat/tunnel.json`, then `chmod 400` it.
4. Run `docker compose up -d --build`.

## Update an existing deployment

Back up the database before a release with migrations:

```bash
cd ~/aichat
mkdir -p backups
stamp=$(date -u +%Y%m%dT%H%M%SZ)
docker compose exec -T db sh -c \
  'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  > "backups/pre-${stamp}.dump"
tar -czf "backups/source-${stamp}.tgz" backend web 2>/dev/null || true
```

Copy the committed release from the repo root. Extract into a staging directory
first so a truncated transfer cannot erase the live build context:

```bash
git archive --format=tar origin/main backend web | ssh dainn@<pi> '
  set -eu
  cd ~/aichat
  rm -rf release.new && mkdir release.new
  tar -x -C release.new
  rm -rf backend.prev web.prev
  mv backend backend.prev
  [ ! -d web ] || mv web web.prev
  mv release.new/backend backend
  mv release.new/web web
  rmdir release.new
'
scp backend/deploy/pi/{compose.yml,cloudflared.yml,init-env.sh} dainn@<pi>:aichat/
```

Then on the Pi:

```bash
cd ~/aichat
docker compose config --quiet
docker compose up -d --build   # migration must succeed before API starts
docker compose ps
docker image prune -f          # storage is limited
```

A release with a one-off data step must run it after the update. The legacy
keyboard opt-out release uses:

```bash
docker compose run --rm --no-deps api node dist/scripts/purge-legacy-optout.js
```

## Environment notes

- `PORTAL_URL=https://chippi.dainn.online` controls email verification/reset links.
- `CORS_ORIGINS=https://chippi.dainn.online` must never be `*` in production.
- `TRUST_PROXY_HOPS=1` trusts exactly the dedicated cloudflared hop for source
  IP rate limits.
- `RATE_LIMIT_KEY_SECRET` must be a separate random 32+ character value.
- `NEXT_PUBLIC_*` values are embedded when the web image is built; rebuild
  `web` after changing Google/extension public settings.
- `LEGAL_OPERATOR_NAME`, `LEGAL_CONTACT_EMAIL` and `LEGAL_OPERATOR_ADDRESS`
  must be set before launch. Blank values intentionally show a launch blocker.
- An empty `LLM_API_KEY` runs the deterministic keyless stub.

## Verification

```bash
curl -fsS https://chat-api.dainn.online/health
curl -fsS https://chat-api.dainn.online/ready
curl -fsSI https://chippi.dainn.online/
curl -fsSI https://chippi.dainn.online/terms
docker compose ps
docker compose logs --tail=100 migrate api web tunnel
```

Verify signup, email links, extension connection and checkout in a browser.
Never print `.env`, tunnel credentials, access tokens or provider keys into CI
or support logs.
