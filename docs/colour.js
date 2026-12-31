// Works out readable colours for a card. Used by the widget and the settings window.
// docs/colour.js is a copy of this file, for the website.
{
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const hex = (c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  const mix = (a, b, t) => { const [x, y] = [rgb(a), rgb(b)]; return hex(x.map((v, i) => v + (y[i] - v) * t)); };
  const luminance = (c) => rgb(c)
    .map((v) => v / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

  const LIGHT = ['#ECEEF1', '#FFFFFF'];
  const DARK = ['#1B232D', '#000000'];
  const readable = 4.5;

  // mode: auto, light or dark text. transparency: 0 to 100.
  function palette(card, mode, transparency) {
    const bg = card.toLowerCase();
    let tones = mode === 'light' ? LIGHT : DARK;
    if (mode === 'auto') tones = contrast(LIGHT[1], bg) >= contrast(DARK[1], bg) ? LIGHT : DARK;
    const text = contrast(tones[0], bg) >= readable ? tones[0] : tones[1];
    const light = tones === LIGHT;
    const reach = (start) => { // move a colour towards the text until it can be read
      for (let t = 0; t < 1; t += 0.1) { const c = mix(start, text, t); if (contrast(c, bg) >= readable) return c; }
      return text;
    };
    const clear = transparency >= 30;
    const result = {
      card: bg, text,
      muted: reach(mix(text, bg, clear ? 0.12 : 0.3)),
      line: clear ? `${text}55` : mix(text, bg, 0.84), // see-through lines get a fainter outline too
      accent: reach(light ? '#9CBDEB' : '#2B5C9E'),
      coral: reach(light ? '#EE9C8F' : '#A93A28'),
      // An outline in the opposite tone, for see-through cards and hard-to-read choices.
      outline: clear || contrast(text, bg) < readable ? (light ? '#05090E' : '#FFFFFF') : null,
      // Never fully zero: Windows may let clicks fall through completely clear pixels.
      alpha: Math.max(0.01, 1 - transparency / 100)
    };
    result.onAccent = contrast('#101820', result.accent) >= contrast('#FFFFFF', result.accent) ? '#101820' : '#FFFFFF';
    if (bg === '#182534' && light && !clear) Object.assign(result, { muted: '#A6B4C5', line: '#2A3B4F' });
    return result;
  }

  // What someone typed, such as 9CBDEB or #abc, as #9cbdeb. Null if it is not a colour.
  function readHex(text) {
    const [, digits] = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(text).trim()) || [];
    if (!digits) return null;
    return `#${digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits}`.toLowerCase();
  }

  const colour = { palette, contrast, readHex };
  if (typeof module === 'object') module.exports = colour; else window.colour = colour;
}
