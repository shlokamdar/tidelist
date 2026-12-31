// What the third card shows: the current song, or the moon once nothing has
// played for five minutes. Song details live in memory only: they are never
// saved, logged or sent anywhere except to the widget's own page.
const { spawn } = require('node:child_process');
const { moonAt } = require('./moon');

const QUIET_MS = 5 * 60 * 1000;
const RETRY_MS = 30000;
const MOON_MS = 10 * 60 * 1000;
const MAX_LINE = 8 * 1024 * 1024;
const COMMANDS = ['prev', 'toggle', 'next'];

function createMedia({ helper, onChange }) {
  let child = null;
  let on = false;
  let song = null;      // the last song seen, forgotten after five quiet minutes
  let live = false;     // false once its tab or app has closed
  let artId = 0;
  let quiet;            // timer that ends in the moon
  let quietOver = false;
  let retry;
  let moonTimer;

  function stopQuiet() { clearTimeout(quiet); quiet = null; }

  function update(next) {
    if (next) {
      const art = next.art ? Buffer.from(next.art, 'base64') : null;
      const sameArt = !!song && (art ? !!song.art?.equals(art) : !song.art);
      if (!sameArt) artId++;
      // Something paused long ago stays hidden until it plays again.
      if (next.playing || song || !quietOver) song = { ...next, title: String(next.title), artist: String(next.artist), art };
      live = true;
      if (next.playing) { stopQuiet(); quietOver = false; }
    } else {
      live = false;
      if (song) song.playing = false;
    }
    if (song && !song.playing && !quiet) quiet = setTimeout(() => { quiet = null; quietOver = true; song = null; onChange(); }, QUIET_MS);
    onChange();
  }

  function run() {
    let text = '';
    const mine = spawn(helper, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    child = mine;
    mine.stdin.on('error', () => {});
    mine.stdout.setEncoding('utf8');
    mine.stdout.on('data', (chunk) => {
      if (child !== mine) return;
      text += chunk;
      const lines = text.split('\n');
      text = lines.pop();
      if (text.length > MAX_LINE) text = '';
      for (const line of lines) {
        let message;
        try { message = JSON.parse(line); } catch { continue; }
        update(message.song);
      }
    });
    let ended = false;
    const end = () => {
      if (ended || child !== mine) return;
      ended = true;
      child = null;
      update(null);
      retry = setTimeout(run, RETRY_MS);
    };
    mine.on('error', end);
    mine.on('exit', end);
  }

  return {
    start() {
      if (on) return;
      on = true;
      run();
      moonTimer = setInterval(() => { if (!song) onChange(); }, MOON_MS);
    },
    stop() {
      on = false;
      clearTimeout(retry);
      clearInterval(moonTimer);
      stopQuiet();
      const old = child;
      child = null;
      old?.stdin.end(); // the helper exits by itself when this closes
      song = null;
      live = quietOver = false;
    },
    press(command) {
      if (COMMANDS.includes(command) && live && song?.[command]) child?.stdin.write(`${command}\n`);
    },
    view() {
      if (!on) return null;
      if (!song) return { moon: moonAt() };
      const can = (name) => live && song[name] === true;
      return {
        song: {
          title: song.title || 'Unknown title', artist: song.artist, playing: song.playing,
          prev: can('prev'), toggle: can('toggle'), next: can('next'), art: song.art, artId
        }
      };
    }
  };
}

module.exports = { createMedia };
