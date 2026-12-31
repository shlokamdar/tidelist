// Small JSON files in the app's own data folder, plus the encrypted key.
const fs = require('node:fs');
const path = require('node:path');
const { writeSafe } = require('./files');

function createStore(dir, safeStorage) {
  const file = (name) => path.join(dir, name);

  const write = (name, data) => writeSafe(file(name), data);
  function readJson(name, fallback) {
    try { return JSON.parse(fs.readFileSync(file(name), 'utf8')) ?? fallback; } catch { return fallback; }
  }

  return {
    settings: () => readJson('settings.json', {}),
    saveSettings: (s) => write('settings.json', JSON.stringify(s)),
    cache: () => {
      const c = readJson('tasks.json', null);
      return Array.isArray(c?.tasks) ? c : null;
    },
    saveCache: (c) => write('tasks.json', JSON.stringify(c)),
    note: () => {
      const n = readJson('note.json', null);
      return typeof n?.text === 'string' ? { text: n.text, day: String(n.day) } : { text: '', day: '' };
    },
    saveNote: (n) => write('note.json', JSON.stringify(n)),
    async saveKey(key) {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('encryption unavailable');
      write('key.bin', await safeStorage.encryptStringAsync(key));
    },
    async loadKey() {
      if (!fs.existsSync(file('key.bin'))) return null;
      try { return (await safeStorage.decryptStringAsync(fs.readFileSync(file('key.bin')))).result; } catch { return null; }
    }
  };
}

module.exports = { createStore };
