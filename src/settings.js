// The look and the cards: defaults, and a check that keeps whatever is in the
// settings file (or comes from the settings window) within what is allowed.
const fs = require('node:fs');
const path = require('node:path');
const { isRealDay } = require('./dates');

const ORDER = ['today', 'deadlines', 'moon', 'playing', 'countdown', 'note', 'week', 'clock', 'timer', 'pet'];
const folder = path.join(__dirname, 'cards');
const CARDS = new Map(fs.readdirSync(folder).filter((f) => f.endsWith('.js')).map((f) => require(path.join(folder, f))).map((c) => [c.id, c]));
const IDS = [...ORDER, ...[...CARDS.keys()].filter((id) => !ORDER.includes(id))];

const DEFAULT_LOOK = { colour: '#182534', transparency: 0, corners: 20, text: 'medium', columns: 1, side: 'right', textColour: 'auto' };

const oneOf = (v, list, otherwise) => (list.includes(v) ? v : otherwise);
const number = (v, low, high, otherwise) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(high, Math.max(low, v))) : otherwise);
const colour = (v, otherwise) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : otherwise);

function cleanLook(raw) {
  const d = DEFAULT_LOOK;
  return {
    colour: colour(raw?.colour, d.colour),
    transparency: number(raw?.transparency, 0, 100, d.transparency),
    corners: number(raw?.corners, 0, 28, d.corners),
    text: oneOf(raw?.text, ['small', 'medium', 'large'], d.text),
    columns: oneOf(raw?.columns, [1, 2, 3, 4], d.columns),
    side: oneOf(raw?.side, ['left', 'right'], d.side),
    textColour: oneOf(raw?.textColour, ['auto', 'light', 'dark'], d.textColour)
  };
}

function cleanOption(option, value) {
  if (option.choices) return oneOf(value, option.choices.map(([v]) => v), option.value);
  if (option.toggle) return typeof value === 'boolean' ? value : option.value;
  if (option.reminders) {
    return (Array.isArray(value) ? value : option.value)
      .filter((x) => typeof x?.text === 'string' && x.text.trim() && Number.isInteger(x.every) && x.every >= 1 && x.every <= 1440)
      .slice(0, option.reminders)
      .map((x) => ({ text: x.text.trim().slice(0, 80), every: x.every }));
  }
  if (option.zones) {
    return (Array.isArray(value) ? value : [])
      .filter((x) => typeof x?.name === 'string' && x.name.trim() && CARDS.get('clock').isZone(x.zone))
      .slice(0, option.zones)
      .map((x) => ({ name: x.name.trim().slice(0, 60), zone: x.zone }));
  }
  if (option.dates) {
    return (Array.isArray(value) ? value : [])
      .filter((x) => typeof x?.name === 'string' && x.name.trim() && isRealDay(String(x.date)))
      .slice(0, option.dates)
      .map((x) => ({ name: x.name.trim().slice(0, 80), date: x.date, yearly: x.yearly === true }));
  }
  return option.value;
}

function cleanCard(id, raw) {
  const card = CARDS.get(id);
  const bool = (v, otherwise) => (typeof v === 'boolean' ? v : otherwise);
  return {
    id,
    on: bool(raw?.on, card.on),
    colour: colour(raw?.colour, null), // null: match the theme
    compact: bool(raw?.compact, false),
    title: typeof raw?.title === 'string' ? raw.title.trim().slice(0, 40) : '', // empty: the usual name
    hideTitle: bool(raw?.hideTitle, !!card.hideTitle),
    options: Object.fromEntries(Object.entries(card.options).map(([name, option]) => [name, cleanOption(option, raw?.options?.[name])]))
  };
}

// Always returns every known card exactly once, in the saved order.
function cleanCards(raw) {
  const saved = new Map();
  for (const c of Array.isArray(raw) ? raw : []) if (CARDS.has(c?.id) && !saved.has(c.id)) saved.set(c.id, c);
  return [...saved.keys(), ...IDS.filter((id) => !saved.has(id))].map((id) => cleanCard(id, saved.get(id)));
}

module.exports = { CARDS, DEFAULT_LOOK, cleanLook, cleanCards };
