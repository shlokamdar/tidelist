// Decides where tasks live (this laptop or Notion) and moves copies between them.
const { createModel } = require('./model');
const { sameTask } = require('./local');

const REFRESH_MS = 5 * 60 * 1000;

function createTasks({ store, local, notion, settings, saveSettings, onChange }) {
  let model = null;
  let timer = null;
  let running = false;
  let notice = null;
  let toCopy = [];

  const isNotion = () => settings().storage === 'notion';
  const clientFor = (kind) => (kind === 'notion' ? notion : local);

  function open() {
    model?.dispose();
    clearInterval(timer);
    const cloud = isNotion();
    const cache = cloud ? store.cache() : { tasks: null, finished: local.finishedToday() };
    model = createModel({ client: clientFor(settings().storage), cache, saveCache: cloud ? store.saveCache : () => {}, onChange });
    timer = cloud ? setInterval(() => model.refresh(), REFRESH_MS) : null;
    const done = model.refresh();
    if (!cloud) done.then(() => { notice = local.takeNotice() || notice; if (notice) onChange(); });
    return done;
  }

  function close() {
    model?.dispose();
    model = null;
    clearInterval(timer);
  }

  async function openTasks(kind) {
    try { return await clientFor(kind).listOpenTasks(); } catch (err) {
      const saved = kind === 'notion' ? store.cache()?.tasks : null;
      if (saved) return saved;
      throw err;
    }
  }

  const missing = async (list, kind) => {
    const there = new Set((await clientFor(kind).listOpenTasks()).map(sameTask));
    return list.filter((t) => !there.has(sameTask(t)));
  };

  return {
    // Runs only while a card needs tasks.
    start() { if (!running) { running = true; open(); } },
    stop() { running = false; close(); },
    reopen: () => (running ? open() : undefined),
    refresh: () => model?.refresh(),
    model: () => model,
    view: (options) => (model ? { ...model.view(options), storage: settings().storage, notice } : null),
    dismissNotice() { notice = null; onChange(); },

    // Returns how many unfinished tasks could be copied across. Nothing is copied yet.
    async switchTo(kind) {
      const from = settings().storage;
      toCopy = [];
      if (kind === from) return { ok: true, copy: 0 };
      const list = from ? await openTasks(from).catch(() => []) : [];
      saveSettings({ storage: kind });
      if (running) await open();
      onChange();
      try { toCopy = list.length ? await missing(list, kind) : []; } catch { toCopy = list; }
      return { ok: true, copy: toCopy.length };
    },

    // The originals stay where they are. Safe to repeat: what is already there is skipped.
    async copyAcross() {
      const kind = settings().storage;
      let copied = 0;
      try {
        const list = await missing(toCopy, kind);
        for (const t of list) {
          const fields = { title: t.title, due: t.due, type: t.type, area: t.area };
          try { await clientFor(kind).addTask(fields); } catch (err) {
            // A Notion list without an Area property still gets the task.
            if (err.kind !== 'schema' || !t.area) throw err;
            await clientFor(kind).addTask({ ...fields, area: null });
          }
          copied++;
        }
        toCopy = [];
        if (running) await model.refresh();
        return { ok: true, copied };
      } catch (err) {
        if (running) model.refresh();
        return { ok: false, copied, message: `${copied} copied, then it stopped. ${err.kind ? err.message : ''}`.trim() };
      }
    },

    async exportText() {
      if (!isNotion()) return local.exportText();
      return JSON.stringify({ app: 'tidelist', version: 1, tasks: await openTasks('notion') }, null, 1);
    }
  };
}

module.exports = { createTasks };
