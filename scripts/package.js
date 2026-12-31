// Builds the ready-to-run Windows folder: dist/Tidelist-win32-x64
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');

const KEEP = [
  /^\/(package\.json|src(\/.*)?)$/,
  /^\/node_modules(\/(koffi|@koromix)?)?$/,
  /^\/node_modules\/koffi\/(package\.json|LICENSE\.txt|[^/]+\.c?js|lib(\/.*)?|src|src\/koffi|src\/koffi\/(index\.cjs|src|src\/static\.cjs))$/,
  /^\/node_modules\/@koromix\/koffi-win32-x64(\/.*)?$/
];

// Stops here if a file of koffi was left out. The app would still start, but
// without it nothing that needs Windows (such as Win+D) works.
function checkKoffi(archive) {
  const asar = require('@electron/asar');
  const has = (file) => { try { return !!asar.statFile(archive, file); } catch { return false; } };
  const read = (file) => {
    if (!has(file)) throw new Error(`The package is missing ${file}`);
    const code = asar.extractFile(archive, file).toString();
    for (const [, next] of code.matchAll(/require\(["'](\.[^"']+)["']\)/g)) {
      const target = path.join(path.dirname(file), next);
      if (!target.endsWith('.node')) read(target);
      else if (!fs.existsSync(path.join(`${archive}.unpacked`, target))) throw new Error(`The package is missing ${target}`);
    }
  };
  read(path.join('node_modules', 'koffi', 'index.cjs'));
  read(path.join('node_modules', '@koromix', 'koffi-win32-x64', 'index.js'));
}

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
    win32metadata: { CompanyName: 'Personal', FileDescription: 'Tidelist' }
  });
  checkKoffi(path.join(out[0], 'resources', 'app.asar'));
  // The app is in English, so leave out about 50 other browser languages.
  const locales = path.join(out[0], 'locales');
  for (const f of fs.readdirSync(locales)) if (!/^en-(US|GB)\.pak/.test(f)) fs.rmSync(path.join(locales, f));
  console.log('Packaged to', out[0]);
})().catch((err) => { console.error(err); process.exit(1); });
