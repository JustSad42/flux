import { check as checkForUpdate } from '@tauri-apps/plugin-updater';
import { $ } from './util';
import { toast } from './overlay';
import { saveAll } from './persistence';

// ---- updates: from the GitHub releases, signed; checked quietly a little after start ----
let updBusy = false;
export async function checkUpdate(manual: boolean) {
  if (updBusy) return;
  updBusy = true;
  try {
    const u = await checkForUpdate();
    if (!u) {
      if (manual) toast('Flux is up to date');
      return;
    }
    const go = async () => {
      toast(`Downloading Flux ${u.version}…`, undefined, 600000);
      saveAll();
      try {
        await u.downloadAndInstall();
      } catch (e) {
        toast('Update failed: ' + String(e));
      }
    };
    if (manual) {
      ($('settings') as HTMLDialogElement).close();
    }
    toast(`Flux ${u.version} is available`, { label: 'Update now', fn: go }, manual ? 30000 : 15000);
  } catch (e) {
    if (manual) toast('Could not check for updates: ' + String(e));
  } finally {
    updBusy = false;
  }
}
