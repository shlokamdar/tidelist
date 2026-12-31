// Holds the task list and keeps it in step with Notion or the file on this laptop. No Electron in here.
const { buildLists } = require('./lists');
const { localDay, isRealDay } = require('./dates');

const UNDO_MS = 5000;
const SETTLE_MS = 30000; // Notion queries can lag a little behind a change
const MAX_TITLE = 500;

function createModel({ client, cache, saveCache, onChange }) {
  let tasks = cache?.tasks || null;
  let savedAt = cache?.savedAt || null;
  let problem = null;            // { kind, message }
  let refreshing = null;
  let changes = 0;               // bumps on every local change
  const ticked = new Map();      // id -> { task, timer }: struck through, Undo showing
  const finished = new Map(); // id -> { ...task, doneDay }: done today, for "keep until midnight"
  for (const t of cache?.finished || []) finished.set(t.id, { ...t, doneDay: t.doneDay || localDay() });
  const recent = new Map();      // id -> { task, done, until }: our own latest changes

  const persist = () => saveCache({ tasks, savedAt, finished: [...finished.values()].filter((t) => t.doneDay === localDay()) });
  const fail = (err) => { problem = { kind: err.kind || 'other', message: err.kind ? err.message : 'Something went wrong.' }; };

  function remember(task, done) {
    recent.set(task.id, { task, done, until: Date.now() + SETTLE_MS });
  }

  function settle(list) {
    const byId = new Map(list.map((t) => [t.id, t]));
    for (const [id, r] of recent) {
      if (Date.now() > r.until) recent.delete(id);
      else if (r.done) byId.delete(id);
      else if (!byId.has(id)) byId.set(id, r.task);
    }
    return [...byId.values()];
  }

  async function runRefresh() {
    for (;;) {
      const before = changes;
      try {
        const list = await client.listOpenTasks();
        if (before !== changes) continue; // something changed meanwhile: this answer is stale
        tasks = settle(list);
        for (const t of tasks) finished.delete(t.id); // reopened somewhere else
        savedAt = Date.now();
        problem = null;
        persist();
      } catch (err) {
        fail(err);
      }
      return;
    }
  }

  function refresh() {
    if (!refreshing) {
      refreshing = runRefresh().finally(() => { refreshing = null; onChange(); });
      onChange();
    }
    return refreshing;
  }

  function dropTick(id) {
    clearTimeout(ticked.get(id)?.timer);
    ticked.delete(id);
  }

  async function add(title, due, type) {
    const clean = String(title ?? '').trim().slice(0, MAX_TITLE);
    if (!clean) return { ok: false, message: 'Type a name first.' };
    if (!isRealDay(due)) return { ok: false, message: 'Pick a date.' };
    try {
      const task = await client.addTask({ title: clean, due, type });
      changes++;
      remember(task, false);
      tasks = [...(tasks || []), task];
      persist();
      onChange();
      refresh();
      return { ok: true };
    } catch (err) {
      return { ok: false, message: `Not saved. ${err.kind ? err.message : 'Something went wrong.'}` };
    }
  }

  return {
    refresh,
    addTask: (title) => add(title, localDay(), 'To-do'),
    addDeadline: (title, date) => add(title, String(date ?? ''), 'Deadline'),

    async tick(id) {
      const task = tasks?.find((t) => t.id === id);
      if (!task || ticked.has(id)) return { ok: true };
      changes++;
      remember(task, true);
      tasks = tasks.filter((t) => t.id !== id);
      ticked.set(id, { task, timer: setTimeout(() => { ticked.delete(id); onChange(); }, UNDO_MS) });
      onChange();
      try {
        await client.setDone(id, true);
        changes++;
        if (recent.get(id)?.done) finished.set(id, { ...task, doneDay: localDay() });
        persist();
        refresh();
        return { ok: true };
      } catch (err) {
        changes++;
        // If Undo was pressed meanwhile, the task is already back.
        if (recent.get(id)?.done) {
          dropTick(id);
          recent.delete(id);
          tasks = [...tasks, task];
        }
        onChange();
        return { ok: false, message: `Not marked done. ${err.kind ? err.message : ''}`.trim() };
      }
    },

    async undo(id) {
      const task = ticked.get(id)?.task || finished.get(id);
      if (!task) return { ok: true };
      changes++;
      dropTick(id);
      finished.delete(id);
      remember(task, false);
      tasks = [...tasks, task];
      onChange();
      try {
        await client.setDone(id, false);
        changes++;
        persist();
        refresh();
        return { ok: true };
      } catch (err) {
        changes++;
        recent.delete(id);
        refresh(); // show whatever Notion really has
        return { ok: false, message: `Undo was not saved. ${err.kind ? err.message : ''}`.trim() };
      }
    },

    view(options) {
      const today = localDay();
      const lists = buildLists({
        open: tasks || [],
        ticked: [...ticked.values()].map((e) => e.task),
        finished: [...finished.values()].filter((t) => t.doneDay === today && !ticked.has(t.id))
      }, today, options);
      return { ...lists, loaded: tasks !== null, refreshing: !!refreshing, problem, savedAt };
    },

    dispose() { for (const id of [...ticked.keys()]) dropTick(id); }
  };
}

module.exports = { createModel };
