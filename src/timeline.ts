import { nearestThumb } from './media/playback';
import { invoke } from '@tauri-apps/api/core';
import { kindOf } from './queue/match';
import { bandAt, Band, chapterTarget, markersFor } from './media/markers';
import { $, fmt } from './util';
import { osd, send } from './mpv';
import { setFloat, syncRect, toast } from './overlay';
import { state, skipDone, seriesKey } from './state';

let goNext: () => boolean;
let seekBusy = false;
let thumbTimer = 0,
  thumbGen = 0,
  thumbN = 0;
let thumbFor = '',
  accentDone = false;
let thumbs: string[] = [];

export function resetThumbs() {
  clearTimeout(thumbTimer);
  thumbFor = '';
  thumbs = [];
  thumbN = 0;
  accentDone = false;
  // Invalidate late events before cancelling the native job.
  invoke('make_thumbs', { path: '', dur: 0, n: 0, id: ++thumbGen }).catch(() => {});
}

export function receiveThumb({ id, idx, data }: { id: number; idx: number; data: string }) {
  if (id !== thumbGen) return;
  thumbs[idx] = data;
  if (!accentDone) {
    accentDone = true;
    accentFrom(data);
  }
}

let seekWant: number | null = null;
let seekWasPaused = false;

export function updateBands() {
  const c = state.queue.current;
  state.bands = state.dur
    ? markersFor(state.chapters, state.dur, c ? state.prefs[seriesKey(c.path)] : undefined)
    : [];
  buildTimeline();
}

// ---- timeline: chapter gaps, intro/outro bands, A-B mark, hover preview ----
function buildTimeline() {
  const pct = (t: number) => (state.dur ? (t / state.dur) * 100 : 0) + '%';
  $('ticks').replaceChildren(
    ...state.chapters.slice(1).map((c) => {
      const i = document.createElement('i');
      i.style.left = pct(c.time);
      return i;
    })
  );
  $('bands').replaceChildren(
    ...state.bands.map((b) => {
      const i = document.createElement('i');
      i.className = b.kind + (b.source === 'learned' ? ' learned' : '');
      i.style.left = pct(b.start);
      i.style.width = (state.dur ? ((b.end - b.start) / state.dur) * 100 : 0) + '%';
      return i;
    })
  );
}
export function renderAB() {
  const el = $('ab'),
    on = state.abA != null && !!state.dur;
  el.classList.toggle('on', on);
  el.classList.toggle('half', on && state.abB == null);
  if (on) {
    const a = Math.min(state.abA!, state.abB ?? state.abA!),
      b = Math.max(state.abA!, state.abB ?? state.abA!);
    el.style.setProperty('--a', (a / state.dur) * 100 + '%');
    el.style.setProperty('--w', ((b - a) / state.dur) * 100 + '%');
  }
  $('bclip').hidden = !(state.abA != null && state.abB != null);
}
/** Thumbnails for the hover preview: made in the background once playback has settled, coarse to fine, cached. */
export function startThumbs(force = false) {
  if (force) thumbFor = '';
  const c = state.queue.current;
  if (!state.settings.thumbnails || !c || kindOf(c.path) !== 'video' || state.dur < 20 || thumbFor === c.path)
    return;
  thumbFor = c.path;
  thumbN = Math.max(16, Math.min(120, Math.round(state.dur / 12)));
  thumbs = [];
  const id = ++thumbGen,
    path = c.path,
    d = state.dur,
    n = thumbN;
  clearTimeout(thumbTimer);
  thumbTimer = window.setTimeout(() => {
    if (id === thumbGen) invoke('make_thumbs', { path, dur: d, n, id }).catch(() => {});
  }, 1500);
}
/** The UI takes its accent colour from the picture: average of the first thumbnail, pushed to a vivid mid tone. */
function accentFrom(src: string) {
  const img = new Image();
  img.onload = () => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 8;
    const cx = cv.getContext('2d', { willReadFrequently: true })!;
    cx.drawImage(img, 0, 0, 8, 8);
    const d = cx.getImageData(0, 0, 8, 8).data;
    let r = 0,
      g = 0,
      b = 0;
    for (let i = 0; i < d.length; i += 4) {
      r += d[i];
      g += d[i + 1];
      b += d[i + 2];
    }
    const n = d.length / 4;
    r /= n * 255;
    g /= n * 255;
    b /= n * 255;
    const mx = Math.max(r, g, b),
      mn = Math.min(r, g, b),
      dl = mx - mn;
    let h = 0;
    if (dl) h = mx === r ? ((g - b) / dl) % 6 : mx === g ? (b - r) / dl + 2 : (r - g) / dl + 4;
    h = Math.round((h * 60 + 360) % 360);
    const st = document.documentElement.style;
    st.setProperty('--accent', `hsl(${h} 82% 66%)`);
    st.setProperty('--accent2', `hsl(${(h + 48) % 360} 80% 68%)`);
  };
  img.src = src;
}
export const tl = $('tl');
function fracAt(e: PointerEvent) {
  const r = tl.getBoundingClientRect();
  return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
}
export function chapterAt(t: number) {
  let k = -1;
  state.chapters.forEach((c, i) => {
    if (c.time <= t) k = i;
  });
  return k;
}
function showPreview(f: number) {
  if (!state.dur) return;
  const pv = $('preview'),
    t = f * state.dur,
    k = chapterAt(t),
    b = bandAt(state.bands, t),
    img = state.settings.thumbnails ? nearestThumb(thumbs, thumbN, f) : undefined;
  pv.classList.toggle('noimg', !img);
  if (img) $('pimg').style.backgroundImage = `url("${img}")`;
  $('ptime').textContent =
    fmt(t) + (k >= 0 && state.chapters[k].title ? ' · ' + state.chapters[k].title : b ? ' · ' + b.kind : '');
  pv.classList.add('on');
  const vr = $('video').getBoundingClientRect(),
    tr = tl.getBoundingClientRect(),
    br = $('bar').getBoundingClientRect(),
    w = pv.offsetWidth;
  pv.style.left =
    Math.round(Math.max(8, Math.min(vr.width - w - 8, tr.left - vr.left + f * tr.width - w / 2))) + 'px';
  pv.style.bottom = Math.round(vr.bottom - br.top + 8) + 'px';
  syncRect();
}
export function hidePreview() {
  if ($('preview').classList.contains('on')) setFloat($('preview'), false);
  tl.classList.remove('hot');
}
/** While dragging: one fast (keyframe) seek in flight at a time, the newest position wins; mpv's playback-restart frees the slot. */
function scrubTo(t: number) {
  seekWant = t;
  if (seekBusy) return;
  seekBusy = true;
  seekWant = null;
  send('seek', t, 'absolute+keyframes');
  setTimeout(() => {
    if (seekBusy) scrubDone();
  }, 400); // never stall if an event goes missing
}
export function scrubDone() {
  if (!seekBusy) return;
  seekBusy = false;
  if (state.seeking && seekWant != null) scrubTo(seekWant);
}

export function bindTimeline(next: () => boolean) {
  goNext = next;
  tl.addEventListener('pointermove', (e) => {
    const f = fracAt(e);
    tl.style.setProperty('--hx', f * 100 + '%');
    tl.classList.add('hot');
    showPreview(f);
    if (state.seeking && state.dur) {
      state.pos = f * state.dur;
      tl.style.setProperty('--p', String(f));
      scrubTo(f * state.dur);
    }
  });
  tl.addEventListener('pointerleave', () => {
    if (!state.seeking) hidePreview();
  });
  tl.addEventListener('pointerdown', (e) => {
    if (!state.dur) return;
    tl.setPointerCapture(e.pointerId);
    state.seeking = true;
    tl.classList.add('drag');
    seekWasPaused = state.paused;
    if (!state.paused) send('set_property', 'pause', true); // scrubbing a still picture is smooth; sound would stutter
    scrubTo(fracAt(e) * state.dur);
  });
  tl.addEventListener('pointerup', (e) => {
    if (state.seeking && state.dur) {
      seekWant = null;
      send('seek', fracAt(e) * state.dur, 'absolute+exact'); // land on the exact frame under the pointer
      if (!seekWasPaused) send('set_property', 'pause', false);
    }
    state.seeking = false;
    tl.classList.remove('drag');
    if (!tl.matches(':hover')) hidePreview();
  });
}

// ---- skip intro / outro ----
const SKIPLABEL: Record<string, string> = {
  intro: 'Skip intro',
  outro: 'Skip outro',
  recap: 'Skip recap',
  preview: 'Skip preview',
};
export function doSkip(b: Band) {
  if ((b.kind === 'outro' || b.kind === 'preview') && b.end >= state.dur - 1.5) {
    if (!goNext()) send('seek', Math.max(0, state.dur - 0.5), 'absolute');
  } else send('seek', b.end, 'absolute');
}
export function skipTick() {
  const b = state.settings.autoSkip === 'off' ? undefined : bandAt(state.bands, state.pos),
    pill = $('skip');
  if (pill.classList.contains('on') !== !!b) setFloat(pill, !!b);
  if (!b) return;
  const label = SKIPLABEL[b.kind];
  if ($('skiplbl').textContent !== label) {
    $('skiplbl').textContent = label;
    syncRect();
  }
  const key = b.kind + b.start;
  if (state.settings.autoSkip === 'auto' && !skipDone.has(key) && state.pos <= b.start + 5) {
    skipDone.add(key);
    doSkip(b);
    toast(`${label.replace('Skip', 'Skipped')}`, { label: 'Undo', fn: () => send('seek', b.start, 'absolute') });
  }
}

// ---- chapters ----
export function renderChapters() {
  $('chempty').hidden = state.chapters.length > 0;
  $('chinfo').textContent = state.chapters.length ? `${state.chapters.length} chapters` : '';
  $('chlist').replaceChildren(
    ...state.chapters.map((c, i) => {
      const li = document.createElement('li');
      li.style.setProperty('--n', String(Math.min(i, 14)));
      li.className = i === state.curChap ? 'cur' : '';
      li.onclick = () => send('seek', c.time, 'absolute');
      const kind = state.bands.find((b) => b.source === 'chapter' && b.start === c.time)?.kind;
      const tm = document.createElement('span');
      tm.className = 'tm';
      tm.textContent = fmt(c.time);
      const nm = document.createElement('span');
      nm.className = 'nm';
      const b = document.createElement('b');
      b.textContent = c.title || `Chapter ${i + 1}`;
      nm.append(b);
      li.append(tm, nm);
      if (kind) {
        const ch = document.createElement('span');
        ch.className = 'chip ' + kind;
        ch.textContent = kind;
        li.append(ch);
      }
      return li;
    })
  );
}
export function chapterNav(dir: -1 | 1) {
  const t = chapterTarget(state.chapters, state.pos, dir);
  if (!state.chapters.length) {
    send('seek', dir * 90, 'relative');
    osd(`${dir > 0 ? '+' : '-'}90 s`);
    return;
  }
  if (t == null) {
    if (!goNext()) osd('Last chapter');
    return;
  }
  send('seek', t, 'absolute');
  const k = chapterAt(t);
  osd(state.chapters[k]?.title || `Chapter ${k + 1}`);
}
