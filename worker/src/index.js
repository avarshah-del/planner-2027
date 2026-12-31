const ALLOWED_ORIGIN = "https://avarshah-del.github.io";
const MAX_BODY_BYTES = 750000;
const MAX_TITLE = 200;
const MAX_NOTES = 2000;
const MAX_SOURCE = 40;
const MAX_EXTERNAL_ID = 80;
const MAX_INBOX_BATCH = 25;
const MAX_ACK_IDS = 100;
const MAX_PENDING_INBOX = 500;
const INBOX_TYPES = ["event", "task", "goal", "note", "workout", "habit"];
const NOTION_VERSION = "2022-06-28";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");

    if (request.method === "OPTIONS") {
      return corsResponse(origin, new Response(null, { status: 204 }));
    }

    if (origin && origin !== ALLOWED_ORIGIN) {
      return json({ error: "Origin not allowed." }, 403, origin);
    }

    try {
      if (request.method === "GET" && url.pathname === "/health") {
        return corsResponse(origin, json({
          ok: true,
          syncReady: Boolean(env.SYNC_KEY && env.DB),
          notionReady: Boolean(env.NOTION_TOKEN && env.NOTION_DATABASE_ID)
        }, 200, origin));
      }

      if (!isDataPath(url.pathname)) {
        return corsResponse(origin, json({ error: "Not found." }, 404, origin));
      }

      if (!env.SYNC_KEY || !env.DB) {
        return corsResponse(origin, json({ error: "Sync isn't set up yet." }, 503, origin));
      }

      const authorized = await authorize(request, env.SYNC_KEY);
      if (!authorized) {
        return corsResponse(origin, json({ error: "Unauthorized." }, 401, origin));
      }

      if (request.method === "GET" && url.pathname === "/v1/status") {
        const row = await env.DB.prepare("SELECT revision, updated_at FROM planner_state WHERE id = 1").first();
        return corsResponse(origin, json({
          ok: true,
          revision: row ? row.revision : 0,
          updatedAt: row ? row.updated_at : null,
          notionReady: Boolean(env.NOTION_TOKEN && env.NOTION_DATABASE_ID)
        }, 200, origin));
      }

      if (request.method === "GET" && url.pathname === "/v1/planner") {
        const row = await env.DB.prepare("SELECT revision, updated_at, payload FROM planner_state WHERE id = 1").first();
        if (!row) {
          return corsResponse(origin, json({ revision: 0, updatedAt: null, data: null }, 200, origin));
        }
        return corsResponse(origin, json({
          revision: row.revision,
          updatedAt: row.updated_at,
          data: JSON.parse(row.payload)
        }, 200, origin));
      }

      if (request.method === "PUT" && url.pathname === "/v1/planner") {
        const body = await readJson(request);
        if (body.error) return corsResponse(origin, json({ error: body.error }, body.status, origin));
        if (!body.value || typeof body.value !== "object" || Array.isArray(body.value)) {
          return corsResponse(origin, json({ error: "Planner data must be an object." }, 400, origin));
        }
        const data = body.value.data;
        const baseRevision = Number(body.value.baseRevision);
        if (!data || typeof data !== "object" || Array.isArray(data)) {
          return corsResponse(origin, json({ error: "Planner data must be an object." }, 400, origin));
        }
        if (!Number.isInteger(baseRevision) || baseRevision < 0) {
          return corsResponse(origin, json({ error: "baseRevision must be a whole number." }, 400, origin));
        }

        const payload = JSON.stringify(data);
        if (payload.length > MAX_BODY_BYTES) {
          return corsResponse(origin, json({ error: "Planner data is too large." }, 413, origin));
        }

        const current = await env.DB.prepare("SELECT revision, updated_at, payload FROM planner_state WHERE id = 1").first();
        const currentRevision = current ? current.revision : 0;
        if (baseRevision !== currentRevision) {
          return corsResponse(origin, json({
            error: "conflict",
            revision: currentRevision,
            updatedAt: current ? current.updated_at : null,
            data: current ? JSON.parse(current.payload) : null
          }, 409, origin));
        }

        const nextRevision = currentRevision + 1;
        const updatedAt = new Date().toISOString();
        await env.DB.prepare(
          "INSERT INTO planner_state (id, revision, updated_at, payload) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, updated_at = excluded.updated_at, payload = excluded.payload"
        ).bind(nextRevision, updatedAt, payload).run();

        return corsResponse(origin, json({ revision: nextRevision, updatedAt }, 200, origin));
      }

      if (url.pathname === "/v1/inbox" || url.pathname === "/v1/inbox/ack" || url.pathname === "/v1/summary") {
        await ensureInboxTable(env);
      }

      if (request.method === "POST" && url.pathname === "/v1/inbox") {
        const body = await readJson(request);
        if (body.error) return corsResponse(origin, json({ error: body.error }, body.status, origin));
        const parsed = parseInboxPayload(body.value);
        if (parsed.error) return corsResponse(origin, json({ error: parsed.error }, 400, origin));
        const pending = await env.DB.prepare("SELECT COUNT(*) AS count FROM inbox_items WHERE merged_at IS NULL").first();
        if ((pending && pending.count) + parsed.items.length > MAX_PENDING_INBOX) {
          return corsResponse(origin, json({ error: "The inbox is full. Wait for the planner to pick up pending items." }, 429, origin));
        }
        const saved = [];
        for (const item of parsed.items) {
          saved.push(await upsertInboxItem(env, item));
        }
        return corsResponse(origin, json({ ok: true, items: saved }, 201, origin));
      }

      if (request.method === "GET" && url.pathname === "/v1/inbox") {
        const since = url.searchParams.get("since");
        if (since && !isIsoTimestamp(since) && !DATE_RE.test(since)) {
          return corsResponse(origin, json({ error: "since must be an ISO timestamp or YYYY-MM-DD date." }, 400, origin));
        }
        const sinceValue = since ? (DATE_RE.test(since) ? since + "T00:00:00.000Z" : since) : "";
        const query = sinceValue
          ? env.DB.prepare("SELECT * FROM inbox_items WHERE merged_at IS NULL AND updated_at >= ? ORDER BY updated_at ASC, created_at ASC").bind(sinceValue)
          : env.DB.prepare("SELECT * FROM inbox_items WHERE merged_at IS NULL ORDER BY updated_at ASC, created_at ASC");
        const result = await query.all();
        return corsResponse(origin, json({ items: (result.results || []).map(publicInboxItem) }, 200, origin));
      }

      if (request.method === "POST" && url.pathname === "/v1/inbox/ack") {
        const body = await readJson(request);
        if (body.error) return corsResponse(origin, json({ error: body.error }, body.status, origin));
        const ids = Array.isArray(body.value && body.value.ids) ? body.value.ids : null;
        if (!ids || !ids.length) return corsResponse(origin, json({ error: "ids must be a non-empty array." }, 400, origin));
        if (ids.length > MAX_ACK_IDS) return corsResponse(origin, json({ error: "Too many ids." }, 400, origin));
        const cleanIds = [];
        for (const id of ids) {
          const value = String(id || "").trim();
          if (!value || value.length > 80) return corsResponse(origin, json({ error: "Each id must be a short string." }, 400, origin));
          cleanIds.push(value);
        }
        const mergedAt = new Date().toISOString();
        let acked = 0;
        for (const id of cleanIds) {
          const result = await env.DB.prepare("UPDATE inbox_items SET merged_at = ? WHERE id = ? AND merged_at IS NULL").bind(mergedAt, id).run();
          acked += result.meta && result.meta.changes ? result.meta.changes : 0;
        }
        return corsResponse(origin, json({ ok: true, acked, mergedAt }, 200, origin));
      }

      if (request.method === "GET" && url.pathname === "/v1/summary") {
        const daysRaw = url.searchParams.get("days");
        const days = daysRaw == null || daysRaw === "" ? 7 : Number(daysRaw);
        if (!Number.isInteger(days) || days < 1 || days > 31) {
          return corsResponse(origin, json({ error: "days must be a whole number from 1 to 31." }, 400, origin));
        }
        const row = await env.DB.prepare("SELECT payload FROM planner_state WHERE id = 1").first();
        const data = row && row.payload ? JSON.parse(row.payload) : {};
        return corsResponse(origin, json(buildSummary(data, days), 200, origin));
      }

      if (url.pathname === "/v1/notion/tasks") {
        if (!env.NOTION_TOKEN || !env.NOTION_DATABASE_ID) {
          return corsResponse(origin, json({ error: "Sync isn't set up yet." }, 503, origin));
        }
        if (request.method === "GET") {
          const tasks = await listNotionTasks(env);
          return corsResponse(origin, json({ tasks }, 200, origin));
        }
        if (request.method === "POST") {
          const body = await readJson(request);
          if (body.error) return corsResponse(origin, json({ error: body.error }, body.status, origin));
          const title = String((body.value && body.value.title) || "").trim();
          if (!title) return corsResponse(origin, json({ error: "Task title is required." }, 400, origin));
          if (title.length > MAX_TITLE) return corsResponse(origin, json({ error: "Task title is too long." }, 400, origin));
          const due = body.value && body.value.due ? String(body.value.due) : "";
          const task = await addNotionTask(env, title, due);
          return corsResponse(origin, json({ task }, 201, origin));
        }
      }

      return corsResponse(origin, json({ error: "Not found." }, 404, origin));
    } catch (err) {
      return corsResponse(origin, json({ error: "The sync service could not complete that request." }, 500, origin));
    }
  }
};

function isDataPath(pathname) {
  return pathname === "/v1/status" || pathname === "/v1/planner" || pathname === "/v1/notion/tasks"
    || pathname === "/v1/inbox" || pathname === "/v1/inbox/ack" || pathname === "/v1/summary";
}

async function ensureInboxTable(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS inbox_items (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    date TEXT,
    start_time TEXT,
    end_time TEXT,
    notes TEXT,
    source TEXT NOT NULL,
    external_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    merged_at TEXT
  )`).run();
  await env.DB.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS inbox_source_external
    ON inbox_items (source, external_id)
    WHERE external_id IS NOT NULL AND external_id != ''`).run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS inbox_pending ON inbox_items (merged_at, updated_at)").run();
}

function parseInboxPayload(value) {
  const rawItems = Array.isArray(value) ? value : (value && Array.isArray(value.items) ? value.items : (value && typeof value === "object" ? [value] : null));
  if (!rawItems) return { error: "Send one item or an items array." };
  if (!rawItems.length) return { error: "At least one item is required." };
  if (rawItems.length > MAX_INBOX_BATCH) return { error: "Too many items in one request." };
  const items = [];
  for (const raw of rawItems) {
    const parsed = parseInboxItem(raw);
    if (parsed.error) return parsed;
    items.push(parsed.item);
  }
  return { items };
}

function parseInboxItem(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "Each item must be an object." };
  const type = String(raw.type || "").trim().toLowerCase();
  if (!INBOX_TYPES.includes(type)) return { error: "type must be event, task, goal, note, workout, or habit." };
  const title = String(raw.title || "").trim();
  if (!title) return { error: "title is required." };
  if (title.length > MAX_TITLE) return { error: "title is too long." };
  const source = String(raw.source || "").trim();
  if (!source) return { error: "source is required." };
  if (source.length > MAX_SOURCE) return { error: "source is too long." };
  const date = optionalDate(raw.date);
  if (date.error) return date;
  const start = optionalTime(raw.start, "start");
  if (start.error) return start;
  const end = optionalTime(raw.end, "end");
  if (end.error) return end;
  const notes = raw.notes == null ? "" : String(raw.notes).trim();
  if (notes.length > MAX_NOTES) return { error: "notes is too long." };
  const externalId = raw.externalId == null || raw.externalId === "" ? "" : String(raw.externalId).trim();
  if (externalId.length > MAX_EXTERNAL_ID) return { error: "externalId is too long." };
  return {
    item: {
      type,
      title,
      date: date.value,
      start: start.value,
      end: end.value,
      notes,
      source,
      externalId
    }
  };
}

function optionalDate(value) {
  if (value == null || value === "") return { value: "" };
  const date = String(value).trim();
  if (!DATE_RE.test(date)) return { error: "date must be YYYY-MM-DD." };
  return { value: date };
}

function optionalTime(value, label) {
  if (value == null || value === "") return { value: "" };
  const time = String(value).trim();
  const short = time.length >= 5 ? time.slice(0, 5) : time;
  if (!TIME_RE.test(short)) return { error: label + " must be HH:MM." };
  return { value: short };
}

function isIsoTimestamp(value) {
  return /^\d{4}-\d{2}-\d{2}T/.test(String(value || "")) && !Number.isNaN(Date.parse(value));
}

async function upsertInboxItem(env, item) {
  const now = new Date().toISOString();
  if (item.externalId) {
    const existing = await env.DB.prepare("SELECT id, created_at FROM inbox_items WHERE source = ? AND external_id = ?").bind(item.source, item.externalId).first();
    if (existing) {
      await env.DB.prepare(
        "UPDATE inbox_items SET type = ?, title = ?, date = ?, start_time = ?, end_time = ?, notes = ?, updated_at = ?, merged_at = NULL WHERE id = ?"
      ).bind(item.type, item.title, item.date || null, item.start || null, item.end || null, item.notes || null, now, existing.id).run();
      return publicInboxItem({
        id: existing.id,
        type: item.type,
        title: item.title,
        date: item.date,
        start_time: item.start,
        end_time: item.end,
        notes: item.notes,
        source: item.source,
        external_id: item.externalId,
        created_at: existing.created_at,
        updated_at: now,
        merged_at: null
      });
    }
  }
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO inbox_items (id, type, title, date, start_time, end_time, notes, source, external_id, created_at, updated_at, merged_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)"
  ).bind(id, item.type, item.title, item.date || null, item.start || null, item.end || null, item.notes || null, item.source, item.externalId || null, now, now).run();
  return publicInboxItem({
    id,
    type: item.type,
    title: item.title,
    date: item.date,
    start_time: item.start,
    end_time: item.end,
    notes: item.notes,
    source: item.source,
    external_id: item.externalId,
    created_at: now,
    updated_at: now,
    merged_at: null
  });
}

function publicInboxItem(row) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    date: row.date || "",
    start: row.start_time || "",
    end: row.end_time || "",
    notes: row.notes || "",
    source: row.source,
    externalId: row.external_id || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    mergedAt: row.merged_at || null
  };
}

function localISODate(date) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return year + "-" + month + "-" + day;
}

function addISODays(iso, amount) {
  const date = new Date(iso + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + amount);
  return localISODate(date);
}

function weekdayMonday0(iso) {
  const date = new Date(iso + "T00:00:00Z");
  return (date.getUTCDay() + 6) % 7;
}

function buildSummary(data, days) {
  const today = localISODate(new Date());
  const until = addISODays(today, days - 1);
  const events = Array.isArray(data.events) ? data.events : [];
  const tasks = Array.isArray(data.tasks) ? data.tasks : [];
  const todos = Array.isArray(data.todos) ? data.todos : [];
  const goals = Array.isArray(data.visionGoals) ? data.visionGoals : [];
  const upcomingEvents = events
    .filter((event) => event && event.date && event.date >= today && event.date <= until)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.start || "").localeCompare(String(b.start || "")))
    .slice(0, 40)
    .map((event) => ({
      id: event.id || "",
      title: event.title || "",
      date: event.date || "",
      start: event.start || "",
      end: event.end || "",
      location: event.location || "",
      source: event.source || ""
    }));
  const openTasks = tasks
    .filter((task) => task && !task.done)
    .slice(0, 40)
    .map((task) => ({
      id: task.id || "",
      title: task.name || task.title || "",
      dueDate: task.dueDate || "",
      source: task.source || ""
    }));
  const openTodos = todos
    .filter((todo) => todo && !todo.done)
    .slice(0, 20)
    .map((todo) => ({
      id: todo.id || "",
      title: todo.text || todo.title || "",
      source: todo.source || ""
    }));
  const goalList = goals.slice(0, 20).map((goal) => ({
    id: goal.id || "",
    title: goal.title || "",
    progress: Number(goal.progress) || 0,
    notes: goal.notes || "",
    source: goal.source || ""
  }));
  return {
    days,
    from: today,
    to: until,
    events: upcomingEvents,
    openTasks,
    openTodos,
    goals: goalList,
    todayWorkout: summarizeWorkout(data.fitness, today)
  };
}

function summarizeWorkout(fitness, today) {
  if (!fitness || !Array.isArray(fitness.days) || !fitness.days.length) return null;
  const weekday = weekdayMonday0(today);
  const day = fitness.days.find((item) => Number(item.weekday) === weekday) || fitness.days[0];
  if (!day) return null;
  const types = Array.isArray(fitness.types) ? fitness.types : [];
  const type = types.find((item) => item.id === day.typeId);
  return {
    date: today,
    name: day.name || "",
    type: type ? type.name : "",
    exercises: (Array.isArray(day.exercises) ? day.exercises : []).slice(0, 30).map((exercise) => ({
      name: exercise.name || "",
      sets: exercise.sets || "",
      reps: exercise.reps || "",
      time: exercise.time || "",
      weight: exercise.weight || "",
      source: exercise.source || ""
    }))
  };
}

async function authorize(request, expected) {
  const header = request.headers.get("Authorization") || "";
  const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  const provided = bearer || (request.headers.get("X-Sync-Key") || "").trim();
  return timingSafeEqual(provided, expected);
}

async function timingSafeEqual(provided, expected) {
  const encoder = new TextEncoder();
  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(String(provided || ""))),
    crypto.subtle.digest("SHA-256", encoder.encode(String(expected || "")))
  ]);
  return crypto.subtle.timingSafeEqual(providedHash, expectedHash);
}

async function readJson(request) {
  const length = Number(request.headers.get("Content-Length") || "0");
  if (length > MAX_BODY_BYTES) return { error: "Request is too large.", status: 413 };
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return { error: "Request is too large.", status: 413 };
  if (!text) return { error: "JSON body is required.", status: 400 };
  try {
    return { value: JSON.parse(text) };
  } catch (err) {
    return { error: "JSON body could not be read.", status: 400 };
  }
}

function json(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}

function corsResponse(origin, response) {
  const headers = new Headers(response.headers);
  if (origin === ALLOWED_ORIGIN) {
    headers.set("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
    headers.set("Vary", "Origin");
    headers.set("Access-Control-Allow-Methods", "GET, PUT, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Sync-Key");
    headers.set("Access-Control-Max-Age", "86400");
  }
  return new Response(response.body, { status: response.status, headers });
}

async function notionFetch(env, path, options) {
  const response = await fetch("https://api.notion.com/v1" + path, {
    method: options.method || "GET",
    headers: {
      Authorization: "Bearer " + env.NOTION_TOKEN,
      "Notion-Version": NOTION_VERSION,
      "Content-Type": "application/json"
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const data = await response.json();
  if (!response.ok) {
    const message = data && data.message ? data.message : "Notion request failed.";
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return data;
}

async function loadDatabase(env) {
  return notionFetch(env, "/databases/" + env.NOTION_DATABASE_ID, { method: "GET" });
}

function findProperty(properties, names, types) {
  const entries = Object.entries(properties || {});
  for (const name of names) {
    const match = entries.find(([key, value]) => key.toLowerCase() === name.toLowerCase() && (!types || types.includes(value.type)));
    if (match) return { name: match[0], schema: match[1] };
  }
  if (types) {
    const match = entries.find(([, value]) => types.includes(value.type));
    if (match) return { name: match[0], schema: match[1] };
  }
  return null;
}

function readTitle(property) {
  if (!property) return "";
  if (property.type === "title") return (property.title || []).map((part) => part.plain_text).join("");
  if (property.type === "rich_text") return (property.rich_text || []).map((part) => part.plain_text).join("");
  return "";
}

function readStatus(property) {
  if (!property) return "";
  if (property.type === "status" && property.status) return property.status.name || "";
  if (property.type === "select" && property.select) return property.select.name || "";
  if (property.type === "checkbox") return property.checkbox ? "Done" : "Not started";
  return "";
}

function readDate(property) {
  if (!property || property.type !== "date" || !property.date) return "";
  return property.date.start || "";
}

function isDone(status, checkbox) {
  if (checkbox && checkbox.type === "checkbox") return Boolean(checkbox.checkbox);
  return /^(done|complete|completed|published)$/i.test(status || "");
}

async function listNotionTasks(env) {
  const database = await loadDatabase(env);
  const titleProp = findProperty(database.properties, ["Name", "Title", "Task"], ["title"]);
  const statusProp = findProperty(database.properties, ["Status", "Done", "Complete"], ["status", "select", "checkbox"]);
  const dateProp = findProperty(database.properties, ["Due", "Due date", "Due Date", "Date"], ["date"]);
  const query = await notionFetch(env, "/databases/" + env.NOTION_DATABASE_ID + "/query", {
    method: "POST",
    body: { page_size: 50 }
  });
  return (query.results || []).map((page) => {
    const props = page.properties || {};
    const title = titleProp ? readTitle(props[titleProp.name]) : "";
    const status = statusProp ? readStatus(props[statusProp.name]) : "";
    const due = dateProp ? readDate(props[dateProp.name]) : "";
    return {
      id: page.id,
      title: title || "Untitled",
      status,
      due,
      done: isDone(status, statusProp ? props[statusProp.name] : null),
      url: page.url || ""
    };
  });
}

async function addNotionTask(env, title, due) {
  const database = await loadDatabase(env);
  const titleProp = findProperty(database.properties, ["Name", "Title", "Task"], ["title"]);
  if (!titleProp) throw new Error("The Notion database has no title property.");
  const dateProp = findProperty(database.properties, ["Due", "Due date", "Due Date", "Date"], ["date"]);
  const properties = {
    [titleProp.name]: { title: [{ text: { content: title } }] }
  };
  if (due && dateProp && /^\d{4}-\d{2}-\d{2}$/.test(due)) {
    properties[dateProp.name] = { date: { start: due } };
  }
  const page = await notionFetch(env, "/pages", {
    method: "POST",
    body: {
      parent: { database_id: env.NOTION_DATABASE_ID },
      properties
    }
  });
  return { id: page.id, title, due: due || "", url: page.url || "" };
}
