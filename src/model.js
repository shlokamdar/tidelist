// Holds the task list and keeps it in step with Notion or the file on this laptop. No Electron in here.
const { buildLists } = require('./lists');
const { localDay, dayOf, isRealDay } = require('./dates');

const UNDO_MS = 5000;
const SETTLE_MS = 30000; // Notion queries can lag a little behind a change
const MAX_TITLE = 500;
const MAX_STEPS = 100;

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

  const steps = new Map(Object.entries(cache?.steps || {})); // task id -> { list, edited }: its subtasks
  let disposed = false;
  let loadingSteps = false;

  const persist = () => {
    const kept = [...finished.values()].filter((t) => t.doneDay === localDay());
    const known = [...(tasks || []), ...[...ticked.values()].map((e) => e.task), ...kept].filter((t) => steps.has(t.id));
    saveCache({ tasks, savedAt, finished: kept, steps: Object.fromEntries(known.map((t) => [t.id, steps.get(t.id)])) });
  };
  const fail = (err) => { problem = { kind: err.kind || 'other', message: err.kind ? err.message : 'Something went wrong.' }; };

  function remember(task, done, edited = !!recent.get(task.id)?.edited) {
    recent.set(task.id, { task, done, edited, until: Date.now() + SETTLE_MS });
  }

  function settle(list) {
    const byId = new Map(list.map((t) => [t.id, t]));
    for (const [id, r] of recent) {
      if (Date.now() > r.until) recent.delete(id);
      else if (r.done) byId.delete(id);
      else if (!byId.has(id)) byId.set(id, r.task);
      else if (r.edited) byId.set(id, { ...byId.get(id), title: r.task.title, due: r.task.due, type: r.task.type });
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
        for (const t of tasks) if (t.steps) steps.set(t.id, { list: t.steps, edited: null }); // kept with the task on this laptop
        persist();
        loadSteps();
      } catch (err) {
        fail(err);
      }
      return;
    }
  }

  // Notion keeps subtasks on each task's page, so they are read one page at a
  // time, and only for pages that changed since the last look.
  async function loadSteps() {
    if (loadingSteps) return;
    loadingSteps = true;
    try {
      const today = localDay();
      const near = (t) => (!t.due || t.due.slice(0, 10) <= today || t.type === 'Deadline' ? 0 : 1);
      for (const { id } of [...tasks].sort((a, b) => near(a) - near(b))) {
        const task = tasks.find((t) => t.id === id);
        if (disposed) return;
        if (!task || task.steps || (steps.has(id) && steps.get(id).edited === task.edited)) continue;
        await readSteps(task);
        onChange();
      }
      persist();
    } catch { /* tried again at the next refresh */ } finally { loadingSteps = false; }
  }

  async function readSteps(task) {
    const before = changes;
    const list = (await client.listSteps(task.id)).slice(0, MAX_STEPS);
    if (disposed || before !== changes) return;
    // Notion gives edit times in whole minutes, so a very fresh one is not trusted yet.
    const fresh = !task.edited || Date.now() - Date.parse(task.edited) < 2 * 60000;
    steps.set(task.id, { list, edited: fresh ? null : task.edited });
  }

  // Shows a change to a task's subtasks at once, and takes it back if saving fails.
  async function changeSteps(id, next, save, failed) {
    const old = steps.get(id);
    const task = tasks?.find((t) => t.id === id);
    if (!task || !old) return { ok: false, message: 'The subtasks are not loaded yet.' };
    changes++;
    const put = (list) => {
      steps.set(id, { list, edited: null });
      tasks = tasks.map((t) => (t.id === id && t.steps ? { ...t, steps: list } : t));
      onChange();
    };
    put(next(old.list));
    try {
      const made = await save();
      changes++;
      if (made) put([...steps.get(id).list, made]);
      persist();
      return { ok: true };
    } catch (err) {
      changes++;
      put(old.list);
      return { ok: false, message: `${failed} ${err.kind ? err.message : ''}`.trim() };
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

    async edit(id, { title, due, deadline }) {
      const task = tasks?.find((t) => t.id === id);
      if (!task) return { ok: false, message: 'This task is no longer open.' };
      const clean = String(title ?? '').trim().slice(0, MAX_TITLE);
      if (!clean) return { ok: false, message: 'Type a name first.' };
      if (due && !isRealDay(String(due))) return { ok: false, message: 'Pick a date.' };
      const patch = {};
      if (clean !== task.title) patch.title = clean;
      if ((due || null) !== dayOf(task.due)) patch.due = due || null;
      if (!!deadline !== (task.type === 'Deadline')) patch.type = deadline ? 'Deadline' : 'To-do';
      if (!Object.keys(patch).length) return { ok: true };
      try {
        await client.updateTask(id, patch);
      } catch (err) {
        return { ok: false, message: `Not saved. ${err.kind ? err.message : 'Something went wrong.'}` };
      }
      changes++;
      const now = tasks.find((t) => t.id === id);
      if (now) { // it may have been ticked meanwhile
        const next = { ...now, ...patch };
        remember(next, false, true);
        tasks = tasks.map((t) => (t.id === id ? next : t));
      }
      persist();
      onChange();
      refresh();
      return { ok: true };
    },

    // Called when a task is opened, so its subtasks are up to date.
    async openSteps(id) {
      const task = tasks?.find((t) => t.id === id);
      if (!task || task.steps) return { ok: true };
      try {
        await readSteps(task);
        onChange();
        return { ok: true };
      } catch (err) {
        return { ok: false, message: `Subtasks not loaded. ${err.kind ? err.message : ''}`.trim() };
      }
    },
    addStep(id, title) {
      const clean = String(title ?? '').trim().slice(0, MAX_TITLE);
      if (!clean) return { ok: false, message: 'Type a name first.' };
      if (steps.get(id)?.list.length >= MAX_STEPS) return { ok: false, message: `A task can have up to ${MAX_STEPS} subtasks.` };
      return changeSteps(id, (list) => list, () => client.addStep(id, clean), 'Not saved.');
    },
    setStep(id, stepId, done) {
      if (!steps.get(id)?.list.some((x) => x.id === stepId)) return { ok: true };
      return changeSteps(id, (list) => list.map((x) => (x.id === stepId ? { ...x, done } : x)), () => client.setStep(id, stepId, done), 'Not saved.');
    },
    removeStep(id, stepId) {
      if (!steps.get(id)?.list.some((x) => x.id === stepId)) return { ok: true };
      return changeSteps(id, (list) => list.filter((x) => x.id !== stepId), async () => { await client.removeStep(id, stepId); }, 'Not removed.');
    },
    stepsOf: (id) => steps.get(id)?.list,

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
      const byId = new Map([...(tasks || []), ...[...ticked.values()].map((e) => e.task)].map((t) => [t.id, t]));
      const full = (r) => {
        const t = byId.get(r.id) || finished.get(r.id);
        return { ...r, day: dayOf(t?.due), deadline: t?.type === 'Deadline', steps: steps.get(r.id)?.list || null };
      };
      return { today: lists.today.map(full), deadlines: lists.deadlines.map(full), week: lists.week.map((d) => ({ ...d, tasks: d.tasks.map(full) })), loaded: tasks !== null, refreshing: !!refreshing, problem, savedAt };
    },

    dispose() { disposed = true; for (const id of [...ticked.keys()]) dropTick(id); }
  };
}

module.exports = { createModel };
