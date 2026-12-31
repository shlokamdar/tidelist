// Tasks kept in a file on this laptop. Offers the same three calls as the
// Notion client, so the rest of the app does not care which one it talks to.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { writeSafe } = require('./files');
const { localDay, dayOf } = require('./dates');

const KEEP = 7;
const MAX_TASKS = 20000;
const MAX_STEPS = 100;
const BACKUP = /^tasks-(\d{4}-\d{2}-\d{2})\.json$/;
const BEFORE = 'before-last-restore.json';

const text = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const time = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);

const cleanStep = (raw) => {
  const title = text(raw?.title, 2000);
  return title && { id: text(raw.id, 100) || randomUUID(), title, done: raw.done === true };
};

// Accepts only the fields we know, whatever the file holds.
function cleanTask(raw) {
  const title = text(raw?.title, 2000);
  if (!title) return null;
  const done = raw.done === true;
  return {
    id: text(raw.id, 100) || randomUUID(),
    title, done,
    due: typeof raw.due === 'string' && dayOf(raw.due) ? raw.due : null,
    type: text(raw.type, 100), area: text(raw.area, 100),
    created: time(raw.created), doneAt: done ? time(raw.doneAt) : null,
    steps: (Array.isArray(raw.steps) ? raw.steps : []).slice(0, MAX_STEPS).map(cleanStep).filter(Boolean)
  };
}

function parse(json) {
  const data = JSON.parse(json);
  if (!Array.isArray(data?.tasks) || data.tasks.length > MAX_TASKS) throw new Error('not a task file');
  return data.tasks.map(cleanTask).filter(Boolean);
}
const format = (tasks) => JSON.stringify({ app: 'tidelist', version: 1, tasks }, null, 1);
const sameSteps = (a, b) => JSON.stringify(a.steps.map((s) => [s.title, s.done])) === JSON.stringify(b.steps.map((s) => [s.title, s.done]));
const sameTask = (t) => JSON.stringify([t.title.toLowerCase(), dayOf(t.due), t.type]);

function createLocal(dir) {
  const file = path.join(dir, 'laptop-tasks.json');
  const backups = path.join(dir, 'backups');
  let tasks = null;
  let notice = null;

  const listBackups = () => {
    try { return fs.readdirSync(backups).filter((n) => BACKUP.test(n)).sort().reverse(); } catch { return []; }
  };

  // Once a day, before the first change, keep a copy of the list as it was.
  function dailyBackup() {
    const target = path.join(backups, `tasks-${localDay()}.json`);
    if (!fs.existsSync(file) || fs.existsSync(target)) return;
    writeSafe(target, fs.readFileSync(file));
    for (const old of listBackups().slice(KEEP)) fs.rmSync(path.join(backups, old));
  }

  function load() {
    if (tasks) return tasks;
    if (!fs.existsSync(file)) return (tasks = []);
    const json = fs.readFileSync(file, 'utf8'); // unreadable is an error, not an empty list
    try {
      tasks = parse(json);
    } catch {
      // Keep the damaged file and use the newest good backup.
      fs.renameSync(file, path.join(dir, `laptop-tasks.damaged-${Date.now()}.json`));
      for (const name of listBackups()) {
        try { tasks = parse(fs.readFileSync(path.join(backups, name), 'utf8')); } catch { continue; }
        writeSafe(file, format(tasks));
        notice = `Your task file was damaged, so the backup from ${BACKUP.exec(name)[1]} was restored. The damaged file was kept.`;
        return tasks;
      }
      tasks = [];
      notice = 'Your task file was damaged and there was no backup. The damaged file was kept.';
      return tasks;
    }
    dailyBackup();
    return tasks;
  }

  function save(next) {
    dailyBackup();
    writeSafe(file, format(next));
    tasks = next; // only once it is safely on the disk
  }

  const change = (id, fn) => save(load().map((t) => (t.id === id ? fn(t) : t)));

  const guard = async (fn) => {
    try { return await fn(); } catch { throw Object.assign(new Error('This laptop could not read or save the task file.'), { kind: 'disk' }); }
  };

  return {
    listOpenTasks: () => guard(() => load().filter((t) => !t.done)),
    addTask: ({ title, due, type, area, steps }) => guard(() => {
      const task = cleanTask({ title, due, type, area, steps, created: new Date().toISOString() });
      save([...load(), task]);
      return task;
    }),
    setDone: (id, done) => guard(() => {
      save(load().map((t) => (t.id === id ? { ...t, done, doneAt: done ? new Date().toISOString() : null } : t)));
    }),
    updateTask: (id, { title, due, type }) => guard(() => {
      change(id, (t) => cleanTask({ ...t, title: title ?? t.title, due: due === undefined ? t.due : due, type: type ?? t.type }));
    }),
    listSteps: (id) => guard(() => load().find((t) => t.id === id)?.steps || []),
    addStep: (id, title) => guard(() => {
      const step = cleanStep({ title });
      change(id, (t) => ({ ...t, steps: [...t.steps, step] }));
      return step;
    }),
    setStep: (id, stepId, done) => guard(() => {
      change(id, (t) => ({ ...t, steps: t.steps.map((s) => (s.id === stepId ? { ...s, done } : s)) }));
    }),
    removeStep: (id, stepId) => guard(() => {
      change(id, (t) => ({ ...t, steps: t.steps.filter((s) => s.id !== stepId) }));
    }),
    finishedToday: () => { try { return load().filter((t) => t.done && dayOf(t.doneAt) === localDay()); } catch { return []; } },
    exportText: () => format(load()),

    // Adds what is new. A task you already have is always left as it is.
    importText(json) {
      const incoming = parse(json);
      const mine = load();
      const ids = new Map(mine.map((t) => [t.id, t]));
      const known = new Set(mine.map(sameTask));
      const added = [];
      let same = 0;
      let different = 0;
      for (const t of incoming) {
        const own = ids.get(t.id);
        if (own) { if (sameTask(own) === sameTask(t) && own.done === t.done && sameSteps(own, t)) same++; else different++; }
        else if (known.has(sameTask(t))) same++;
        else { added.push(t); ids.set(t.id, t); }
      }
      if (added.length) save([...mine, ...added]);
      return { added: added.length, same, different };
    },

    backups() {
      const names = listBackups();
      if (fs.existsSync(path.join(backups, BEFORE))) names.push(BEFORE);
      return names.flatMap((name) => {
        try {
          return [{ name, day: BACKUP.exec(name)?.[1] || null, open: parse(fs.readFileSync(path.join(backups, name), 'utf8')).filter((t) => !t.done).length }];
        } catch { return []; }
      });
    },
    restore(name) {
      if (name !== BEFORE && !BACKUP.test(name)) throw new Error('unknown backup');
      const wanted = parse(fs.readFileSync(path.join(backups, name), 'utf8'));
      writeSafe(path.join(backups, BEFORE), format(load())); // so a restore can be undone
      save(wanted);
      return wanted.filter((t) => !t.done).length;
    },
    takeNotice() { const n = notice; notice = null; return n; }
  };
}

module.exports = { createLocal, sameTask };
