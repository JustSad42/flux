import { wr } from './util';
import { state } from './state';

/** Writes what changed: watch history (newest 300 files) and settings. Every 10 s, and on pause, close, settings changes. */
export function saveAll() {
  if (state.histDirty) {
    const keep = Object.entries(state.hist)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, 300);
    state.hist = Object.fromEntries(keep);
    wr('history.json', state.hist);
    state.histDirty = false;
  }
  if (state.setDirty) {
    wr('settings.json', state.settings);
    state.setDirty = false;
  }
}
