import { invoke } from '@tauri-apps/api/core';
import { $, wr } from './util';
import { closeMenu, syncRect, toast } from './overlay';
import { DEF, FIELDS, LIMITS } from './settings';
import { state } from './state';
import { startThumbs } from './timeline';
import { saveAll } from './persistence';

function buildSettings() {
  $('fields').replaceChildren(
    ...FIELDS.map(([key, label, hint, kind]) => {
      const row = document.createElement('div');
      row.className = 'srow';
      const t = document.createElement('div');
      const st = document.createElement('strong');
      st.textContent = label;
      const sm = document.createElement('small');
      sm.textContent = hint;
      t.append(st, sm);
      let el: HTMLInputElement | HTMLSelectElement;
      if (Array.isArray(kind)) {
        el = document.createElement('select');
        kind.forEach((o) => el.append(new Option(o, o)));
        el.value = String(state.settings[key]);
      } else {
        el = document.createElement('input');
        el.type = kind === 'bool' ? 'checkbox' : kind === 'num' ? 'number' : 'text';
        if (kind === 'bool') {
          (el as HTMLInputElement).checked = !!state.settings[key];
          el.className = 'switch';
        } else el.value = String(state.settings[key]);
      }
      el.onchange = () => {
        const [lo, hi] = LIMITS[key] ?? [1, 5000];
        const v =
          kind === 'bool'
            ? (el as HTMLInputElement).checked
            : kind === 'num'
              ? Math.max(lo, Math.min(hi, +el.value || (DEF[key] as number)))
              : el.value;
        (state.settings as any)[key] = v;
        state.setDirty = true;
        saveAll();
        if (key === 'rememberQueue') wr('queue.json', v ? state.queue : null);
        if (key === 'mediaKeys')
          invoke<string[]>('media_keys', { on: v }).then((t) => {
            if (v && t.length) toast('Another program already owns: ' + t.join(', '));
          });
        if (key === 'thumbnails' && v) startThumbs(true);
        if (key === 'keepInTray') invoke('set_tray', { on: v }).catch(() => {});
        if (key === 'trayIcon') invoke('tray_icon', { show: v }).catch(() => {});
        if (key === 'autostart') invoke('set_autostart', { on: v }).catch((e) => toast(String(e)));
      };
      row.append(t, el);
      return row;
    })
  );
}
export function openSettings() {
  buildSettings();
  closeMenu();
  state.modal = true;
  syncRect();
  ($('settings') as HTMLDialogElement).showModal();
}
