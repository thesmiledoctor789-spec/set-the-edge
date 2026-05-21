export interface DraftHistoryEntry {
  id: string;
  startedAt: string;
  lastUpdatedAt: string;
  teams: number;
  picksCount: number;
  label?: string;
}

const HISTORY_KEY = 'bbm-draft-history';
const DELETED_KEY = 'bbm-draft-deleted';
const MAX_ENTRIES = 150;
const MAX_DELETED = 500;

export function getDraftHistory(): DraftHistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function getDeletedIds(): string[] {
  try {
    const raw = localStorage.getItem(DELETED_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export function isDraftDeleted(id: string): boolean {
  return getDeletedIds().includes(id);
}

export function markDraftDeleted(id: string): void {
  const list = getDeletedIds().filter(x => x !== id);
  list.unshift(id);
  if (list.length > MAX_DELETED) list.length = MAX_DELETED;
  localStorage.setItem(DELETED_KEY, JSON.stringify(list));
}

export function unmarkDraftDeleted(id: string): void {
  const list = getDeletedIds().filter(x => x !== id);
  localStorage.setItem(DELETED_KEY, JSON.stringify(list));
}

export function upsertDraftHistory(entry: DraftHistoryEntry): void {
  if (isDraftDeleted(entry.id)) return;
  const list = getDraftHistory().filter(e => e.id !== entry.id);
  list.unshift(entry);
  if (list.length > MAX_ENTRIES) list.length = MAX_ENTRIES;
  localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
}

export function deleteDraftFromHistory(id: string): void {
  const list = getDraftHistory().filter(e => e.id !== id);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
  localStorage.removeItem(`draft-${id}`);
  markDraftDeleted(id);
}

export function restoreDraftToHistory(entry: DraftHistoryEntry): void {
  unmarkDraftDeleted(entry.id);
  const list = getDraftHistory().filter(e => e.id !== entry.id);
  list.unshift(entry);
  if (list.length > MAX_ENTRIES) list.length = MAX_ENTRIES;
  localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
}

export function formatDraftAge(isoDate: string): string {
  const diff = Date.now() - new Date(isoDate).getTime();
  const mins  = Math.floor(diff / 60_000);
  const hours = Math.floor(diff / 3_600_000);
  const days  = Math.floor(diff / 86_400_000);
  if (mins  <  1) return 'just now';
  if (mins  < 60) return `${mins}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days  <  7) return `${days}d ago`;
  return new Date(isoDate).toLocaleDateString();
}
