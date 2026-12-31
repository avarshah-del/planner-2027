const ALLOWED_ORIGIN = "https://avarshah-del.github.io";
const MAX_BODY_BYTES = 750000;
const MAX_TITLE = 200;
const NOTION_VERSION = "2022-06-28";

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
  return pathname === "/v1/status" || pathname === "/v1/planner" || pathname === "/v1/notion/tasks";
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
