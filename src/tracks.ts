import { invoke } from '@tauri-apps/api/core';
import { base, dirname, join, kindOf } from './queue/match';
import { isSub, pickSubs } from './media/subs';
import { $, wr } from './util';
import { ask, osd, send } from './mpv';
import { openMenu, toast } from './overlay';
import { state, seriesKey } from './state';
import { saveAll } from './persistence';

// ---- audio: mix every track into one (per folder/show), even out loudness (global) ----
const LEVEL = 'dynaudnorm=f=200:g=11:p=0.9';
export const audioTracks = () => state.tracks.filter((t) => t.type === 'audio');
export function applyAudio() {
  const c = state.queue.current,
    a = audioTracks(),
    want = !!(c && state.prefs[seriesKey(c.path)]?.mix) && a.length > 1;
  if (want) {
    state.mixing = true;
    send('set_property', 'af', '');
    send(
      'set_property',
      'lavfi-complex',
      `${a.map((t) => `[aid${t.id}]`).join('')}amix=inputs=${a.length}:normalize=0${state.settings.normalize ? ',' + LEVEL : ''}[ao]`
    );
  } else {
    if (state.mixing) {
      state.mixing = false;
      send('set_property', 'lavfi-complex', '');
    }
    send('set_property', 'af', state.settings.normalize ? `lavfi=[${LEVEL}]` : '');
  }
}
function toggleMix() {
  const c = state.queue.current;
  if (!c) return;
  const p = (state.prefs[seriesKey(c.path)] ??= {});
  p.mix = !p.mix;
  wr('prefs.json', state.prefs);
  applyAudio();
  osd(p.mix ? `Mixing all ${audioTracks().length} audio tracks` : 'Audio: one track');
}
function toggleLevel() {
  state.settings.normalize = !state.settings.normalize;
  state.setDirty = true;
  saveAll();
  applyAudio();
  osd(state.settings.normalize ? 'Even out loudness: on' : 'Even out loudness: off');
}
export function audioMenu() {
  const a = audioTracks(),
    sel = a.find((t) => t.selected);
  openMenu('baud', [
    { head: 'Audio' },
    ...a.map((t) => ({
      label: `${t.title || 'Track ' + t.id}`,
      note: [t.lang, t.codec].filter(Boolean).join(' · '),
      on: !state.mixing && t.id === sel?.id,
      fn: () => {
        if (state.mixing) {
          const c = state.queue.current;
          if (c) {
            (state.prefs[seriesKey(c.path)] ??= {}).mix = false;
            wr('prefs.json', state.prefs);
          }
          applyAudio();
        }
        send('set_property', 'aid', t.id);
        setTimeout(refreshTracks, 200);
      },
    })),
    ...(a.length > 1
      ? [
          { sep: true },
          {
            label: `Mix all ${a.length} tracks`,
            note: 'remembered for this folder',
            tog: true,
            on: state.mixing,
            fn: toggleMix,
          },
        ]
      : []),
    { sep: true },
    {
      label: 'Even out loudness',
      note: 'quiet voices up, loud bangs down',
      tog: true,
      on: state.settings.normalize,
      fn: toggleLevel,
    },
  ]);
}

// ---- subtitle look and timing ----
export function applySubStyle() {
  send('set_property', 'sub-scale', state.settings.subScale);
  send('set_property', 'sub-pos', state.settings.subPos);
  send('set_property', 'sub-border-style', state.settings.subBox ? 'background-box' : 'outline-and-shadow');
  send('set_property', 'sub-back-color', '#B0000000');
}
export function subStyleUi() {
  ($('ssize') as HTMLInputElement).value = String(state.settings.subScale);
  ($('spos') as HTMLInputElement).value = String(state.settings.subPos);
  ($('sbox') as HTMLInputElement).checked = state.settings.subBox;
  $('sdelay').textContent = (state.subDelay > 0 ? '+' : '') + state.subDelay.toFixed(1) + ' s';
}
export function bindSubStyle(act: (action: string) => void) {
  const on = (id: string, f: (el: HTMLInputElement) => void) => {
    const el = $(id) as HTMLInputElement;
    el.oninput = () => {
      f(el);
      state.setDirty = true;
      applySubStyle();
    };
    el.onchange = () => saveAll();
  };
  on('ssize', (el) => {
    state.settings.subScale = +el.value;
  });
  on('spos', (el) => {
    state.settings.subPos = +el.value;
  });
  on('sbox', (el) => {
    state.settings.subBox = el.checked;
  });
  $('sdm').onclick = () => act('subearly');
  $('sdp').onclick = () => act('sublate');
  $('sd0').onclick = () => send('set_property', 'sub-delay', 0);
}

// ---- audio, subtitles ----
export const track = async (prop: 'aid' | 'sid', label: string, kind: 'audio' | 'sub') => {
  if (kind === 'audio' && state.mixing) {
    // A while mixing: back to single tracks, starting with the current one
    const c = state.queue.current;
    if (c) {
      (state.prefs[seriesKey(c.path)] ??= {}).mix = false;
      wr('prefs.json', state.prefs);
    }
    applyAudio();
    osd('Audio: one track');
    return;
  }
  send('cycle', prop);
  send(
    'show-text',
    `${label}: \${${prop}} \${current-tracks/${kind}/lang} \${current-tracks/${kind}/title}`,
    2000
  );
  const c = state.queue.current;
  if (!c) return;
  const id = await ask('get_property', prop); // false/'no' = off
  const lang = id ? await ask('get_property', `current-tracks/${kind}/lang`) : null;
  const p = (state.prefs[seriesKey(c.path)] ??= {});
  if (kind === 'audio') {
    if (typeof lang === 'string') p.a = lang;
  } else p.s = id ? (typeof lang === 'string' ? lang : p.s) : 'no';
  wr('prefs.json', state.prefs); // next episode of this show opens with the same choice
  refreshTracks();
};
export async function refreshTracks() {
  state.tracks = (await ask('get_property', 'track-list')) ?? [];
  renderSubs();
}
const dedupe = <T extends { full: string }>(l: T[]) =>
  l.filter((x, i) => l.findIndex((y) => y.full.toLowerCase() === x.full.toLowerCase()) === i);
async function subFiles(dir: string) {
  const out: { rel: string; full: string }[] = [];
  const dirs = ['', 'Subs', 'Subtitles', 'Sub'];
  const lists = await Promise.allSettled(
    dirs.map((d) => invoke<string[]>('list_dir', { dir: d ? join(dir, d) : dir, id: 0, recursive: false }))
  );
  lists.forEach((r, i) => {
    if (r.status === 'fulfilled')
      for (const n of r.value)
        if (isSub(n))
          out.push({ rel: dirs[i] ? join(dirs[i], n) : n, full: join(dirs[i] ? join(dir, dirs[i]) : dir, n) });
  });
  return out;
}
/** Find the subtitle file(s) that belong to this episode; load the best one unless the file already has a good track. */
export async function autoSubs() {
  const c = state.queue.current;
  if (!c || kindOf(c.path) !== 'video') return;
  await refreshSubtitleList();
  if (
    !state.settings.autoSubs ||
    state.prefs[seriesKey(c.path)]?.s === 'no' ||
    state.queue.current?.path !== c.path
  )
    return;
  const subs = state.tracks.filter((t) => t.type === 'sub');
  const want = state.settings.subLang;
  const embedded = subs.find((t) => !t.external && t.lang === want);
  const sel = subs.find((t) => t.selected);
  if (sel && sel.lang === want) return; // already showing the right language
  if (embedded) {
    send('set_property', 'sid', embedded.id);
    toast(`Subtitles: ${embedded.title || embedded.lang}`);
    return;
  }
  const best = state.subCands[0];
  if (!best || (best.lang && best.lang !== want && sel)) return; // do not replace a track with a worse-language file
  if (
    subs.some(
      (t) =>
        t.external && String(t['external-filename'] ?? '').toLowerCase() === best.full.toLowerCase() && t.selected
    )
  )
    return;
  await send('sub-add', best.full, 'select', base(best.name), best.lang ?? '');
  toast(`Subtitles: ${base(best.name)}${best.lang ? ` (${best.lang})` : ''}`);
  refreshTracks();
}
export function renderSubs() {
  const subs = state.tracks.filter((t) => t.type === 'sub');
  const mk = (cur: boolean, text: string, fn: () => void) => {
    const li = document.createElement('li');
    li.className = cur ? 'cur' : '';
    li.onclick = fn;
    const d = document.createElement('i');
    d.className = 'dot';
    const s = document.createElement('span');
    s.textContent = text;
    li.append(d, s);
    return li;
  };
  $('subtracks').replaceChildren(
    mk(!subs.some((t) => t.selected), 'Off', () => {
      send('set_property', 'sid', 'no');
      const c = state.queue.current;
      if (c) {
        (state.prefs[seriesKey(c.path)] ??= {}).s = 'no';
        wr('prefs.json', state.prefs);
      }
      setTimeout(refreshTracks, 150);
    }),
    ...subs.map((t) =>
      mk(
        !!t.selected,
        `${t.external ? base(t['external-filename'] ?? 'External') : t.title || 'Track ' + t.id}${t.lang ? ' · ' + t.lang : ''}`,
        () => {
          send('set_property', 'sid', t.id);
          const c = state.queue.current;
          if (c && t.lang) {
            const p = (state.prefs[seriesKey(c.path)] ??= {});
            p.s = t.lang;
            wr('prefs.json', state.prefs);
          }
          setTimeout(refreshTracks, 150);
        }
      )
    )
  );
  $('subfound').replaceChildren(
    ...state.subCands.map((s) =>
      mk(false, `${base(s.name)}${s.lang ? ' · ' + s.lang : ''}`, async () => {
        await send('sub-add', s.full, 'select', base(s.name), s.lang ?? '');
        setTimeout(refreshTracks, 200);
      })
    )
  );
  $('subnone').hidden = state.subCands.length > 0 || !state.queue.current;
}

export async function refreshSubtitleList() {
  const c = state.queue.current;
  if (!c) return;
  const files = await subFiles(dirname(c.path));
  if (state.queue.current?.path !== c.path) return;
  state.subCands = dedupe(
    pickSubs(
      c.path,
      files.map((f) => f.rel),
      state.settings.subLang
    ).map((r) => ({ ...r, full: files.find((f) => f.rel === r.name)!.full }))
  );
  renderSubs();
}
