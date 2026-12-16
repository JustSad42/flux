import './style.css';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getVersion } from '@tauri-apps/api/app';
import { Queue, pkey } from './queue/queue';
import { paintIcons } from './icons';
import { $, rd } from './util';
import { onMpvError, send } from './mpv';
import { closeMenu, hostReady, syncRect, toast } from './overlay';
import { DEF, migrate } from './settings';
import { shortcutAction } from './shortcuts';
import { state, durs } from './state';
import { bindControls } from './controls';
import {
  play,
  goNext,
  remove,
  askRecycle,
  openPath,
  unload,
  adopt,
  openAny,
  openFiles,
  dropFiles,
} from './playback';
import { onMpv, connectMpv } from './events';
import { audioMenu, subStyleUi, bindSubStyle } from './tracks';
import { receiveThumb, resetThumbs, bindTimeline, renderChapters } from './timeline';
import { whisperUi, detectWhisper, bindWhisper, whisperLog, whisperDone } from './whisper';
import { clipMenu, clipDone } from './clips';
import { speedMenu, toggleFs, act } from './actions';
import { setTab, bindQueue, setVol, render, filterQueue, changed, renderRecent } from './view';
import { saveAll } from './persistence';
import { openSettings } from './preferences';
import { checkUpdate } from './updates';

bindQueue({ play, openPath, remove, askRecycle });
bindControls();
bindTimeline(goNext);

let renderTimer = 0;
let holding = true;
const held: any[] = [];

// The themed dropdown hands its keys to the page: keep them in the list, as the old one did (Esc closes only the list).
addEventListener(
  'keydown',
  (e) => {
    if ((e.target as Element).closest?.('option')) e.stopImmediatePropagation();
  },
  true
);

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) document.documentElement.classList.remove('asleep');
});
onMpvError((e) => toast(e));

$('skip').onclick = () => act('intro');

addEventListener('keydown', (e) => {
  if (
    state.modal ||
    (e.target instanceof HTMLInputElement && e.target.type !== 'range' && e.target.type !== 'checkbox') ||
    e.target instanceof HTMLSelectElement
  )
    return;
  const action = shortcutAction(e);
  if (action) {
    e.preventDefault();
    act(action);
  }
});
document.addEventListener('click', (e) => (e.target as HTMLElement).closest('button')?.blur()); // so Space is never "click focused button"

setInterval(saveAll, 10_000);

// ---- wiring ----
paintIcons();
$('bplay').onclick = () => act('toggle');
$('bprev').onclick = () => act('prev');
$('bnext').onclick = () => act('next');
$('bq').onclick = () => act('queue');
$('bch').onclick = () => act('chapters');
$('bopen').onclick = () => act('open');
$('bfs').onclick = () => act('fs');
$('baud').onclick = () => audioMenu();
$('bsub').onclick = () => act('subpanel');
$('bmute').onclick = () => act('mute');
$('eopen').onclick = () => act('open');
$('efolder').onclick = () => act('folder');
$('spd').onclick = () => speedMenu();
$('bclip').onclick = () => clipMenu();
$('baud').title = 'Audio: tracks, mix all tracks, even out loudness (A cycles tracks)';
const qs = $('qsearch') as HTMLInputElement;
qs.oninput = () => filterQueue();
qs.onkeydown = (e) => {
  if (e.key === 'Escape') {
    e.stopPropagation();
    qs.value = '';
    filterQueue();
    qs.blur();
  }
  if (e.key === 'Enter') {
    const li = [...$('list').children].find((x) => !x.classList.contains('miss')) as HTMLElement | undefined;
    li?.click();
    qs.blur();
  }
};
$('bupd').onclick = () => checkUpdate(true);
$('bquit').onclick = () => act('quit');
$('bset').onclick = openSettings;
$('eset').onclick = openSettings;
$('settings').addEventListener('close', () => {
  state.modal = false;
  syncRect();
});
$('qadd').onclick = () => openFiles(true);
$('qshuf').onclick = () => {
  state.queue.shuffle();
  changed();
};
$('qrep').onclick = () => {
  state.queue.repeat = state.queue.repeat === 'off' ? 'all' : state.queue.repeat === 'all' ? 'one' : 'off';
  changed();
};
$('qclr').onclick = () => {
  state.scanGen++;
  state.queue.clear();
  changed();
};
document.querySelectorAll<HTMLElement>('#tabs button').forEach((b) => {
  b.onclick = () => setTab(b.dataset.tab as typeof state.tab);
});
($('vol') as HTMLInputElement).oninput = (e) => {
  const v = +(e.target as HTMLInputElement).value;
  setVol(v);
  send('set_property', 'volume', v);
};

getCurrentWebview().onDragDropEvent((e) => {
  const p = e.payload;
  if (p.type === 'enter' || p.type === 'over') {
    document.body.classList.add('dropping');
    return;
  }
  document.body.classList.remove('dropping');
  if (p.type !== 'drop') return;
  const s = $('side').getBoundingClientRect(),
    d = devicePixelRatio,
    x = p.position.x / d,
    y = p.position.y / d;
  dropFiles(
    p.paths,
    $('side').classList.contains('open') && x >= s.left && x <= s.right && y >= s.top && y <= s.bottom
  ); // drop on the queue = add
});

(async function init() {
  const [s, h, qs, pf, file] = await Promise.all([
    rd('settings.json'),
    rd('history.json'),
    rd('queue.json'),
    rd('prefs.json'),
    invoke<string | null>('initial_file'),
  ]);
  state.settings = { ...DEF, ...(s ?? {}) };
  if (migrate(state.settings)) state.setDirty = true;
  state.hist = h ?? {};
  state.prefs = pf ?? {};
  if (state.settings.rememberQueue && qs && !file) {
    state.queue = Queue.from(qs);
    render();
  }
  setVol(state.settings.volume);
  whisperUi();
  bindWhisper();
  bindSubStyle(act);
  subStyleUi();
  renderRecent();
  renderChapters();
  setTab('queue', false);
  invoke('set_tray', { on: state.settings.keepInTray }).catch(() => {});
  invoke('tray_icon', { show: state.settings.trayIcon }).catch(() => {});
  if (state.settings.autostart) invoke('set_autostart', { on: true }).catch(() => {}); // written again in case an update's uninstall step removed it
  getVersion()
    .then((v) => {
      $('ver').textContent = 'Flux ' + v;
    })
    .catch(() => {});
  state.preloading = !!file; // with a file, mpv may already be drawing it (see early_start in mpv.rs)
  hostReady(() => (state.loaded || state.preloading) && !state.modal);
  await Promise.all([
    listen<string>('open-file', (e) => openAny(e.payload)), // second launch from Explorer (or the tray copy) lands here
    listen('to-tray', () => {
      // window closed into the tray: stop playing, remember where we were
      saveAll();
      closeMenu();
      if (document.body.classList.contains('fs')) toggleFs();
      send('stop');
      unload();
      resetThumbs();
      document.documentElement.classList.add('asleep');
    }),
    listen<{ path: string; dur: number }>('dur', (e) => {
      durs[pkey(e.payload.path)] = e.payload.dur;
      clearTimeout(renderTimer);
      renderTimer = window.setTimeout(render, 300);
    }),
    listen<{ id: number; idx: number; data: string }>('thumb', (e) => receiveThumb(e.payload)),
    listen<string>('media-key', (e) =>
      act({ playpause: 'toggle', next: 'next', prev: 'prev', stop: 'pause' }[e.payload] ?? '')
    ),
    listen<string>('whisper-log', (e) => whisperLog(e.payload)),
    listen<{ ok: boolean; srt: string; error: string }>('whisper-done', (e) => whisperDone(e.payload)),
    listen<{ ok: boolean; out: string; error: string }>('clip-done', (e) => clipDone(e.payload)),
    listen<string>('mpv', (e) => {
      let m;
      try {
        m = JSON.parse(e.payload);
      } catch {
        return;
      }
      if (holding) held.push(m);
      else onMpv(m);
    }),
  ]);
  invoke<string[]>('media_keys', { on: state.settings.mediaKeys })
    .then((t) => {
      if (t.length) toast('Media keys taken by another program: ' + t.join(', '));
    })
    .catch(() => {});
  detectWhisper(false);
  const r = $('video').getBoundingClientRect(),
    d = devicePixelRatio;
  try {
    const hostId = await invoke<number>('host_create', {
      x: Math.round(r.left * d),
      y: Math.round(r.top * d),
      w: Math.round(r.width * d),
      h: Math.round(r.height * d),
    });
    const pre = await connectMpv(hostId);
    if (pre) adopt(pre);
    else {
      state.preloading = false;
      if (file) openAny(file);
      else syncRect();
    }
  } catch (e) {
    $('err').textContent = String(e);
    state.preloading = false;
    syncRect();
  } finally {
    holding = false;
    held.splice(0).forEach(onMpv);
  } // events that came in meanwhile, in order
  setTimeout(() => checkUpdate(false), 8000);
})();
