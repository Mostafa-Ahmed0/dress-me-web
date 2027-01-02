// Getting a wardrobe back from a backup file.
import { importBackup } from '../data/backup';
import { allItems } from '../data/db';
import { clearByItself, openPhotos } from './clear';
import { markKept } from './keep';
import { refreshCutouts } from './store';

/** Replaces everything with the backup. Returns what to tell the user, also when it failed. */
export async function restoreBackup(file: Blob): Promise<string> {
  try {
    const n = await importBackup(file);
    markKept(); // the file is still there
    await refreshCutouts();
    clearByItself(openPhotos(await allItems())); // older backups hold the photos only
    return `Backup restored: ${n} item${n === 1 ? '' : 's'}.`;
  } catch (e) {
    return (e as Error).message || "Couldn't import the backup.";
  }
}
