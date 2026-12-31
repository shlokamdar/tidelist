// Writes the icon prompt from the chosen colour. Everything stays in the browser.
{
  const $ = (id) => document.getElementById(id);
  const THEMES = { sea: '#182534', charcoal: '#25282e', sage: '#dde7da', sand: '#f3e9db', blush: '#f5dee3', lavender: '#dfdcf3' };

  function write() {
    const palette = colour.palette($('pick').value, 'auto', 0);
    $('palette').replaceChildren(...[['Cards', palette.card], ['Outlines', palette.accent], ['Details', palette.muted], ['Highlights', palette.text]].map(([name, c]) => {
      const item = document.createElement('li');
      const dot = document.createElement('i');
      dot.style.background = c;
      item.append(dot, `${name} ${c.toUpperCase()}`);
      return item;
    }));
    $('prompt').value = icons.iconPrompt(palette, { idea: $('idea').value, names: $('names').value, tile: $('tile').checked });
    $('copied').textContent = '';
  }
  function use(c) {
    $('pick').value = c;
    $('hex').value = c.toUpperCase();
    $('hex').removeAttribute('aria-invalid');
    write();
  }

  $('pick').addEventListener('input', () => use($('pick').value));
  $('hex').addEventListener('input', () => {
    const c = colour.readHex($('hex').value);
    if (c && $('hex').value.trim().length > 5) { $('pick').value = c; $('hex').removeAttribute('aria-invalid'); write(); }
  });
  $('hex').addEventListener('change', () => {
    const c = colour.readHex($('hex').value);
    if (c) use(c); else $('hex').setAttribute('aria-invalid', 'true');
  });
  for (const id of ['idea', 'names', 'tile']) $(id).addEventListener('input', write);
  document.querySelector('.maker').addEventListener('submit', (e) => e.preventDefault());
  for (const input of document.querySelectorAll('input[name="theme"]')) input.addEventListener('change', () => use(THEMES[input.value]));
  $('copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('prompt').value); $('copied').textContent = 'Copied'; } catch { $('prompt').select(); $('copied').textContent = 'Press Ctrl+C to copy.'; }
  });
  use($('pick').value);
}
