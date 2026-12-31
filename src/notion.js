// Minimal Notion API client. Runs in the main process only.
const BASE = 'https://api.notion.com/v1/';
const VERSION = '2026-03-11';
const NEEDED = { Task: 'title', Done: 'checkbox', Due: 'date', Type: 'select' };
const TIMEOUT_MS = 20000;
const MAX_RETRIES = 3;
const MAX_WAIT_MS = 60000;
const MIN_GAP_MS = 350; // data source queries are limited to about 3 a second

class NotionError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toTask(page) {
  const p = page.properties || {};
  return {
    id: page.id,
    title: (p.Task?.title || []).map((t) => t.plain_text).join('').trim() || 'Untitled',
    done: p.Done?.checkbox === true,
    due: p.Due?.date?.start || null,
    type: p.Type?.select?.name || null,
    area: p.Area?.select?.name || null,
    edited: page.last_edited_time || null
  };
}

// A subtask is a checklist line on the task's own page.
const toStep = (b) => ({ id: b.id, title: (b.to_do.rich_text || []).map((t) => t.plain_text).join('').trim() || 'Untitled', done: b.to_do.checked === true });
const fromStep = ({ title, done = false }) => ({ object: 'block', type: 'to_do', to_do: { rich_text: [{ type: 'text', text: { content: title } }], checked: done } });

const NOTION_HOSTS = ['app.notion.com', 'www.notion.com', 'notion.com', 'www.notion.so', 'notion.so'];

// Pulls the 32-digit ID out of a copied Notion link. Returns null for anything else.
function parseListLink(text) {
  let url;
  try { url = new URL(String(text ?? '').trim()); } catch { return null; }
  if (url.protocol !== 'https:' || !NOTION_HOSTS.includes(url.hostname)) return null;
  const last = url.pathname.split('/').filter(Boolean).pop() || '';
  const id = /([0-9a-f]{32})$/i.exec(last.replace(/-/g, ''))?.[1];
  return id ? { id: id.toLowerCase(), url: url.href } : null;
}

function errorFor(status, body) {
  if (status === 401) return new NotionError('auth', 'Notion did not accept this key.');
  if (status === 403) return new NotionError('access', 'This key is not allowed to do that. Check its capabilities in Notion.');
  if (status === 404) return new NotionError('access', 'The key works, but it cannot see your task list yet.');
  if (status === 429 || status === 529) return new NotionError('busy', 'Notion is busy right now.');
  if (status >= 500) return new NotionError('server', 'Notion is having trouble.');
  if (body?.code === 'validation_error') return new NotionError('schema', 'Notion rejected this. Check the list still has Task, Done, Due and Type.');
  return new NotionError('other', `Notion returned an error (${status}).`);
}

function createClient({ fetch, getKey, getSource, wait = sleep }) {
  let queue = Promise.resolve();
  let last = 0;

  async function attempt(method, path, body, key) {
    let res;
    let json = null;
    try {
      res = await fetch(BASE + path, {
        method,
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          Authorization: `Bearer ${key}`,
          'Notion-Version': VERSION,
          'Content-Type': 'application/json'
        },
        body: body ? JSON.stringify(body) : undefined
      });
      json = await res.json().catch((err) => { if (res.ok) throw err; return null; });
    } catch {
      // The original error is dropped on purpose, so no request detail is ever logged.
      throw new NotionError('offline', 'Cannot reach Notion.');
    }
    return { res, json };
  }

  // One request at a time, spaced out, with retries for 429/529 (any method,
  // because Notion did not process those) and 5xx (reads only).
  function request(method, path, body, { key = getKey(), readOnly = false } = {}) {
    const run = async () => {
      for (let n = 0; ; n++) {
        const gap = last + MIN_GAP_MS - Date.now();
        if (gap > 0) await wait(gap);
        last = Date.now();
        const { res, json } = await attempt(method, path, body, key);
        if (res.ok) return json;
        const limited = res.status === 429 || res.status === 529;
        const blocked = json?.code === 'public_api_request_blocked';
        const canRetry = !blocked && (limited || (readOnly && res.status >= 500));
        const after = Number.parseInt(res.headers.get('retry-after'), 10);
        const backoff = 1000 * 2 ** n * (0.75 + Math.random() / 2);
        const delay = Math.max(Number.isFinite(after) ? after * 1000 : 0, backoff);
        // A longer wait than a minute is left to the next scheduled refresh.
        if (!canRetry || n >= MAX_RETRIES || delay > MAX_WAIT_MS * 1.5) throw errorFor(res.status, json);
        await wait(delay);
      }
    };
    const result = queue.then(run, run);
    queue = result.catch(() => {});
    return result;
  }

  // Reads one object, or null if this ID is not one of those (or not shared).
  async function find(path, key) {
    try {
      return await request('GET', path, null, { readOnly: true, key });
    } catch (err) {
      if (err.kind === 'access' || err.kind === 'schema') return null;
      throw err;
    }
  }

  return {
    // A link points at a database (or a page holding one); tasks live in its data source.
    async findDataSource(id, key) {
      const ids = [];
      const addFrom = (db) => ids.push(...(db?.data_sources || []).map((d) => d.id));
      const db = await find(`databases/${id}`, key);
      if (db) addFrom(db);
      else {
        const blocks = await find(`blocks/${id}/children?page_size=100`, key);
        for (const b of blocks?.results || []) if (b.type === 'child_database') addFrom(await find(`databases/${b.id}`, key));
        if (!blocks) ids.push(id); // perhaps the link is to the data source itself
      }
      let seen = false;
      for (const source of ids) {
        const found = await find(`data_sources/${source}`, key);
        if (!found) continue;
        seen = true;
        if (Object.entries(NEEDED).every(([name, type]) => found.properties?.[name]?.type === type)) return found.id;
      }
      if (seen) throw new NotionError('schema', 'That list does not have Task, Done, Due and Type as expected.');
      throw new NotionError('access', 'The key works, but it cannot see your task list yet.');
    },

    async listOpenTasks({ key, source = getSource() } = {}) {
      const tasks = new Map();
      let cursor;
      do {
        const page = await request('POST', `data_sources/${source}/query`, {
          filter: { property: 'Done', checkbox: { equals: false } },
          sorts: [{ property: 'Due', direction: 'ascending' }],
          page_size: 100,
          ...(cursor ? { start_cursor: cursor } : {})
        }, { readOnly: true, ...(key ? { key } : {}) });
        for (const row of page.results) if (row.object === 'page') tasks.set(row.id, toTask(row));
        cursor = page.has_more ? page.next_cursor : null;
      } while (cursor);
      return [...tasks.values()];
    },

    async addTask({ title, due, type, area, steps }) {
      return toTask(await request('POST', 'pages', {
        parent: { type: 'data_source_id', data_source_id: getSource() },
        properties: {
          Task: { title: [{ type: 'text', text: { content: title } }] },
          Done: { checkbox: false },
          ...(due ? { Due: { date: { start: due } } } : {}), // a plain date stays a plain date
          ...(type ? { Type: { select: { name: type } } } : {}),
          ...(area ? { Area: { select: { name: area } } } : {})
        },
        ...(steps?.length ? { children: steps.map(fromStep) } : {})
      }));
    },

    async setDone(id, done) {
      await request('PATCH', `pages/${encodeURIComponent(id)}`, { properties: { Done: { checkbox: done } } });
    },

    // Only what changed is sent, so everything else on the page stays as it is.
    async updateTask(id, { title, due, type }) {
      await request('PATCH', `pages/${encodeURIComponent(id)}`, {
        properties: {
          ...(title !== undefined ? { Task: { title: [{ type: 'text', text: { content: title } }] } } : {}),
          ...(due !== undefined ? { Due: { date: due ? { start: due } : null } } : {}),
          ...(type !== undefined ? { Type: { select: { name: type } } } : {})
        }
      });
    },

    async listSteps(id) {
      const steps = [];
      let cursor;
      do {
        const page = await request('GET', `blocks/${encodeURIComponent(id)}/children?page_size=100${cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : ''}`, null, { readOnly: true });
        steps.push(...page.results.filter((b) => b.type === 'to_do').map(toStep));
        cursor = page.has_more ? page.next_cursor : null;
      } while (cursor);
      return steps;
    },
    async addStep(id, title) {
      const added = await request('PATCH', `blocks/${encodeURIComponent(id)}/children`, { children: [fromStep({ title })] });
      return toStep(added.results.find((b) => b.type === 'to_do'));
    },
    async setStep(_id, stepId, done) {
      await request('PATCH', `blocks/${encodeURIComponent(stepId)}`, { to_do: { checked: done } });
    },
    async removeStep(_id, stepId) {
      await request('DELETE', `blocks/${encodeURIComponent(stepId)}`);
    }
  };
}

module.exports = { createClient, NotionError, parseListLink };
