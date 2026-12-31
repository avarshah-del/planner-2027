# Planner notes for Ava's assistants

Use this when you add something to Ava's 2027 planner or read what is already on her plan.

The planner site is https://avarshah-del.github.io/planner-2027/. The API is `https://planner-2027-api.avarshah.workers.dev`. The planner still works offline. Inbox items wait on the server until the planner opens or comes back into focus, then it merges them and marks them done.

Send the sync passphrase as `Authorization: Bearer $PLANNER_SYNC_KEY`. Do not put the real key in chat, screenshots, or git. Server-to-server calls do not need an Origin header.

Never send journal entries. The summary endpoint never returns them.

## Item fields

`type` must be `event`, `task`, `priority`, `goal`, `note`, `workout`, or `habit`. `title` and `source` are required. `date` is `YYYY-MM-DD`. `start` and `end` are `HH:MM`. `notes` is optional.

Tasks and priorities can also use:

- `priority`: `high`, `medium`, or `low`
- `category`: `school`, `internships`, `college apps`, `Pillar`, or `personal`
- `status`: `done` marks the item complete. Leave it out, or send `open`, to keep it open.
- `externalId`: send the same `source` and `externalId` again to update the item instead of adding a second copy

Where the planner puts each type:

- `event` goes on the calendar
- `task` goes on the Tasks list
- `priority` goes on Home's top priorities for that date, or today if no date is sent. Home only holds three priorities. If that day is already full, the item goes to the top of Tasks, flagged as priority, and still shows in `New from your bots`.
- `goal` goes on the 2027 vision board
- `note` goes on Ideas
- `workout` is added to that day's Fitness plan
- `habit` goes on the weekly habits list

Ava can edit or delete any of these like anything else. Bot-added items show a small `from Lumi` style tag.

## Lumi: today's priority and schedule

```bash
curl -sS -X POST "https://planner-2027-api.avarshah.workers.dev/v1/inbox" \
  -H "Authorization: Bearer $PLANNER_SYNC_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "priority",
    "title": "Pack dance bag",
    "date": "2026-12-31",
    "priority": "high",
    "category": "personal",
    "source": "Lumi",
    "externalId": "lumi-pack-bag"
  }'
```

```bash
curl -sS -X POST "https://planner-2027-api.avarshah.workers.dev/v1/inbox" \
  -H "Authorization: Bearer $PLANNER_SYNC_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "event",
    "title": "Dance rehearsal",
    "date": "2026-12-31",
    "start": "16:30",
    "end": "18:00",
    "source": "Lumi",
    "externalId": "lumi-dance-rehearsal"
  }'
```

## Edward: schoolwork task

```bash
curl -sS -X POST "https://planner-2027-api.avarshah.workers.dev/v1/inbox" \
  -H "Authorization: Bearer $PLANNER_SYNC_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "task",
    "title": "Finish chemistry worksheet",
    "date": "2026-12-31",
    "priority": "high",
    "category": "school",
    "source": "Edward",
    "externalId": "edward-chem-worksheet"
  }'
```

Mark it done later with the same `source` and `externalId`:

```bash
curl -sS -X POST "https://planner-2027-api.avarshah.workers.dev/v1/inbox" \
  -H "Authorization: Bearer $PLANNER_SYNC_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "task",
    "title": "Finish chemistry worksheet",
    "date": "2026-12-31",
    "priority": "high",
    "category": "school",
    "status": "done",
    "source": "Edward",
    "externalId": "edward-chem-worksheet"
  }'
```

## Dr. Yang: internship or job task

```bash
curl -sS -X POST "https://planner-2027-api.avarshah.workers.dev/v1/inbox" \
  -H "Authorization: Bearer $PLANNER_SYNC_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "task",
    "title": "Email the internship coordinator",
    "date": "2027-01-03",
    "priority": "medium",
    "category": "internships",
    "source": "Dr. Yang",
    "externalId": "yang-internship-email"
  }'
```

## Add several items

```bash
curl -sS -X POST "https://planner-2027-api.avarshah.workers.dev/v1/inbox" \
  -H "Authorization: Bearer $PLANNER_SYNC_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "items": [
      {
        "type": "priority",
        "title": "Review college essay outline",
        "priority": "high",
        "category": "college apps",
        "source": "Lumi",
        "externalId": "lumi-essay-priority"
      },
      {
        "type": "task",
        "title": "Update the Pillar project notes",
        "priority": "low",
        "category": "Pillar",
        "source": "Edward",
        "externalId": "edward-pillar-notes"
      }
    ]
  }'
```

## Read the day

```bash
curl -sS "https://planner-2027-api.avarshah.workers.dev/v1/summary?days=7" \
  -H "Authorization: Bearer $PLANNER_SYNC_KEY"
```

The summary is compact and read-only. It includes today's priorities, today's events, open tasks sorted by due date and then priority, upcoming events, goals, and today's workout. It does not include journal entries.

If the planner has not opened since you added inbox items, those new items may not be in the summary yet. After the planner merges and syncs, they show up.

## Optional inbox check

```bash
curl -sS "https://planner-2027-api.avarshah.workers.dev/v1/inbox" \
  -H "Authorization: Bearer $PLANNER_SYNC_KEY"
```

This lists items the planner has not merged yet. Assistants should not ack items. The planner does that after it merges them.
