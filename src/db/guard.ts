// iPhone can end the storage of an app it holds in the background ("Connection to Indexed Database server lost"). From
// then on nothing is saved and every tap is lost without a word, until the page is loaded again. So the app checks when
// storage closes, when it comes back to the screen and after anything that failed, and loads itself again when storage
// does not answer. Everything saved before is still there.
import { db } from './db';

const LAST = 'ragnarok.reloadedAt';
/** Storage that is still silent this soon after a reload needs the phone's owner. */
const AGAIN_MS = 30_000;

/** Whether the database answers a simple question. */
export async function storageAnswers(): Promise<boolean> {
  try {
    await db.device.count();
    return true;
  } catch {
    return false;
  }
}

/** `reload` loads the page again, `stuck` says that this did not help. */
export function guardStorage(reload: () => void, stuck: () => void): () => void {
  let asking = false;
  const check = async () => {
    if (asking || document.visibilityState !== 'visible') return;
    asking = true;
    const ok = await storageAnswers();
    asking = false;
    if (ok) return;
    const last = Number(sessionStorage.getItem(LAST) ?? 0);
    if (Date.now() - last < AGAIN_MS) return stuck();
    sessionStorage.setItem(LAST, String(Date.now()));
    reload();
  };
  const onEvent = () => void check();
  document.addEventListener('visibilitychange', onEvent);
  window.addEventListener('unhandledrejection', onEvent);
  db.on('close', onEvent);
  return () => {
    document.removeEventListener('visibilitychange', onEvent);
    window.removeEventListener('unhandledrejection', onEvent);
    db.on('close').unsubscribe(onEvent);
  };
}
