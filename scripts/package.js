// Builds the ready-to-run Windows folder: dist/Notion Desk Widget-win32-x64
const path = require('node:path');
const root = path.join(__dirname, '..');

(async () => {
  const { packager } = await import('@electron/packager');
  const out = await packager({
    dir: root,
    out: path.join(root, 'dist'),
    platform: 'win32',
    arch: 'x64',
    overwrite: true,
    asar: true,
    prune: true,
    // Only the app itself is shipped. Tests, the mock and docs stay out.
    ignore: (file) => file !== '' && !/^\/(src(\/|$)|package\.json$)/.test(file),
    win32metadata: { CompanyName: 'Personal', FileDescription: 'Notion Desk Widget' }
  });
  console.log('Packaged to', out[0]);
})().catch((err) => { console.error(err); process.exit(1); });
