import { whisperProgress } from './media/playback';
import { invoke } from '@tauri-apps/api/core';
import { pkey } from './queue/queue';
import { base, dirname } from './queue/match';
import { $ } from './util';
import { ask, send } from './mpv';
import { syncRect, toast } from './overlay';
import { Settings } from './settings';
import { state, dur0 } from './state';
import { refreshTracks, refreshSubtitleList } from './tracks';
import { setTab } from './view';
import { saveAll } from './persistence';

// ---- Whisper: one click (or G) makes subtitles for what is playing, in the background ----
type FoundWhisper = { exe: string; model: string; vad: string };
const job = { run: false, file: '' }; // file = what the running job is for
const whisperReady = () =>
  state.settings.wFlavor === 'custom' ? !!state.settings.wTemplate.trim() : !!state.settings.wExe.trim();
export function whisperUi() {
  ($('wflavor') as HTMLSelectElement).value = state.settings.wFlavor;
  ($('wexe') as HTMLInputElement).value = state.settings.wExe;
  ($('wmodel') as HTMLInputElement).value = state.settings.wModel;
  ($('wtr') as HTMLInputElement).checked = state.settings.wTranslate;
  ($('wtpl') as HTMLInputElement).value = state.settings.wTemplate;
  const lang = $('wlang') as HTMLSelectElement;
  if (![...lang.options].some((o) => o.value === state.settings.wLang))
    lang.append(new Option(state.settings.wLang, state.settings.wLang));
  lang.value = state.settings.wLang;
  $('wtpl-l').hidden = state.settings.wFlavor !== 'custom';
  $('wexe-l').hidden = state.settings.wFlavor === 'custom';
  const model = base(state.settings.wModel).replace(/^ggml-|\.bin$/g, '');
  $('wstatus').textContent = !whisperReady()
    ? 'Whisper not set up yet: see Whisper setup below'
    : state.settings.wFlavor === 'cpp'
      ? `On your GPU · ${model || 'model?'}${state.settings.wVad && state.settings.wVadOn ? ' · speech detection on' : ''}`
      : state.settings.wFlavor === 'custom'
        ? 'Custom command'
        : 'Whisper command line';
  ($('wvadon') as HTMLInputElement).checked = state.settings.wVadOn;
  $('wvad-l').hidden = state.settings.wFlavor !== 'cpp' || !state.settings.wVad;
  $('wvad').textContent =
    state.settings.wFlavor !== 'cpp'
      ? ''
      : state.settings.wVad
        ? 'Speech detection skips everything that is not talking: best for vlogs and shows. It can drop real lines under loud game sound, so it is off by default. Lines Whisper invents over long quiet stretches are removed either way.'
        : 'No speech detection model found (ggml-silero-*.bin in %LOCALAPPDATA%\\local.flux\\whisper). Lines Whisper invents over long quiet stretches are removed anyway.';
  ($('wgo') as HTMLButtonElement).disabled = !whisperReady();
}
export async function detectWhisper(force: boolean) {
  const w = await invoke<FoundWhisper | null>('whisper_detect').catch(() => null);
  if (w && (state.settings.wAuto || force)) {
    if (
      state.settings.wExe !== w.exe ||
      state.settings.wModel !== w.model ||
      state.settings.wVad !== w.vad ||
      state.settings.wFlavor !== 'cpp'
    ) {
      state.settings.wFlavor = 'cpp';
      state.settings.wExe = w.exe;
      state.settings.wModel = w.model;
      state.settings.wVad = w.vad;
      state.setDirty = true;
    }
    state.settings.wAuto = true;
  }
  if (force) toast(w ? `Found whisper.cpp with ${base(w.model)}` : 'No whisper.cpp found on this PC');
  whisperUi();
  saveAll();
}
export function bindWhisper() {
  const set = (id: string, key: keyof Settings, kind: 'text' | 'bool' | 'manual' = 'manual') => {
    const el = $(id) as HTMLInputElement | HTMLSelectElement;
    el.onchange = () => {
      (state.settings as any)[key] = kind === 'bool' ? (el as HTMLInputElement).checked : el.value;
      if (kind === 'manual') state.settings.wAuto = false; // a hand-picked program or model is never replaced by auto-detection
      state.setDirty = true;
      saveAll();
      whisperUi();
    };
  };
  set('wflavor', 'wFlavor');
  set('wexe', 'wExe');
  set('wmodel', 'wModel');
  set('wtpl', 'wTemplate');
  set('wlang', 'wLang', 'text');
  set('wtr', 'wTranslate', 'bool');
  set('wvadon', 'wVadOn', 'bool');
  $('wgo').onclick = () => genSubs();
  $('wstop').onclick = () => invoke('whisper_cancel').catch(() => {});
  $('wfind').onclick = () => detectWhisper(true);
  $('wchip').onclick = () => setTab('subs');
}
function setChip(t: string) {
  const c = $('wchip');
  c.hidden = !t;
  c.textContent = t;
  syncRect();
}
export async function genSubs() {
  const c = state.queue.current;
  if (!c) return toast('Open a video first');
  if (job.run) {
    setTab('subs');
    return toast('Already generating subtitles…');
  }
  if (!whisperReady()) {
    setTab('subs');
    ($('wsetup') as HTMLDetailsElement).open = true;
    return toast('Whisper is not set up yet');
  }
  $('wlog').textContent = '';
  $('wbar').hidden = false;
  $('wbar').classList.add('busy');
  $('wfill').style.width = '0';
  $('wmsg').textContent = 'Starting…';
  const aid = await ask('get_property', 'aid');
  try {
    await invoke('whisper_run', {
      cfg: {
        flavor: state.settings.wFlavor,
        exe: state.settings.wExe,
        model: state.settings.wModel,
        lang: state.settings.wLang,
        translate: state.settings.wTranslate,
        file: c.path,
        outdir: dirname(c.path),
        template: state.settings.wTemplate,
        vad: state.settings.wVadOn ? state.settings.wVad : '',
        aid: typeof aid === 'number' ? aid : null,
      },
    });
    job.run = true;
    job.file = c.path;
    $('wgo').hidden = true;
    $('wstop').hidden = false;
    setChip('Subtitles…');
    toast('Making subtitles in the background. Keep watching: they turn on by themselves when ready.');
  } catch (e) {
    $('wmsg').textContent = String(e);
    $('wbar').hidden = true;
    toast(String(e));
  }
}
export function whisperLog(l: string) {
  const log = $('wlog');
  log.textContent += l + '\n';
  if (log.textContent.length > 8000) log.textContent = log.textContent.slice(-5000);
  log.scrollTop = log.scrollHeight;
  if (/^Extracting audio/.test(l)) {
    $('wmsg').textContent = 'Reading the audio…';
    return;
  }
  if (/^Transcribing/.test(l)) {
    $('wmsg').textContent = 'Listening… (on the GPU)';
    return;
  }
  const current = state.queue.current;
  const duration = dur0(job.file) ?? (current && pkey(current.path) === pkey(job.file) ? state.dur : 0);
  const v = whisperProgress(l, duration);
  if (v == null) return;
  $('wbar').classList.remove('busy');
  $('wfill').style.width = v + '%';
  $('wmsg').textContent = `Listening… ${v}%`;
  setChip(`Subtitles ${v}%`);
}
export async function whisperDone(r: { ok: boolean; srt: string; error: string }) {
  job.run = false;
  $('wgo').hidden = false;
  $('wstop').hidden = true;
  $('wbar').classList.remove('busy');
  setChip('');
  if (!r.ok) {
    $('wmsg').textContent = r.error || 'Whisper failed';
    $('wbar').hidden = true;
    toast('Subtitles: ' + (r.error || 'failed'));
    return;
  }
  $('wfill').style.width = '100%';
  $('wmsg').textContent = `Saved as ${base(r.srt)} next to the video`;
  if (state.queue.current && pkey(state.queue.current.path) !== pkey(job.file)) {
    toast(`Subtitles ready for ${base(job.file)}`);
    return;
  }
  await send('sub-add', r.srt, 'select', 'Whisper', state.settings.wLang || '');
  toast('Subtitles are ready and turned on', { label: 'Show file', fn: () => invoke('reveal', { path: r.srt }) });
  setTimeout(() => {
    refreshTracks();
    refreshSubtitleList();
  }, 300);
}
