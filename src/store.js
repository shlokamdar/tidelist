// Small JSON files in the app's own data folder, plus the encrypted key.
const fs = require('node:fs');
const path = require('node:path');

function createStore(dir, safeStorage) {
  const file = (name) => path.join(dir, name);

  function write(name, data) {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = file(`${name}.tmp`);
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file(name)); // a crash can never leave half a file
  }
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
