import { loadOptions } from './media/playback';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open as pick } from '@tauri-apps/plugin-dialog';
import { pkey } from './queue/queue';
import { base, dirname, discover, join, kindOf, natCompare } from './queue/match';
import { resumeStart } from './media/markers';
import { $, fmt, prettyName, sleepMs } from './util';
import { send } from './mpv';
import { setFloat, syncRect, toast } from './overlay';
import { state, skipDone, opts, seriesKey } from './state';
import { wake } from './controls';
import { resetThumbs, renderAB, hidePreview, renderChapters } from './timeline';
import { renderSubs } from './tracks';
import { ui, changed, renderRecent } from './view';
import { saveAll } from './persistence';

let recycleArm = '';
let recycleTimer = 0;

// ---- playback ----
export function markLoaded() {
  if (state.loaded) return;
  state.loaded = true;
  document.documentElement.classList.add('loaded');
  syncRect();
}
/** Nothing left to play: back to the start screen. */
export function unload() {
  state.loaded = false;
  state.ready = false;
  state.preloading = false;
  document.documentElement.classList.remove('loaded');
  document.body.classList.remove('playing');
  setFloat($('bar'), false);
  hidePreview();
  setFloat($('skip'), false);
  getCurrentWindow()
    .setTitle('Flux')
    .catch(() => {});
  renderRecent();
  syncRect();
}
function resetFile() {
  saveAll();
  state.ready = false;
  state.pos = 0;
  state.dur = 0;
  state.chapters = [];
  state.bands = [];
  state.tracks = [];
  state.subCands = [];
  state.curChap = -1;
  skipDone.clear();
  resetThumbs();
  state.abA = state.abB = null;
  renderAB();
  $('bands').replaceChildren();
  $('ticks').replaceChildren();
  hidePreview();
  renderChapters();
  renderSubs();
  ui();
}
export async function load(path: string) {
  resetFile();
  const r = resumeStart(state.hist[pkey(path)]);
  markLoaded();
  const options = loadOptions(r.start, state.prefs[seriesKey(path)]);
  // a mix of N audio tracks must not outlive the file it was made for (the next one may have fewer); onLoaded sets it again
  if (state.mixing) {
    state.mixing = false;
    send('set_property', 'lavfi-complex', '');
  }
  send('set_property', 'sub-delay', 0);
  await send('loadfile', path, 'replace', -1, options);
  nowPlaying(path);
  if (r.start > 0)
    toast(`Resumed at ${fmt(r.start + 3)}`, { label: 'Start over', fn: () => send('seek', 0, 'absolute') });
}
export function nowPlaying(path: string) {
  getCurrentWindow()
    .setTitle(base(path) + ' – Flux')
    .catch(() => {});
  $('ntitle').textContent = prettyName(path);
  changed();
  wake();
}
/** mpv was started on this file before the page loaded (double-click in Explorer): take it over without reloading it. */
export function adopt(path: string) {
  resetFile();
  state.queue.open(path);
  state.scanGen++;
  const r = resumeStart(state.hist[pkey(path)]);
  markLoaded();
  nowPlaying(path);
  if (r.start > 0)
    toast(`Resumed at ${fmt(r.start + 3)}`, { label: 'Start over', fn: () => send('seek', 0, 'absolute') });
  const pf = state.prefs[seriesKey(path)];
  state.applyPrefs = pf?.a || pf?.s ? { a: pf.a, s: pf.s } : null; // applied to the tracks once mpv reports them (onLoaded)
  if (state.settings.autoQueue && kindOf(path)) scan(path, false);
}
export function play(i: number) {
  if (i < 0) return;
  state.queue.jump(i);
  const c = state.queue.current;
  if (c) load(c.path);
}
export function goNext(): boolean {
  const i = state.queue.nextIndex();
  if (i < 0) return false;
  play(i);
  return true;
}
export function goPrev() {
  if (state.pos > 3) return send('seek', 0, 'absolute');
  const i = state.queue.prevIndex();
  if (i >= 0) play(i);
  else send('seek', 0, 'absolute');
}

/** Start playing right away, then discover the folder in the background. */
export async function openPath(path: string, o: { append?: boolean; all?: boolean } = {}) {
  const fresh = state.queue.open(path, o.append);
  state.scanGen++; // an older scan must not rewrite this queue
  await load(path);
  if (fresh && !o.append && (state.settings.autoQueue || o.all) && kindOf(path)) scan(path, !!o.all);
}
export async function scan(path: string, all: boolean) {
  const id = ++state.scanGen,
    dir = dirname(path);
  let list: string[];
  try {
    list = await invoke<string[]>('list_dir', { dir, id, recursive: state.settings.scanSubfolders });
  } catch {
    return;
  } // cancelled by a newer scan, or the folder is gone
  if (id !== state.scanGen) return;
  state.queue.mergeAuto(discover(base(path), list, opts(all)).map((n) => join(dir, n)));
  changed();
}
export async function openFolder() {
  const d = await pick({ directory: true });
  if (typeof d === 'string') openFolderPath(d);
}
/** A file plays with its folder; a folder ("Play with Flux" in Explorer) plays everything in it from the top. */
export async function openAny(path: string) {
  if (await invoke<boolean>('is_dir', { path }).catch(() => false)) openFolderPath(path);
  else openPath(path);
}
async function openFolderPath(d: string) {
  let names: string[];
  try {
    names = await invoke<string[]>('list_dir', {
      dir: d,
      id: ++state.scanGen,
      recursive: state.settings.scanSubfolders,
    });
  } catch (e) {
    return toast(String(e));
  }
  const first = names.filter((n) => kindOf(n) && !base(n).startsWith('.')).sort(natCompare)[0];
  if (!first) return toast('No media files in that folder');
  const path = join(d, first);
  state.queue.open(path);
  await load(path);
  state.queue.mergeAuto(discover(first, names, opts(true)).map((n) => join(d, n))); // reuse the listing we already have
  changed();
}
export async function openFiles(append: boolean) {
  const r = await pick({ multiple: true, title: append ? 'Add to queue' : 'Open' });
  dropFiles(Array.isArray(r) ? r : typeof r === 'string' ? [r] : [], append);
}
export function dropFiles(paths: string[], append: boolean) {
  const files = paths.filter((p) => /\.[^\\/.]+$/.test(p)); // folders have no extension; the engine decides what plays
  if (!files.length) return;
  if (append) {
    state.queue.add(files);
    changed();
    if (!state.loaded) play(state.queue.indexOf(files[0]));
    return;
  }
  openPath(files[0]).then(() => {
    state.queue.add(files.slice(1));
    changed();
  });
}

/** First press asks, a second press (or the button) confirms. */
export function askRecycle(i: number) {
  const it = state.queue.items[i];
  if (!it) return;
  if (recycleArm === pkey(it.path)) {
    recycleArm = '';
    toast('');
    doRecycle(it.path);
    return;
  }
  recycleArm = pkey(it.path);
  clearTimeout(recycleTimer);
  recycleTimer = window.setTimeout(() => {
    recycleArm = '';
  }, 6000);
  toast(
    `Move "${prettyName(it.path)}" to the Recycle Bin?`,
    {
      label: 'Move to Recycle Bin',
      fn: () => {
        recycleArm = '';
        doRecycle(it.path);
      },
    },
    6000
  );
}
async function doRecycle(path: string) {
  const i = state.queue.indexOf(path);
  if (i < 0) return;
  const wasCur = i === state.queue.cur;
  state.queue.remove(i);
  if (wasCur) {
    // mpv must let go of the file first: play what came next, or stop
    if (state.queue.current) await load(state.queue.current.path);
    else {
      await send('stop');
      unload();
    }
  }
  delete state.hist[pkey(path)];
  state.histDirty = true;
  saveAll();
  let err = '';
  for (let k = 0; k < 10; k++) {
    try {
      await invoke('recycle', { path });
      err = '';
      break;
    } catch (e) {
      err = String(e);
      await sleepMs(250);
    }
  }
  changed();
  toast(err ? `Could not delete ${base(path)}: ${err}` : `Moved ${base(path)} to the Recycle Bin`);
}

export function remove(index: number) {
  if (state.queue.remove(index)) {
    const next = state.queue.current;
    if (next) load(next.path);
    else {
      send('stop');
      unload();
    }
  }
  changed();
}
