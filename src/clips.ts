import { clipRange } from './media/playback';
import { invoke } from '@tauri-apps/api/core';
import { base } from './queue/match';
import { $, fmt } from './util';
import { ask, send } from './mpv';
import { openMenu, toast } from './overlay';
import { Settings } from './settings';
import { state } from './state';
import { audioTracks } from './tracks';

const CLIPMODES: { mode: Settings['clipMode']; label: string; note: string }[] = [
  { mode: 'copy', label: 'Fast copy', note: 'original quality, starts on a keyframe' },
  { mode: 'exact', label: 'Exact cut', note: 'frame-exact, GPU re-encode' },
  { mode: 'small', label: 'Small for Discord', note: 'under 10 MB' },
];
/** X or "Save clip": choose how to save the marked part (the last choice is highlighted, Enter-free: one click). */
export function clipMenu() {
  const range = clipRange(state.abA, state.abB);
  if (!range) return toast('Press L where the clip starts and L again where it ends, then X to save it');
  const d = range.end - range.start;
  openMenu($('bclip').hidden ? 'bplay' : 'bclip', [
    { head: `Save ${fmt(d)} clip` },
    ...CLIPMODES.map((m) => ({
      label: m.label,
      note: m.note + (m.mode !== 'copy' && state.mixing ? ' · all tracks mixed' : ''),
      on: state.settings.clipMode === m.mode,
      fn: () => {
        state.settings.clipMode = m.mode;
        state.setDirty = true;
        exportClip(m.mode);
      },
    })),
  ]);
}
async function exportClip(mode: Settings['clipMode']) {
  const c = state.queue.current;
  const range = clipRange(state.abA, state.abB);
  if (!c || !range) return;
  const aid = await ask('get_property', 'aid');
  try {
    await invoke<string>('clip_export', {
      req: {
        path: c.path,
        ...range,
        aid: typeof aid === 'number' ? aid : null,
        mode,
        mix: state.mixing ? audioTracks().length : null,
      },
    });
    toast(
      `Saving clip ${fmt(range.start)}–${fmt(range.end)}${mode === 'copy' ? '' : ' (encoding on the GPU)'}…`,
      undefined,
      300000
    );
  } catch (e) {
    toast(String(e));
  }
}
export function clipDone(r: { ok: boolean; out: string; error: string }) {
  if (!r.ok) return toast('Clip: ' + r.error);
  send('set_property', 'ab-loop-a', 'no');
  send('set_property', 'ab-loop-b', 'no');
  toast(
    `Clip saved: ${base(r.out)}`,
    { label: 'Show in folder', fn: () => invoke('reveal', { path: r.out }) },
    9000
  );
}
