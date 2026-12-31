# planner-2027-api

Cloudflare Worker and D1 backend for the static planner at https://avarshah-del.github.io/planner-2027/.

The GitHub Pages app keeps working offline without this Worker. Deploy is manual; this repo does not deploy it.

Expected URL after deploy: `https://planner-2027-api.avarshah.workers.dev`

## Bindings

| Binding | Type | Purpose |
| --- | --- | --- |
| `DB` | D1 database | Stores the single-owner planner snapshot |

Apply `schema.sql` to that D1 database before the first sync.

## Secrets

Set these as Worker secrets. Do not commit values.

| Secret | Purpose |
| --- | --- |
| `SYNC_KEY` | Long passphrase Ava enters once per device in Settings. Compared in constant time. |
| `NOTION_TOKEN` | Notion integration token used only by the Worker |
| `NOTION_DATABASE_ID` | Notion database id for reading and adding tasks |

If `SYNC_KEY` or `DB` is missing, data endpoints return `Sync isn't set up yet.` If Notion secrets are missing, Notion endpoints return the same message.

## HTTP

CORS allows only `https://avarshah-del.github.io`.

- `GET /health` — public, no planner data
- `GET /v1/status` — auth required
- `GET /v1/planner` — auth required
- `PUT /v1/planner` — auth required, `{ baseRevision, data }`
- `GET /v1/notion/tasks` — auth required
- `POST /v1/notion/tasks` — auth required, `{ title, due? }`

Send the passphrase as `Authorization: Bearer <passphrase>`.

Conflict handling: if `baseRevision` does not match the stored revision, the Worker returns `409` with the current cloud copy. The app then lets Ava keep this device, use the cloud copy, or cancel.

Request bodies are limited to 750 KB.

## Local test

```bash
cd worker
npx wrangler d1 execute planner-2027 --local --file schema.sql
npx wrangler dev --local --port 8787
```

Put local-only secrets in `worker/.dev.vars`. That file is gitignored.

The bundled module with no dependencies is `bundle/worker.js`.
