// Writes a prompt for an image maker, so new icons match a card's colours.
// docs/icons.js is a copy of this file, for the website.
{
  const tidy = (text, max) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

  // colours: what palette() in colour.js gives.
  function iconPrompt(colours, { idea = '', names = '', tile = false } = {}) {
    const c = Object.fromEntries(['card', 'text', 'muted', 'accent'].map((k) => [k, colours[k].toUpperCase()]));
    const list = String(names).split(/[,\n]/).map((n) => tidy(n, 40)).filter(Boolean).slice(0, 20);
    const theme = tidy(idea, 80) || 'the sea';
    return [
      `Design a matching set of ${list.length || 6} icons for folders on a computer desktop.`,
      `Theme: ${theme}. Give each icon its own simple subject from this theme${list.length ? ', for these folders:' : '.'}${list.map((n, i) => `\n${i + 1}. ${n}`).join('')}`,
      'Style: thin, even outlines with rounded ends. Simple, calm and friendly. No solid fills, gradients, shadows, 3D effects or text. Use the same line thickness, size and empty space for every icon, and keep each one clear at 48 pixels.',
      `Use only these colours:\n- Main outlines: ${c.accent}\n- One or two small details in each icon: ${c.muted}\n- Tiny highlights: ${c.text}`,
      tile ? `Background: a rounded square in ${c.card} behind each icon, and nothing outside it.`
        : `Background: fully transparent. The icons will sit next to cards in ${c.card}, so they should look like one set with them.`,
      'Output: each icon as its own square PNG, 1024 x 1024 pixels. If you can only make one image, put the icons in an even grid with wide gaps, so they can be cut apart.'
    ].join('\n\n');
  }

  const icons = { iconPrompt };
  if (typeof module === 'object') module.exports = icons; else window.icons = icons;
}
