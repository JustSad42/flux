import { $ } from './util';
import { menuOpen, onMenuOpen, setFloat } from './overlay';
import { state } from './state';
import { hidePreview } from './timeline';
import { ui } from './view';

let idleTimer = 0;
let overBar = false;

// ---- controls hide when the mouse is still ----
export function wake() {
  if (!state.loaded) return;
  if (!$('bar').classList.contains('on')) {
    document.body.classList.remove('idle');
    setFloat($('bar'), true);
    ui();
  }
  clearTimeout(idleTimer);
  idleTimer = window.setTimeout(doze, Math.max(1, state.settings.hideAfter) * 1000);
}
function doze() {
  // stays up while the pointer is on the controls, near the bottom edge (also in fullscreen), dragging, or a menu is open
  if (overBar || state.nearBottom || state.seeking || state.modal || menuOpen()) {
    idleTimer = window.setTimeout(doze, 500);
    return;
  }
  document.body.classList.add('idle');
  setFloat($('bar'), false);
  hidePreview();
}

export function bindControls() {
  $('bar').onmouseenter = () => {
    overBar = true;
  };
  $('bar').onmouseleave = () => {
    overBar = false;
    wake();
  };
  addEventListener('mousemove', () => wake());
  onMenuOpen(() => wake());
}
