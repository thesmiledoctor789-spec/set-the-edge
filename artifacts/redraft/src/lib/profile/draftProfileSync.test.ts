import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PROFILE_SLOT,
  getDraftProfile,
  getProfileLibrary,
  mergeProfileLibraries,
  replaceProfileLibrary,
  setPlayerPreference,
  setProfileLibraryAccount,
  type ProfileLibrary,
} from "./draftProfileStore";
import type { UserDraftProfile } from "./draftProfileModels";

function profile(
  updatedAt: string,
  players: UserDraftProfile["players"] = {},
): UserDraftProfile {
  return {
    version: 2,
    updatedAt,
    preferenceStrength: "balanced",
    players,
    rankings: [],
  };
}

function library(
  patch: Partial<Omit<ProfileLibrary, "version">> = {},
): ProfileLibrary {
  return {
    version: 2,
    byLeague: {},
    saved: {},
    deletedByLeague: {},
    deletedSaved: {},
    ...patch,
  };
}

beforeEach(() => {
  localStorage.clear();
  setProfileLibraryAccount(null);
  replaceProfileLibrary(library());
});

describe("profile-library account scopes", () => {
  it("keeps guest and each signed-in account cache isolated", () => {
    setPlayerPreference("guest-player", { favorite: true });

    setProfileLibraryAccount("user_a");
    expect(getDraftProfile().players).toEqual({});
    setPlayerPreference("account-player", { tier: 2 });

    setProfileLibraryAccount("user_b");
    expect(getDraftProfile().players).toEqual({});

    setProfileLibraryAccount(null);
    expect(getDraftProfile().players["guest-player"]).toEqual({
      favorite: true,
    });
    expect(getDraftProfile().players["account-player"]).toBeUndefined();

    setProfileLibraryAccount("user_a");
    expect(getDraftProfile().players["account-player"]).toEqual({ tier: 2 });
    expect(getDraftProfile().players["guest-player"]).toBeUndefined();
  });
});

describe("profile-library cross-device merge", () => {
  it("merges independent league profiles and templates by entry timestamp", () => {
    const local = library({
      byLeague: {
        local_league: profile("2026-08-19T10:00:00.000Z", {
          p1: { favorite: true },
        }),
      },
      saved: {
        local_template: {
          id: "local_template",
          name: "Local",
          savedAt: "2026-08-19T10:01:00.000Z",
          profile: profile("2026-08-19T10:00:00.000Z"),
        },
      },
    });
    const server = library({
      byLeague: {
        remote_league: profile("2026-08-19T11:00:00.000Z", {
          p2: { fade: true },
        }),
      },
      saved: {
        remote_template: {
          id: "remote_template",
          name: "Remote",
          savedAt: "2026-08-19T11:01:00.000Z",
          profile: profile("2026-08-19T11:00:00.000Z"),
        },
      },
    });

    const merged = mergeProfileLibraries(local, server);
    expect(Object.keys(merged.byLeague).sort()).toEqual([
      "local_league",
      "remote_league",
    ]);
    expect(Object.keys(merged.saved).sort()).toEqual([
      "local_template",
      "remote_template",
    ]);
  });

  it("uses tombstones so deletions are not resurrected on another device", () => {
    const server = library({
      byLeague: {
        league_1: profile("2026-08-19T10:00:00.000Z"),
      },
      saved: {
        template_1: {
          id: "template_1",
          name: "Old",
          savedAt: "2026-08-19T10:00:00.000Z",
          profile: profile("2026-08-19T10:00:00.000Z"),
        },
      },
    });
    const local = library({
      deletedByLeague: {
        league_1: "2026-08-19T11:00:00.000Z",
      },
      deletedSaved: {
        template_1: "2026-08-19T11:00:00.000Z",
      },
    });

    const merged = mergeProfileLibraries(local, server);
    expect(merged.byLeague.league_1).toBeUndefined();
    expect(merged.saved.template_1).toBeUndefined();
    expect(merged.deletedByLeague.league_1).toBe(
      "2026-08-19T11:00:00.000Z",
    );
    expect(merged.deletedSaved.template_1).toBe(
      "2026-08-19T11:00:00.000Z",
    );
  });

  it("lets the server win exact timestamp ties for deterministic convergence", () => {
    const timestamp = "2026-08-19T12:00:00.000Z";
    const local = library({
      byLeague: {
        [DEFAULT_PROFILE_SLOT]: profile(timestamp, {
          p1: { favorite: true },
        }),
      },
    });
    const server = library({
      byLeague: {
        [DEFAULT_PROFILE_SLOT]: profile(timestamp, {
          p1: { fade: true },
        }),
      },
    });

    const merged = mergeProfileLibraries(local, server);
    expect(merged.byLeague[DEFAULT_PROFILE_SLOT].players.p1).toEqual({
      fade: true,
    });

    replaceProfileLibrary(merged);
    expect(getProfileLibrary()).toEqual(merged);
  });
});