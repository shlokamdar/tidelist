// Builds the ready-to-run Windows folder: dist/Notion Desk Widget-win32-x64
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');

const KEEP = [
  /^\/(package\.json|src(\/.*)?)$/,
  /^\/node_modules(\/(koffi|@koromix)?)?$/,
  /^\/node_modules\/koffi\/(package\.json|LICENSE\.txt|[^/]+\.c?js|lib(\/.*)?)$/,
  /^\/node_modules\/@koromix\/koffi-win32-x64(\/.*)?$/
];

(async () => {
  const { packager } = await import('@electron/packager');
  const out = await packager({
    dir: root,
    out: path.join(root, 'dist'),
    platform: 'win32',
    arch: 'x64',
    overwrite: true,
    asar: { unpack: '**/*.node' },
    icon: path.join(root, 'src', 'icon.ico'),
    prune: true,
    extraResource: [path.join(root, 'helper', 'target', 'x86_64-pc-windows-gnu', 'release', 'media-helper.exe')],
    // Only the app itself is shipped. Tests, the mock and docs stay out.
    ignore: (file) => file !== '' && !KEEP.some((re) => re.test(file)),
    win32metadata: { CompanyName: 'Personal', FileDescription: 'Notion Desk Widget' }
  });
  // The app is in English, so leave out about 50 other browser languages.
  const locales = path.join(out[0], 'locales');
  for (const f of fs.readdirSync(locales)) if (!/^en-(US|GB)\.pak/.test(f)) fs.rmSync(path.join(locales, f));
  console.log('Packaged to', out[0]);
})().catch((err) => { console.error(err); process.exit(1); });
