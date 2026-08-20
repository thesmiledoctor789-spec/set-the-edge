import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "@clerk/react";
import {
  clearGuestProfileLibrary,
  getGuestProfileLibrary,
  getProfileLibrary,
  isProfileLibraryEmpty,
  mergeProfileLibraries,
  replaceProfileLibrary,
  sanitizeProfileLibrary,
  setProfileLibraryAccount,
  subscribeProfileLibrary,
  type ProfileLibrary,
} from "@/lib/profile/draftProfileStore";

type DraftProfileSyncState =
  | "guest"
  | "loading"
  | "syncing"
  | "saved"
  | "error";

export interface DraftProfileSyncStatus {
  state: DraftProfileSyncState;
  label: string;
}

const GUEST_STATUS: DraftProfileSyncStatus = {
  state: "guest",
  label: "Guest only — sign in to sync",
};

const DraftProfileSyncContext =
  createContext<DraftProfileSyncStatus>(GUEST_STATUS);

interface ServerProfileDocument {
  library: ProfileLibrary | null;
  revision: number;
  updatedAt: string | null;
}

function librariesEqual(a: ProfileLibrary, b: ProfileLibrary): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function emptyServerLibrary(): ProfileLibrary {
  return sanitizeProfileLibrary({
    version: 2,
    byLeague: {},
    saved: {},
    deletedByLeague: {},
    deletedSaved: {},
  });
}

function cleanServerDocument(value: unknown): ServerProfileDocument {
  const doc = value as Partial<ServerProfileDocument> | null;
  const revision =
    typeof doc?.revision === "number" &&
    Number.isInteger(doc.revision) &&
    doc.revision >= 0
      ? doc.revision
      : 0;
  return {
    library: doc?.library
      ? sanitizeProfileLibrary(doc.library as ProfileLibrary)
      : null,
    revision,
    updatedAt: typeof doc?.updatedAt === "string" ? doc.updatedAt : null,
  };
}

/**
 * Keeps the established profile-library document local-first while adding
 * account sync. Guest data remains in the historical browser-local key.
 * Signed-in data uses an isolated per-user cache and optimistic revisions.
 */
export function DraftProfileSync({ children }: { children: ReactNode }) {
  const { isLoaded, userId, getToken } = useAuth();
  const [status, setStatus] = useState<DraftProfileSyncStatus>(
    isLoaded && !userId
      ? GUEST_STATUS
      : { state: "loading", label: "Loading profile…" },
  );

  useEffect(() => {
    if (!isLoaded) {
      setStatus({ state: "loading", label: "Loading profile…" });
      return;
    }

    if (!userId) {
      setProfileLibraryAccount(null);
      setStatus(GUEST_STATUS);
      return;
    }

    let disposed = false;
    let hydrated = false;
    let suppressLocalWrite = false;
    let revision = 0;
    let saveTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    const abortController = new AbortController();
    const guestAtSignIn = getGuestProfileLibrary();
    const shouldMigrateGuest = !isProfileLibraryEmpty(guestAtSignIn);
    let guestMigrationPending = shouldMigrateGuest;

    setProfileLibraryAccount(userId);
    setStatus({ state: "loading", label: "Loading account profile…" });

    const request = async (
      method: "GET" | "PUT",
      body?: { library: ProfileLibrary; revision: number },
    ): Promise<{ response: Response; document: ServerProfileDocument }> => {
      const token = await getToken();
      const response = await fetch("/api/user/draft-profile", {
        method,
        credentials: "include",
        signal: abortController.signal,
        headers: {
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      let parsed: unknown = null;
      try {
        parsed = await response.json();
      } catch {
        // The status code below still produces an actionable sync error.
      }
      return { response, document: cleanServerDocument(parsed) };
    };

    const applyLibrary = (library: ProfileLibrary): void => {
      if (disposed) return;
      suppressLocalWrite = true;
      replaceProfileLibrary(library);
      suppressLocalWrite = false;
    };

    const saveLatest = async (): Promise<boolean> => {
      if (disposed || !hydrated) return false;
      setStatus({ state: "syncing", label: "Saving to account…" });

      for (let attempt = 0; attempt < 3 && !disposed; attempt++) {
        const library = getProfileLibrary();
        const { response, document } = await request("PUT", {
          library,
          revision,
        });
        if (disposed) return false;

        if (response.status === 409) {
          const serverLibrary = document.library ?? emptyServerLibrary();
          revision = document.revision;
          const merged = mergeProfileLibraries(library, serverLibrary);
          if (!librariesEqual(merged, library)) applyLibrary(merged);
          continue;
        }
        if (!response.ok) {
          throw new Error(`Profile save failed (${response.status})`);
        }

        revision = document.revision;
        if (guestMigrationPending) {
          clearGuestProfileLibrary();
          guestMigrationPending = false;
        }
        setStatus({ state: "saved", label: "Saved to account" });

        // Changes made while this request was in flight get their own save.
        if (!librariesEqual(getProfileLibrary(), library)) {
          scheduleSave();
        }
        return true;
      }
      throw new Error("Profile changed on another device. Retrying shortly.");
    };

    let operation: Promise<void> = Promise.resolve();

    const queueOperation = (task: () => Promise<void>): void => {
      operation = operation.then(task, task).catch((error: unknown) => {
        if (disposed || (error instanceof DOMException && error.name === "AbortError"))
          return;
        setStatus({
          state: "error",
          label: "Saved on this device — account sync will retry",
        });
      });
    };

    function scheduleSave(): void {
      if (disposed || !hydrated) return;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveTimer = null;
        queueOperation(async () => {
          await saveLatest();
        });
      }, 700);
    }

    const refreshFromServer = async (): Promise<void> => {
      if (disposed || !hydrated) return;
      const { response, document } = await request("GET");
      if (!response.ok) {
        throw new Error(`Profile refresh failed (${response.status})`);
      }
      if (disposed) return;
      revision = document.revision;
      const serverLibrary = document.library ?? emptyServerLibrary();
      const localLibrary = getProfileLibrary();
      const merged = mergeProfileLibraries(localLibrary, serverLibrary);
      if (!librariesEqual(merged, localLibrary)) applyLibrary(merged);
      if (!librariesEqual(merged, serverLibrary)) {
        await saveLatest();
      } else {
        setStatus({ state: "saved", label: "Saved to account" });
      }
    };

    const unsubscribe = subscribeProfileLibrary(() => {
      if (hydrated && !suppressLocalWrite) scheduleSave();
    });

    const bootstrap = async (): Promise<void> => {
      if (disposed || hydrated) return;
      const { response, document } = await request("GET");
      if (!response.ok) {
        throw new Error(`Profile load failed (${response.status})`);
      }
      if (disposed) return;

      revision = document.revision;
      const serverLibrary = document.library ?? emptyServerLibrary();
      const accountLibrary = getProfileLibrary();
      let merged = mergeProfileLibraries(accountLibrary, serverLibrary);
      if (shouldMigrateGuest) {
        merged = mergeProfileLibraries(guestAtSignIn, merged);
      }
      if (!librariesEqual(merged, accountLibrary)) applyLibrary(merged);
      hydrated = true;

      // Migrating guest data must receive a save acknowledgement from this
      // session before the guest key is cleared. Even when the server already
      // holds an equivalent document, a successful GET alone is not a
      // confirmed save for this browser.
      if (!librariesEqual(merged, serverLibrary) || shouldMigrateGuest) {
        await saveLatest();
      } else {
        setStatus({ state: "saved", label: "Saved to account" });
      }
    };

    const onFocus = () => {
      queueOperation(hydrated ? refreshFromServer : bootstrap);
    };
    window.addEventListener("focus", onFocus);

    queueOperation(bootstrap);
    pollTimer = setInterval(
      () => queueOperation(hydrated ? refreshFromServer : bootstrap),
      60_000,
    );

    return () => {
      disposed = true;
      hydrated = false;
      abortController.abort();
      unsubscribe();
      window.removeEventListener("focus", onFocus);
      if (saveTimer) clearTimeout(saveTimer);
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [getToken, isLoaded, userId]);

  const contextValue = useMemo(() => status, [status]);
  return (
    <DraftProfileSyncContext.Provider value={contextValue}>
      {children}
    </DraftProfileSyncContext.Provider>
  );
}

export function useDraftProfileSyncStatus(): DraftProfileSyncStatus {
  return useContext(DraftProfileSyncContext);
}