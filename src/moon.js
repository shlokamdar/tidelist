// The moon's phase, worked out offline (short form of Jean Meeus' formulas,
// "Astronomical Algorithms" ch. 25, 47 and 48). Days are counted in local time.
const { localDay, daysBetween } = require('./dates');

const DAY = 864e5;
const rad = Math.PI / 180;
const mod360 = (x) => ((x % 360) + 360) % 360;

function position(ms) {
  // About 70 s between clock time and the uniform time the formulas use.
  const T = ((ms + 70000) / DAY + 2440587.5 - 2451545) / 36525;
  const D = 297.8501921 + 445267.1114034 * T;  // mean elongation
  const M = 357.5291092 + 35999.0502909 * T;   // sun's anomaly
  const Mm = 134.9633964 + 477198.8675055 * T; // moon's anomaly
  const F = 93.272095 + 483202.0175233 * T;    // moon's latitude argument
  const s = (deg) => Math.sin(deg * rad);

  const sun = 280.46646 + 36000.76983 * T + 1.914602 * s(M) + 0.019993 * s(2 * M);
  const moon = 218.3164477 + 481267.88123421 * T
    + 6.288774 * s(Mm) + 1.274027 * s(2 * D - Mm) + 0.658314 * s(2 * D) + 0.213618 * s(2 * Mm)
    - 0.185116 * s(M) - 0.114332 * s(2 * F) + 0.058793 * s(2 * D - 2 * Mm) + 0.057066 * s(2 * D - M - Mm)
    + 0.053322 * s(2 * D + Mm) + 0.045758 * s(2 * D - M) - 0.040923 * s(M - Mm) - 0.03472 * s(D) - 0.030383 * s(M + Mm);
  const lat = 5.128122 * s(F) + 0.280602 * s(Mm + F) + 0.277693 * s(Mm - F) + 0.173237 * s(2 * D - F);

  const angle = mod360(moon - sun); // 0 new, 90 first quarter, 180 full, 270 last quarter
  return { angle, lit: (1 - Math.cos(lat * rad) * Math.cos(angle * rad)) / 2 };
}

// The next moment the moon-sun angle passes `target`.
function next(target, from) {
  const gap = (ms) => mod360(position(ms).angle - target + 180) - 180;
  let a = from;
  while (!(gap(a) < 0 && gap(a + DAY / 4) >= 0 && gap(a) > -90)) a += DAY / 4;
  let b = a + DAY / 4;
  while (b - a > 1000) { const mid = (a + b) / 2; if (gap(mid) < 0) a = mid; else b = mid; }
  return b;
}

const QUARTERS = [['New moon', 0], ['First quarter', 90], ['Full moon', 180], ['Last quarter', 270]];
const BETWEEN = ['Waxing crescent', 'Waxing gibbous', 'Waning gibbous', 'Waning crescent'];

function moonAt(now = Date.now()) {
  const { angle, lit } = position(now);
  // A quarter's name is used within 12 hours of the exact moment.
  const quarter = QUARTERS.find(([, target]) => Math.abs(next(target, now - DAY / 2) - now) <= DAY / 2);
  const events = [['New moon', next(0, now)], ['Full moon', next(180, now)]].sort((x, y) => x[1] - y[1]);
  const [name, at] = events[0];
  const days = daysBetween(localDay(new Date(now)), localDay(new Date(at)));
  return {
    name: quarter ? quarter[0] : BETWEEN[Math.floor(angle / 90)],
    lit, percent: Math.round(lit * 100), waxing: angle < 180,
    next: `${name} ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`}`,
    nextAt: at
  };
}

module.exports = { moonAt, next };
