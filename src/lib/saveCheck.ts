// What the workspace tells a person about their work: whether it is saved,
// and why a file could not be opened. Plain functions, so they can be tested.

/** Edits are sent a moment after they are made; Ctrl+S waits this long first. */
export const SAVE_CHECK_SETTLE_MS = 1500;

interface WaitingWrite { status: 'pending' | 'conflict' | 'blocked'; error?: string }

const changes = (count: number) => (count === 1 ? '1 change' : `${count} changes`);

/**
 * The true state of the save queue after a retry, in words.
 * - nothing waiting: saved;
 * - a change that differs from what another device saved ("conflict"): it
 *   needs the person's decision, and the "Unsaved changes" bar offers it;
 * - anything else still waiting: kept on this device and sent again without
 *   the person doing anything.
 */
export function describeSaveState(writes: readonly WaitingWrite[], online: boolean): { saved: boolean; message: string } {
  if (writes.length === 0) return { saved: true, message: 'Everything is saved ✓' };
  const conflicts = writes.filter(write => write.status === 'conflict').length;
  if (conflicts > 0) {
    return { saved: false, message: `${changes(conflicts)} could not be saved and ${conflicts === 1 ? 'needs' : 'need'} your decision: see "Unsaved changes" above the document.` };
  }
  const waiting = writes.length;
  const kept = `${changes(waiting)} ${waiting === 1 ? 'is' : 'are'} kept on this device`;
  if (!online) return { saved: false, message: `You are offline. ${kept} and will be sent when you are back online.` };
  if (writes.some(write => write.error)) {
    return { saved: false, message: `Not saved yet: the server could not be reached. ${kept} and will be sent again automatically.` };
  }
  return { saved: false, message: `Not saved yet. ${kept}. Keep this tab open while they are sent.` };
}

/** Why a chosen file did not open, for the person who chose it. */
export function couldNotOpenMessage(fileName: string, error: unknown): string {
  const name = fileName.length > 40 ? `${fileName.slice(0, 37)}…` : fileName;
  const detail = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '');
  if (/password/i.test(detail)) return `"${name}" is protected by a password and cannot be opened here.`;
  if (/quota|storage|could not keep the file/i.test(detail)) return `"${name}" could not be kept on this device: its storage is full.`;
  if (/Account changed/i.test(detail)) return `"${name}" was not opened because the account changed.`;
  return `"${name}" could not be opened. The file may be damaged.`;
}
