import { pkey, Queue } from './queue/queue';
import { dirname, parse, Opts } from './queue/match';
import { DEF, Settings, Hist, Prefs } from './settings';
import { Chap, Band } from './media/markers';
import { SubCand } from './media/subs';

interface MediaTrack {
  id: number;
  type: 'audio' | 'video' | 'sub';
  title?: string;
  lang?: string;
  codec?: string;
  selected?: boolean;
  external?: boolean;
  'external-filename'?: string;
}

export const skipDone = new Set<string>();
export const durs: Record<string, number> = {};

export const state = {
  settings: { ...DEF } as Settings,
  hist: {} as Hist,
  prefs: {} as Prefs,
  queue: new Queue(),
  pos: 0,
  dur: 0,
  paused: true,
  loaded: false,
  ready: false,
  modal: false,
  speedNow: 1,
  histDirty: false,
  setDirty: false,
  scanGen: 0,
  seeking: false,
  chapters: [] as Chap[],
  bands: [] as Band[],
  tracks: [] as MediaTrack[],
  subCands: [] as (SubCand & { full: string })[],
  curChap: -1,
  abA: null as number | null,
  abB: null as number | null,
  preloading: false,
  applyPrefs: null as { a?: string; s?: string } | null,
  nearBottom: false,
  mixing: false,
  subDelay: 0,
  tab: 'queue' as 'queue' | 'chapters' | 'subs',
};

export const dur0 = (path: string) => durs[pkey(path)] ?? state.hist[pkey(path)]?.dur;

export const opts = (all = false): Opts => ({
  sensitivity: state.settings.sensitivity,
  sameCategory: state.settings.sameCategory,
  includeAll: all || state.settings.includeAll,
  max: state.settings.maxAuto,
  wholeFolder: state.settings.wholeFolder,
});
export const seriesKey = (path: string) => parse(path)?.series || pkey(dirname(path));
