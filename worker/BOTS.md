# Planner notes for Ava's assistants

Use this when you add something to Ava's 2027 planner or read what is already on her plan.

The planner site is https://avarshah-del.github.io/planner-2027/. The API is `https://planner-2027-api.avarshah.workers.dev`. The planner still works offline. Inbox items wait on the server until the planner opens or comes back into focus, then it merges them and marks them done.

Send the sync passphrase as `Authorization: Bearer $PLANNER_SYNC_KEY`. Do not put the real key in chat, screenshots, or git. Server-to-server calls do not need an Origin header.

Never send journal entries. The summary endpoint never returns them.

## Add one item

```bash
curl -sS -X POST "https://planner-2027-api.avarshah.workers.dev/v1/inbox" \
  -H "Authorization: Bearer $PLANNER_SYNC_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "event",
    "title": "College essay outline",
    "date": "2027-01-04",
    "start": "16:00",
    "end": "17:00",
    "notes": "Bring the draft",
    "source": "Lumi",
    "externalId": "lumi-essay-outline"
  }'
```

`type` must be `event`, `task`, `goal`, `note`, `workout`, or `habit`. `title` and `source` are required. `date` is `YYYY-MM-DD`. `start` and `end` are `HH:MM`. `notes` is optional.

Where the planner puts each type:

- `event` goes on the calendar
- `task` goes on the Tasks list
- `goal` goes on the 2027 vision board
- `note` goes on Ideas
- `workout` is added to that day's Fitness plan
- `habit` goes on the weekly habits list

Ava can edit or delete any of these like anything else. Bot-added items show a small `from Lumi` style tag.

## Add several items

```bash
curl -sS -X POST "https://planner-2027-api.avarshah.workers.dev/v1/inbox" \
  -H "Authorization: Bearer $PLANNER_SYNC_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "items": [
      {
        "type": "task",
        "title": "Finish chemistry worksheet",
        "date": "2027-01-05",
        "source": "Schoolwork",
        "externalId": "chem-worksheet-5"
      },
      {
        "type": "goal",
        "title": "Draft the activities list",
        "source": "College apps",
        "externalId": "apps-activities-draft"
      }
    ]
  }'
```

## Update instead of duplicating

Send the same `source` and `externalId` again. The Worker updates that inbox item and the planner updates the matching planner item.

```bash
curl -sS -X POST "https://planner-2027-api.avarshah.workers.dev/v1/inbox" \
  -H "Authorization: Bearer $PLANNER_SYNC_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "event",
    "title": "College essay outline",
    "date": "2027-01-04",
    "start": "17:00",
    "end": "18:00",
    "notes": "Moved one hour later",
    "source": "Lumi",
    "externalId": "lumi-essay-outline"
  }'
```

## Read the plan

```bash
curl -sS "https://planner-2027-api.avarshah.workers.dev/v1/summary?days=7" \
  -H "Authorization: Bearer $PLANNER_SYNC_KEY"
```

The summary is compact and read-only. It includes upcoming events, open tasks, open personal to-dos, goals, and today's workout. It does not include journal entries.

If the planner has not opened since you added inbox items, those new items may not be in the summary yet. After the planner merges and syncs, they show up.

## Optional inbox check

```bash
curl -sS "https://planner-2027-api.avarshah.workers.dev/v1/inbox" \
  -H "Authorization: Bearer $PLANNER_SYNC_KEY"
```

This lists items the planner has not merged yet. Assistants should not ack items. The planner does that after it merges them.
