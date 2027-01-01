// A copy of a primitive's unsaved source in browser storage, per user and
// transform. Source is never autosaved, because Save compiles it (decision
// 0022). Every storage call may throw (quota, private mode): a failure only
// means there is no backup.

export interface SourceBackup {
  source: string;
  // The saved source the edits were made on.
  savedSource: string;
  at: number;
}

// `current` follows the edits. `kept` holds backups that have been offered for
// restore, newest first, so that later edits do not overwrite them.
export interface SourceBackups {
  current?: SourceBackup;
  kept?: SourceBackup[];
}

const KEPT_MAX = 3;

export type BackupStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface RestoreOffer {
  backup: SourceBackup;
  savedChanged: boolean;
}

const keyFor = (userId: string, transformId: number) => `audio-dsp-source-backup:${userId}:${transformId}`;

// Line endings don't count, as in isSourceDirty.
export const sameSource = (a: string, b: string) => a.replace(/\r\n?/g, "\n") === b.replace(/\r\n?/g, "\n");

function read(storage: BackupStorage, key: string): SourceBackups {
  const valid = (b?: SourceBackup) =>
    typeof b?.source === "string" && typeof b.savedSource === "string" ? b : undefined;
  try {
    const parsed = JSON.parse(storage.getItem(key) ?? "{}") as SourceBackups;
    const kept = Array.isArray(parsed?.kept) ? parsed.kept.filter(valid) : [];
    return { current: valid(parsed?.current), kept };
  } catch {
    return {};
  }
}

function store(storage: BackupStorage, key: string, { current, kept = [] }: SourceBackups): void {
  try {
    if (current || kept.length > 0) storage.setItem(key, JSON.stringify({ current, kept }));
    else storage.removeItem(key);
  } catch {
    // No backup; editing goes on.
  }
}

export function writeBackup(storage: BackupStorage, userId: string, transformId: number, backup: SourceBackup): void {
  const key = keyFor(userId, transformId);
  store(storage, key, { ...read(storage, key), current: backup });
}

export function removeBackups(storage: BackupStorage, userId: string, transformId: number): void {
  store(storage, keyFor(userId, transformId), {});
}

/** The edits are gone (undone); backups offered earlier stay. */
export function removeCurrentBackup(storage: BackupStorage, userId: string, transformId: number): void {
  const key = keyFor(userId, transformId);
  store(storage, key, { kept: read(storage, key).kept });
}

/**
 * The newest backup worth offering for `savedSource`, set aside so that edits
 * made before the user answers don't overwrite it. Ones that match the saved
 * source are dropped.
 */
export function restoreOffer(
  storage: BackupStorage,
  userId: string,
  transformId: number,
  savedSource: string,
): RestoreOffer | null {
  const key = keyFor(userId, transformId);
  const { current, kept = [] } = read(storage, key);
  const differing: SourceBackup[] = [];
  for (const b of current ? [current, ...kept] : kept) {
    if (sameSource(b.source, savedSource) || differing.some((d) => sameSource(d.source, b.source))) continue;
    differing.push(b);
  }
  store(storage, key, { kept: differing.slice(0, KEPT_MAX) });
  const backup = differing[0];
  return backup ? { backup, savedChanged: !sameSource(backup.savedSource, savedSource) } : null;
}

/** "Delete backup": the offered one. */
export function deleteBackup(storage: BackupStorage, userId: string, transformId: number, offered: SourceBackup): void {
  const key = keyFor(userId, transformId);
  const { current, kept = [] } = read(storage, key);
  const other = (b: SourceBackup) => !sameSource(b.source, offered.source);
  store(storage, key, { current: current && other(current) ? current : undefined, kept: kept.filter(other) });
}
