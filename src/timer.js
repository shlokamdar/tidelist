// The focus timer: a stretch of work, then a break that starts by itself. It runs
// in the main process, because a covered page's own timers are slowed down.
function createTimer({ lengths, onChange, onEnd }) {
  let phase = 'work';
  let endsAt = null; // while running
  let left = null;   // while paused
  let wait = null;

  const total = () => lengths()[phase] * 60000;

  function run(ms) {
    clearTimeout(wait);
    left = null;
    endsAt = Date.now() + ms;
    wait = setTimeout(end, ms);
  }
  function halt() { clearTimeout(wait); wait = endsAt = null; }
  function reset() { halt(); left = null; phase = 'work'; }

  function end() {
    const ended = phase;
    reset();
    if (ended === 'work') { phase = 'rest'; run(total()); }
    onChange();
    onEnd(ended, lengths());
  }

  return {
    start() {},
    stop: reset,
    press(command) {
      if (command === 'reset') reset();
      else if (command !== 'toggle') return;
      else if (endsAt) { const rest = Math.max(1000, endsAt - Date.now()); halt(); left = rest; } else run(left ?? total());
      onChange();
    },
    view: () => ({
      phase, running: !!endsAt, started: !!endsAt || left !== null || phase === 'rest',
      endsAt, left: left ?? total(), total: Math.max(total(), left ?? 0, endsAt ? endsAt - Date.now() : 0)
    })
  };
}

module.exports = { createTimer };
