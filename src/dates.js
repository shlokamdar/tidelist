// Date helpers. A Notion date-only value ("2026-01-05") is a calendar day, not
// an instant, so it is never passed to `new Date(string)` (that would read it
// as UTC midnight and could shift it by a day).
const pad = (n) => String(n).padStart(2, '0');

function localDay(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Notion `start` value -> local calendar day.
function dayOf(start) {
  if (!start) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(start)) return start;
  const d = new Date(start); // has a time and offset, so it is a real instant
  return Number.isNaN(d.getTime()) ? null : localDay(d);
}

// Whole days between two calendar days.
function daysBetween(from, to) {
  const n = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
  return n(to) - n(from);
}

function dueLabel(day, today) {
  if (!day) return 'No date';
  const n = daysBetween(today, day);
  if (n < 0) return 'Overdue';
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n < 14) return `${n} days`;
  return `${Math.floor(n / 7)} weeks`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dateLabel(day, today) {
  const [y, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}${day.slice(0, 4) === today.slice(0, 4) ? '' : ` ${y}`}`;
}

// The day n days later.
function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function weekdayLabel(day) {
  const [y, m, d] = day.split('-').map(Number);
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d}`;
}

function isRealDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

module.exports = { localDay, dayOf, daysBetween, dueLabel, dateLabel, addDays, weekdayLabel, isRealDay };
