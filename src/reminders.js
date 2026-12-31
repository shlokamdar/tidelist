// The pet's reminders: each comes back after its own number of minutes. No Electron in here.
const LOOK_MS = 5000;
const LATER_MIN = 5;
const AWAY_S = 300; // no keys or mouse for this long: wait until someone is back

function createReminders({ list, idleSeconds, onChange, onDue }) {
  const next = new Map(); // key -> when it is due
  let waiting = [];       // due and not answered yet, oldest first
  let timer = null;
  let looked = 0;

  const keyOf = (r) => `${r.every}|${r.text}`;
  const after = (minutes) => Date.now() + minutes * 60000;

  // Follows the settings: new reminders start now, removed ones go.
  function sync() {
    const all = new Map(list().map((r) => [keyOf(r), r]));
    for (const key of next.keys()) if (!all.has(key)) next.delete(key);
    waiting = waiting.filter((key) => all.has(key));
    for (const [key, r] of all) if (!next.has(key)) next.set(key, after(r.every));
    return all;
  }

  function look() {
    const now = Date.now();
    const slept = now - looked > 2 * 60000; // the laptop was asleep: that was a break
    looked = now;
    if (slept) { next.clear(); sync(); onChange(); return; }
    const all = sync();
    const due = [...all].filter(([key]) => now >= next.get(key));
    if (!due.length || idleSeconds() >= AWAY_S) return;
    for (const [key, r] of due) {
      next.set(key, after(r.every));
      if (!waiting.includes(key)) waiting.push(key);
    }
    onChange();
    onDue(due.map(([, r]) => r.text));
  }

  return {
    start() { looked = Date.now(); sync(); timer = setInterval(look, LOOK_MS); },
    stop() { clearInterval(timer); next.clear(); waiting = []; },
    press(command) {
      const key = waiting[0];
      const r = sync().get(key);
      if (!r || !['done', 'later'].includes(command)) return;
      waiting.shift();
      next.set(key, after(command === 'later' ? LATER_MIN : r.every));
      onChange();
    },
    view() {
      const all = sync();
      const [soonest] = [...next].sort((a, b) => a[1] - b[1]);
      return { now: waiting.length ? all.get(waiting[0]).text : null, next: soonest ? { text: all.get(soonest[0]).text, at: soonest[1] } : null };
    }
  };
}

module.exports = { createReminders };
