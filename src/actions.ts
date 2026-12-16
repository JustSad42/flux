import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { bandAt } from './media/markers';
import { $, wr } from './util';
import { osd, send } from './mpv';
import { closeMenu, openMenu, toast } from './overlay';
import { state, seriesKey } from './state';
import { wake } from './controls';
import { load, goNext, goPrev, openFolder, openFiles, askRecycle } from './playback';
import { audioMenu, subStyleUi, track } from './tracks';
import { updateBands, doSkip, chapterNav } from './timeline';
import { setTab } from './view';
import { genSubs } from './whisper';
import { clipMenu } from './clips';
import { saveAll } from './persistence';

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
function setSpeed(v: number) {
  send('set_property', 'speed', v);
  osd(`Speed: ${v}×`);
}
export const speedMenu = () =>
  openMenu('spd', [
    { head: 'Speed' },
    ...SPEEDS.map((v) => ({ label: v + '×', on: Math.abs(v - state.speedNow) < 0.01, fn: () => setSpeed(v) })),
  ]);

// ---- actions & keys ----
export async function toggleFs() {
  const w = getCurrentWindow(),
    on = !(await w.isFullscreen());
  await w.setFullscreen(on);
  document.body.classList.toggle('fs', on);
}
const nudgeSpeed = (d: number) => {
  send(d ? 'add' : 'set_property', 'speed', d || 1);
  osd('Speed: ${speed}');
};
function togglePanel(t: typeof state.tab) {
  const s = $('side');
  if (s.classList.contains('open') && state.tab === t) s.classList.remove('open');
  else setTab(t);
}
export function act(a: string, arg?: string) {
  if (a === 'mouseout') {
    state.nearBottom = false;
    return;
  }
  if (a === 'mouse') {
    // from flux.lua: pointer height over the video (0 = top, 1 = bottom). Near the bottom the bar comes up and stays up.
    const y = Number(arg);
    state.nearBottom = y > 0.8;
    wake();
    return;
  }
  wake();
  switch (a) {
    case 'toggle':
      state.loaded ? send('cycle', 'pause') : state.queue.current && load(state.queue.current.path);
      break;
    case 'play':
      state.loaded ? send('set_property', 'pause', false) : state.queue.current && load(state.queue.current.path);
      break;
    case 'pause':
      send('set_property', 'pause', true);
      break;
    case 'seekb':
      send('seek', -5, 'relative+exact');
      break;
    case 'seekf':
      send('seek', 5, 'relative+exact');
      break;
    case 'volup':
      send('add', 'volume', 5);
      break;
    case 'voldn':
      send('add', 'volume', -5);
      break;
    case 'mute':
      send('cycle', 'mute');
      break;
    case 'next':
      goNext();
      break;
    case 'prev':
      goPrev();
      break;
    case 'queue':
      togglePanel('queue');
      break;
    case 'chapters':
      togglePanel('chapters');
      break;
    case 'subpanel':
      togglePanel('subs');
      break;
    case 'whisper':
      genSubs();
      break;
    case 'fs':
      toggleFs();
      break;
    case 'esc':
      if ($('menu').classList.contains('on')) closeMenu();
      else if (document.body.classList.contains('fs')) toggleFs();
      break;
    case 'open':
      openFiles(false);
      break;
    case 'folder':
      openFolder();
      break;
    case 'aud':
      track('aid', 'Audio', 'audio');
      break;
    case 'sub':
      track('sid', 'Subtitles', 'sub');
      break;
    case 'slower':
      nudgeSpeed(-0.1);
      break;
    case 'faster':
      nudgeSpeed(0.1);
      break;
    case 'speed1':
      setSpeed(1);
      break;
    case 'slow25':
      setSpeed(0.25);
      break;
    case 'slow50':
      setSpeed(0.5);
      break;
    case 'fback':
      send('frame-back-step');
      break;
    case 'fstep':
      send('frame-step');
      break;
    case 'abloop':
      send('ab-loop');
      osd('A-B loop: ${ab-loop-a} - ${ab-loop-b}');
      setTimeout(() => {
        if (state.abA != null && state.abB != null)
          toast('Marked. Press X to save this part as a clip, L to clear');
      }, 200);
      break;
    case 'clip':
      clipMenu();
      break;
    case 'audmenu':
      audioMenu();
      break;
    case 'subprev':
    case 'subnext': {
      if (!state.tracks.some((t) => t.type === 'sub' && t.selected)) {
        osd('No subtitles on');
        break;
      }
      send('sub-seek', a === 'subprev' ? -1 : 1);
      break;
    }
    case 'subearly':
    case 'sublate': {
      const v = (state.subDelay = Math.round((state.subDelay + (a === 'subearly' ? -0.1 : 0.1)) * 10) / 10); // counted here: quick presses outrun mpv's reply
      send('set_property', 'sub-delay', v);
      subStyleUi();
      osd(`Subtitle timing: ${v > 0 ? '+' : ''}${v.toFixed(1)} s`);
      break;
    }
    case 'zoom0':
      send('script-message', 'flux-zoom-reset');
      break;
    case 'search': {
      setTab('queue');
      getCurrentWebview()
        .setFocus()
        .catch(() => {}); // keys usually go to mpv's window; the box needs the page focused
      setTimeout(() => {
        const s = $('qsearch') as HTMLInputElement;
        s.focus();
        s.select();
      }, 60);
      break;
    }
    case 'recycle':
      if (state.queue.current) askRecycle(state.queue.cur);
      break;
    case 'chapprev':
      chapterNav(-1);
      break;
    case 'chapnext':
      chapterNav(1);
      break;
    case 'shot':
      send('screenshot');
      osd('Screenshot saved to Pictures\\Flux');
      break;
    case 'quit':
      saveAll();
      invoke('quit_app');
      break;
    case 'intro': {
      const b = bandAt(state.bands, state.pos);
      if (b) {
        doSkip(b);
        break;
      }
      const c = state.queue.current;
      if (!c || state.pos > 600) {
        toast('No intro marker here');
        break;
      }
      // nothing known: skip a typical opening (85 s) and remember it for this show
      const start = state.pos,
        end = state.pos + 85,
        p = (state.prefs[seriesKey(c.path)] ??= {});
      p.intro = { start, end };
      wr('prefs.json', state.prefs);
      updateBands();
      send('seek', end, 'absolute');
      toast('Skipped 85 s and remembered it for this show', {
        label: 'Undo',
        fn: () => send('seek', start, 'absolute'),
      });
      break;
    }
    case 'outro': {
      const b = bandAt(state.bands, state.pos);
      if (b && (b.kind === 'outro' || b.kind === 'preview')) {
        doSkip(b);
        break;
      }
      const c = state.queue.current;
      if (!c || !state.dur || state.pos < state.dur - 400) {
        toast('No outro marker here');
        break;
      }
      (state.prefs[seriesKey(c.path)] ??= {}).outro = Math.round(state.dur - state.pos);
      wr('prefs.json', state.prefs);
      toast('Outro remembered for this show');
      if (!goNext()) send('seek', state.dur - 0.5, 'absolute');
      break;
    }
  }
}
