// [DOM key, mpv key, action]: one table feeds both the page's keydown and mpv's own window (where focus usually is).
// Media keys are not here: Rust registers them as global hotkeys and sends "media-key" events (see init).
const KEYS: [dom: string, mpv: string, action: string][] = [
  ['space', 'SPACE', 'toggle'], ['arrowleft', 'LEFT', 'seekb'], ['arrowright', 'RIGHT', 'seekf'],
  ['arrowup', 'UP', 'volup'], ['arrowdown', 'DOWN', 'voldn'], ['m', 'm', 'mute'], ['n', 'n', 'next'], ['p', 'p', 'prev'],
  ['q', 'q', 'queue'], ['c', 'c', 'chapters'], ['f', 'f', 'fs'], ['escape', 'ESC', 'esc'], ['a', 'a', 'aud'], ['s', 's', 'sub'],
  ['ctrl+o', 'Ctrl+o', 'open'], ['ctrl+d', 'Ctrl+d', 'folder'], ['g', 'g', 'whisper'], ['ctrl+g', 'Ctrl+g', 'whisper'], ['u', 'u', 'subpanel'],
  ['[', '[', 'slower'], [']', ']', 'faster'], ['backspace', 'BS', 'speed1'], ['1', '1', 'slow25'], ['2', '2', 'slow50'], ['3', '3', 'speed1'],
  [',', ',', 'fback'], ['.', '.', 'fstep'], ['l', 'l', 'abloop'], ['x', 'x', 'clip'], ['delete', 'DEL', 'recycle'],
  ['pageup', 'PGUP', 'chapprev'], ['pagedown', 'PGDWN', 'chapnext'], ['ctrl+s', 'Ctrl+s', 'shot'], ['i', 'i', 'intro'], ['o', 'o', 'outro'],
  ['ctrl+arrowleft', 'Ctrl+LEFT', 'subprev'], ['ctrl+arrowright', 'Ctrl+RIGHT', 'subnext'], ['z', 'z', 'subearly'], ['shift+z', 'Z', 'sublate'],
  ['0', '0', 'zoom0'], ['ctrl+f', 'Ctrl+f', 'search'], ['shift+a', 'A', 'audmenu'], ['ctrl+q', 'Ctrl+q', 'quit'],
];

const pageActions = new Map(KEYS.map(([dom, , action]) => [dom, action]));

export function shortcutAction({ key, ctrlKey, shiftKey }: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'shiftKey'>) {
  const ctrl = ctrlKey ? 'ctrl+' : '';
  const shift = shiftKey && /^[a-z]$/i.test(key) ? 'shift+' : '';
  const name = key === ' ' ? 'space' : key.toLowerCase();
  return pageActions.get(ctrl + shift + name);
}

// Single clicks, dragging, Ctrl+wheel zoom and mouse position come from flux.lua (it tells a click from a drag)
export const inputConf = [...KEYS.filter(([, mpv]) => mpv).map(([, k, a]) => `${k} script-message act ${a}`),
  'MBTN_LEFT_DBL script-message act fs', 'WHEEL_UP script-message act volup', 'WHEEL_DOWN script-message act voldn'].join('\n') + '\n';
