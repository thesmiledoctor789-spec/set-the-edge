// Tiny localStorage-backed store with subscriptions (useSyncExternalStore
// compatible). Shared by the league, profile, and market-selection stores.

export interface LocalStore<T> {
  read: () => T;
  write: (next: T) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createLocalStore<T>(
  storageKey: string,
  fallback: () => T,
  /** Coerce whatever was loaded into a structurally valid T — malformed
   *  storage must never crash callers. */
  sanitize?: (loaded: T) => T,
): LocalStore<T> {
  let cache: T | null = null;
  const listeners = new Set<() => void>();

  const read = (): T => {
    if (cache !== null) return cache;
    try {
      const raw = localStorage.getItem(storageKey);
      const merged = raw
        ? { ...fallback(), ...(JSON.parse(raw) as T) }
        : fallback();
      cache = sanitize ? sanitize(merged) : merged;
    } catch {
      cache = fallback();
    }
    return cache;
  };

  const write = (next: T): void => {
    cache = next;
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Storage full/unavailable — keep the in-memory copy.
    }
    listeners.forEach((l) => l());
  };

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  return { read, write, subscribe };
}
