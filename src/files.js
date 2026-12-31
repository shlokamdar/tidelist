// Writes a file so that a crash or power cut leaves either the old or the new
// version, never half of one.
const fs = require('node:fs');
const path = require('node:path');

function writeSafe(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const handle = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(handle, data);
    fs.fsyncSync(handle); // on the disk before it takes the real name
  } finally {
    fs.closeSync(handle);
  }
  for (let n = 0; ; n++) {
    try { fs.renameSync(tmp, file); return; } catch (err) {
      // Windows virus scanners can hold a file for a moment.
      if (n >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
    }
  }
}

module.exports = { writeSafe };
