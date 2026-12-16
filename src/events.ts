import { invoke } from '@tauri-apps/api/core';
import { pkey } from './queue/queue';
import { base, kindOf } from './queue/match';
import { paintIcons } from './icons';
import { $ } from './util';
import { ask, dropReplies, mpvRunning, send, takeReply } from './mpv';
import { toast } from './overlay';
import { inputConf } from './shortcuts';
import { state } from './state';
import { markLoaded, unload, load, nowPlaying, goNext, scan } from './playback';
import { applyAudio, applySubStyle, subStyleUi, refreshTracks, autoSubs } from './tracks';
import { updateBands, renderAB, startThumbs, scrubDone, renderChapters } from './timeline';
import { act } from './actions';
import { setVol, ui, changed } from './view';
import { saveAll } from './persistence';

let errStreak = 0;
let lastUi = 0;

// ---- mpv events ----
export function onMpv(m: any) {
  if (takeReply(m)) return;
  switch (m.event) {
    case 'property-change':
      if (m.name === 'time-pos' && state.ready && typeof m.data === 'number') {
        state.pos = m.data;
        const c = state.queue.current;
        if (c && state.dur) {
          // many times a second: update the entry in place
          const k = pkey(c.path),
            h = state.hist[k];
          if (h) {
            h.pos = state.pos;
            h.dur = state.dur;
            h.at = Date.now();
          } else state.hist[k] = { pos: state.pos, dur: state.dur, at: Date.now(), p: c.path };
          state.histDirty = true;
        }
        const now = performance.now();
        if (now - lastUi > 120) {
          lastUi = now;
          ui();
        }
      } else if (m.name === 'duration' && typeof m.data === 'number') {
        state.dur = m.data;
        startThumbs();
        updateBands();
        renderAB();
        ui();
      } else if (m.name === 'pause') {
        state.paused = !!m.data;
        if (state.paused) saveAll();
        ui();
      } else if (m.name === 'mute') {
        $('bmute').dataset.i = m.data ? 'mute' : 'vol';
        paintIcons($('bar'));
      } else if (m.name === 'speed' && typeof m.data === 'number') {
        state.speedNow = m.data;
        $('spd').textContent = +state.speedNow.toFixed(2) + '×';
        $('spd').classList.toggle('on', Math.abs(state.speedNow - 1) > 0.01);
      } else if (m.name === 'volume' && typeof m.data === 'number') {
        if (Math.round(m.data) !== state.settings.volume) {
          state.settings.volume = Math.round(m.data);
          state.setDirty = true;
        }
        setVol(state.settings.volume);
      } else if (m.name === 'ab-loop-a') {
        state.abA = typeof m.data === 'number' ? m.data : null;
        renderAB();
      } else if (m.name === 'ab-loop-b') {
        state.abB = typeof m.data === 'number' ? m.data : null;
        renderAB();
      } else if (m.name === 'sub-delay' && typeof m.data === 'number') {
        state.subDelay = m.data;
        subStyleUi();
      } else if (m.name === 'video-zoom' && typeof m.data === 'number') {
        const z = $('zoomchip');
        z.hidden = m.data < 0.01;
        z.textContent = Math.round(100 * 2 ** m.data) + '%';
      }
      break;
    case 'file-loaded':
      state.ready = true;
      errStreak = 0;
      onLoaded();
      break;
    case 'playback-restart':
      scrubDone();
      break;
    case 'end-file':
      if (m.reason === 'eof') {
        const c = state.queue.current;
        if (c && state.hist[pkey(c.path)]) state.hist[pkey(c.path)].pos = 0;
        if (state.settings.autoplayNext) goNext();
      } else if (m.reason === 'error') {
        toast(`Cannot play ${state.queue.current ? base(state.queue.current.path) : 'file'}`);
        if (++errStreak < state.queue.items.length && state.settings.autoplayNext) goNext();
      }
      break;
    case 'client-message':
      if (m.args?.[0] === 'act') act(m.args[1], m.args[2]);
      break;
    case 'shutdown':
      mpvGone();
      break;
  }
}

/** After every load: adopt files mpv loaded by itself (drag-and-drop on its window), read chapters, tracks, subtitles. */
async function onLoaded() {
  const pl: { filename: string; current?: boolean }[] | null = await ask('get_property', 'playlist');
  const cur = pl?.find((x) => x.current)?.filename;
  if (pl && cur && (!state.queue.current || pkey(cur) !== pkey(state.queue.current.path))) {
    const rest = pl.filter((x) => !x.current).map((x) => x.filename);
    const fresh = state.queue.open(cur);
    state.scanGen++;
    markLoaded();
    nowPlaying(cur);
    if (fresh && state.settings.autoQueue && kindOf(cur)) scan(cur, false);
    state.queue.add(rest);
    changed();
  }
  if (pl && pl.length > 1) send('playlist-clear'); // the queue is ours; mpv must not advance on its own
  state.chapters = (await ask('get_property', 'chapter-list')) ?? [];
  if (!state.dur) state.dur = (await ask('get_property', 'duration')) ?? 0;
  updateBands();
  renderChapters();
  await refreshTracks();
  if (state.applyPrefs) {
    // the per-show audio/subtitle language for a file mpv opened before the page was ready
    const want = state.applyPrefs;
    state.applyPrefs = null;
    const a = want.a && state.tracks.find((t) => t.type === 'audio' && t.lang === want.a);
    if (a) send('set_property', 'aid', a.id);
    if (want.s === 'no') send('set_property', 'sid', 'no');
    else {
      const s = want.s && state.tracks.find((t) => t.type === 'sub' && t.lang === want.s);
      if (s) send('set_property', 'sid', s.id);
    }
    await refreshTracks();
  }
  applyAudio();
  autoSubs();
}

// ---- mpv's lifetime: started once, started again if it crashes (playback continues where it was) ----
const OBSERVE: [string, number][] = [
  ['time-pos', 1],
  ['duration', 2],
  ['pause', 3],
  ['volume', 4],
  ['speed', 5],
  ['mute', 6],
  ['ab-loop-a', 7],
  ['ab-loop-b', 8],
  ['sub-delay', 9],
  ['video-zoom', 10],
];
let hostId = 0,
  crashes = 0;
/** Starts (or reconnects to the early-started) mpv and sets it up. Returns the file mpv was already opening, if any. */
export async function connectMpv(host = hostId): Promise<string | null> {
  hostId = host;
  const pre = await invoke<string | null>('mpv_start', {
    host: hostId,
    inputConf,
    mpvPath: state.settings.mpvPath,
  });
  mpvRunning(true);
  OBSERVE.forEach(([n, i]) => send('observe_property', i, n));
  send('set_property', 'volume', state.settings.volume);
  applySubStyle();
  applyAudio();
  return pre;
}
async function mpvGone() {
  mpvRunning(false);
  dropReplies();
  state.ready = false;
  const c = state.loaded ? state.queue.current : undefined;
  saveAll();
  if (++crashes > 3) {
    unload();
    toast('mpv keeps stopping. Restart Flux; the mpv log is flux-mpv.log in %TEMP%', undefined, 20000);
    return;
  }
  setTimeout(() => {
    crashes = Math.max(0, crashes - 1);
  }, 120_000);
  toast('mpv stopped: starting it again…');
  try {
    await connectMpv();
  } catch (e) {
    unload();
    toast(String(e), undefined, 20000);
    return;
  }
  toast('');
  if (c) await load(c.path); // resumes from the position saved while it played (and says so)
}
