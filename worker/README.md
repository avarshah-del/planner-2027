# planner-2027-api

Cloudflare Worker and D1 backend for the static planner at https://avarshah-del.github.io/planner-2027/.

The GitHub Pages app keeps working offline without this Worker. Deploy is manual; this repo does not deploy it.

Expected URL after deploy: `https://planner-2027-api.avarshah.workers.dev`

## Bindings

| Binding | Type | Purpose |
| --- | --- | --- |
| `DB` | D1 database | Stores the single-owner planner snapshot and the bot inbox |

Apply `schema.sql` to that D1 database before the first sync. The inbox table uses `CREATE TABLE IF NOT EXISTS`, so re-applying the file is safe. The Worker also creates the inbox table on first inbox or summary request if it is missing.

## Secrets

Set these as Worker secrets. Do not commit values.

| Secret | Purpose |
| --- | --- |
| `SYNC_KEY` | Long passphrase Ava enters once per device in Settings. Compared in constant time. |
| `NOTION_TOKEN` | Notion integration token used only by the Worker |
| `NOTION_DATABASE_ID` | Notion database id for reading and adding tasks |
| `GROQ_API_KEY` | Groq API key used only by the Worker for the Fitness coach |

Optional Worker variable, not a secret:

| Variable | Purpose |
| --- | --- |
| `GROQ_MODEL` | Groq model name. Defaults to `llama-3.3-70b-versatile`. |

If `SYNC_KEY` or `DB` is missing, data endpoints return `Sync isn't set up yet.` If Notion secrets are missing, Notion endpoints return the same message. If `GROQ_API_KEY` is missing, `POST /v1/coach` returns `Coach AI isn't set up yet.` and the planner uses its built-in coach tips.

## HTTP

Browser CORS allows only `https://avarshah-del.github.io`. Server-to-server calls with no `Origin` header still work when they send the bearer key.

- `GET /health` — public, no planner data
- `GET /v1/status` — auth required
- `GET /v1/planner` — auth required
- `PUT /v1/planner` — auth required, `{ baseRevision, data }`
- `POST /v1/inbox` — auth required, one item or `{ items: [...] }`
- `GET /v1/inbox?since=` — auth required, unmerged inbox items
- `POST /v1/inbox/ack` — auth required, `{ ids: [...] }`
- `GET /v1/summary?days=7` — auth required, compact plan for bots; includes today's priorities, today's events, open tasks sorted by due date and priority, and today's workout; never includes journal entries
- `POST /v1/coach` — auth required, `{ message, fitness, log, goals }`. Sends only the Fitness plan, recent workout log, goals, and her message to Groq. Rate limited. Never send journal entries, names, or contact info.
- `GET /v1/notion/tasks` — auth required
- `POST /v1/notion/tasks` — auth required, `{ title, due? }`

Send the passphrase as `Authorization: Bearer <passphrase>`. Assistant examples live in `BOTS.md`.

Conflict handling: if `baseRevision` does not match the stored revision, the Worker returns `409` with the current cloud copy. The planner merges per item when it can, and asks only when the same item changed on both sides.

Request bodies are limited to 750 KB.

## Local test

```bash
cd worker
npx wrangler d1 execute planner-2027 --local --file schema.sql
npx wrangler dev --local --port 8787
```

Put local-only secrets in `worker/.dev.vars`. That file is gitignored.

The bundled module with no dependencies is `bundle/worker.js`.
