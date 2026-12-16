import { invoke } from '@tauri-apps/api/core';
import { pkey } from './queue/queue';
import { parse } from './queue/match';
import { paintIcons } from './icons';
import { $, fmt, prettyName, wr } from './util';
import { send } from './mpv';
import { state, dur0 } from './state';
import { refreshSubtitleList } from './tracks';
import { tl, chapterAt, skipTick, renderChapters } from './timeline';

interface QueueActions {
  play(index: number): void;
  openPath(path: string): void;
  remove(index: number): void;
  askRecycle(index: number): void;
}

let queueActions: QueueActions;
export function bindQueue(actions: QueueActions) {
  queueActions = actions;
}

export function setTab(t: typeof state.tab, open = true) {
  state.tab = t;
  document
    .querySelectorAll<HTMLElement>('#tabs button')
    .forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  ['queue', 'chapters', 'subs'].forEach((n) => {
    $('p-' + n).hidden = n !== t;
  });
  $('tabs').style.setProperty('--t', String(['queue', 'chapters', 'subs'].indexOf(t)));
  if (open) $('side').classList.add('open');
  if (t === 'subs') refreshSubtitleList();
}

let probeGen = 0;
let probeTimer = 0;
let lastPlayIcon = '';

// ---- UI ----
/** Read durations of the next files in the background so the queue shows them before they play. */
function probeMissing() {
  clearTimeout(probeTimer);
  probeTimer = window.setTimeout(() => {
    const paths = state.queue.items
      .slice(Math.max(0, state.queue.cur - 20))
      .map((i) => i.path)
      .filter((p) => dur0(p) == null)
      .slice(0, 120);
    if (paths.length) invoke('probe_durations', { paths, id: ++probeGen }).catch(() => {});
  }, 800);
}
export function setVol(v: number) {
  const el = $('vol') as HTMLInputElement;
  el.value = String(v);
  el.style.setProperty('--v', (v / 130) * 100 + '%');
}
export function ui() {
  skipTick();
  document.body.classList.toggle('playing', !state.paused && state.loaded);
  const sideOpen = $('side').classList.contains('open');
  if (!$('bar').classList.contains('on') && !sideOpen) return; // nothing visible to update
  const icon = state.paused ? 'play' : 'pause';
  if (icon !== lastPlayIcon) {
    lastPlayIcon = icon;
    $('bplay').dataset.i = icon;
    paintIcons($('bar'));
  }
  $('time').textContent = `${fmt(state.pos)} / ${fmt(state.dur)}`;
  const f = state.dur ? Math.min(1, state.pos / state.dur) : 0;
  tl.style.setProperty('--p', String(f));
  tl.setAttribute('aria-valuemax', String(Math.round(state.dur)));
  tl.setAttribute('aria-valuenow', String(Math.round(state.pos)));
  const k = chapterAt(state.pos);
  if (k !== state.curChap) {
    state.curChap = k;
    renderChapters();
  }
  const c = state.queue.current,
    p = c ? parse(c.path) : null;
  $('nsub').textContent = [
    p?.num != null && p.tag !== 'date' ? (p.season ? `S${p.season} · E${p.num}` : `Episode ${p.num}`) : '',
    k >= 0 ? state.chapters[k].title : '',
    state.queue.items.length > 1 ? `${state.queue.cur + 1} of ${state.queue.items.length}` : '',
  ]
    .filter(Boolean)
    .join('  ·  ');
  const bar = document.querySelector<HTMLElement>('#list li.cur .pbar i');
  if (bar && state.dur) bar.style.width = f * 100 + '%';
}
function btn(icon: string, title: string, f: () => void) {
  const b = document.createElement('button');
  b.className = 'ib sm';
  b.dataset.i = icon;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.onclick = (ev) => {
    ev.stopPropagation();
    f();
  };
  return b;
}
export function render() {
  $('qcount').textContent = `Queue · ${state.queue.items.length}`;
  const rep = $('qrep');
  rep.dataset.i = state.queue.repeat === 'one' ? 'repeat1' : 'repeat';
  rep.title = 'Repeat: ' + state.queue.repeat;
  rep.classList.toggle('on', state.queue.repeat !== 'off');
  $('list').replaceChildren(
    ...state.queue.items.map((it, i) => {
      const li = document.createElement('li'),
        h = state.hist[pkey(it.path)],
        p = parse(it.path);
      li.className = i === state.queue.cur ? 'cur' : '';
      li.title = it.path;
      li.onclick = () => queueActions.play(i);
      li.style.setProperty('--n', String(Math.min(i, 14)));
      const badge = document.createElement('span');
      badge.className = 'badge';
      const bn = document.createElement('b');
      bn.textContent = p?.num != null && p.tag !== 'date' ? String(p.num).padStart(2, '0') : String(i + 1);
      const eq = document.createElement('span');
      eq.className = 'eq';
      eq.innerHTML = '<i></i><i></i><i></i>';
      badge.append(bn, eq);
      const nm = document.createElement('span');
      nm.className = 'nm';
      const b = document.createElement('b');
      b.textContent = prettyName(it.path);
      const sm = document.createElement('small');
      sm.textContent = it.auto ? '' : 'added by you';
      nm.append(b, sm);
      const right = document.createElement('span');
      const d = document.createElement('span');
      d.className = 'du';
      d.textContent = dur0(it.path) ? fmt(dur0(it.path)!) : '';
      const acts = document.createElement('span');
      acts.className = 'acts';
      acts.append(
        btn('up', 'Move up', () => {
          state.queue.move(i, i - 1);
          changed();
        }),
        btn('down', 'Move down', () => {
          state.queue.move(i, i + 1);
          changed();
        }),
        btn('top', 'Play next', () => {
          state.queue.move(i, i > state.queue.cur ? state.queue.cur + 1 : state.queue.cur);
          changed();
        }),
        btn('x', 'Remove from queue', () => queueActions.remove(i)),
        btn('trash', 'Move the file to the Recycle Bin', () => queueActions.askRecycle(i))
      );
      right.append(d, acts);
      li.append(badge, nm, right);
      const pp = i === state.queue.cur ? state.pos : (h?.pos ?? 0),
        dd = i === state.queue.cur ? state.dur : (dur0(it.path) ?? 0);
      if (dd && pp) {
        const pb = document.createElement('span');
        pb.className = 'pbar';
        const bi = document.createElement('i');
        bi.style.width = (pp / dd) * 100 + '%';
        pb.append(bi);
        li.append(pb);
      }
      return li;
    })
  );
  paintIcons($('list'));
  filterQueue();
  $('list').querySelector('li.cur')?.scrollIntoView({ block: 'nearest' });
}
/** Queue search: every word must appear in the name (or the folder), in any order. */
export function filterQueue() {
  const words = ($('qsearch') as HTMLInputElement).value.toLowerCase().split(/\s+/).filter(Boolean);
  let shown = 0;
  [...$('list').children].forEach((li, i) => {
    const it = state.queue.items[i];
    if (!it) return;
    const hay = (prettyName(it.path) + ' ' + it.path).toLowerCase();
    const hit = words.every((w) => hay.includes(w));
    li.classList.toggle('miss', !hit);
    if (hit) shown++;
  });
  $('qnone').hidden = !words.length || shown > 0;
}
export function changed() {
  render();
  paintIcons($('p-queue'));
  applyRepeat();
  probeMissing();
  if (state.settings.rememberQueue) wr('queue.json', state.queue);
}
const applyRepeat = () => send('set_property', 'loop-file', state.queue.repeat === 'one' ? 'inf' : 'no');

export function renderRecent() {
  const items = Object.entries(state.hist)
    .filter(([, h]) => h.at)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, 6);
  $('rtitle').hidden = !items.length;
  $('recent').replaceChildren(
    ...items.map(([k, h], i) => {
      const li = document.createElement('li');
      li.style.animationDelay = i * 50 + 'ms';
      li.title = h.p ?? k;
      li.onclick = () => queueActions.openPath(h.p ?? k);
      const b = document.createElement('b');
      b.textContent = prettyName(h.p ?? k);
      const s = document.createElement('small');
      const left = h.dur ? Math.max(0, h.dur - h.pos) : 0;
      s.textContent =
        h.dur && h.pos > 15 && h.pos < h.dur - 30
          ? `${fmt(left)} left · resumes at ${fmt(h.pos)}`
          : h.dur
            ? fmt(h.dur)
            : '';
      li.append(b, s);
      if (h.dur && h.pos > 15) {
        const pb = document.createElement('i');
        pb.className = 'pb';
        pb.style.width = Math.min(100, (h.pos / h.dur) * 100) + '%';
        li.append(pb);
      }
      return li;
    })
  );
}
