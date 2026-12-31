// The Quick note's text. Stays on this laptop.
const { localDay } = require('./dates');

const WAIT_MS = 250;
const MAX = 20000;

function createNote({ store, clearNightly, onChange }) {
  let note = store.note();
  let version = 0;
  let timer = null;

  function flush() {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    try { store.saveNote(note); } catch { timer = setTimeout(flush, 5000); } // disk trouble: try again
  }

  return {
    start() { this.newDay(); },
    stop() { flush(); },
    flush,
    set(text) {
      note = { text: String(text ?? '').slice(0, MAX), day: localDay() };
      if (!timer) timer = setTimeout(flush, WAIT_MS);
    },
    newDay() {
      if (!clearNightly() || !note.text || note.day === localDay()) return;
      note = { text: '', day: localDay() };
      version++;
      timer ||= setTimeout(flush, WAIT_MS);
      onChange();
    },
    view: () => ({ text: note.text, version })
  };
}

module.exports = { createNote };
