import { beforeEach, describe, expect, it } from "vitest";
import { defaultLeague } from "@/lib/league";
import {
  buildPlayerPool,
  resolveMarketData,
} from "./marketDataProvider";
import {
  deleteDataset,
  getAdpDataset,
  saveDataset,
} from "./marketRegistry";

const SLEEPER_SPOT_CHECKS = {
  p001: 1.1,
  p002: 2.9,
  p003: 3.1,
  p010: 11.5,
  p028: 21.3,
  p042: 32.5,
  p050: 47.6,
  p069: 75.8,
  p077: 59.6,
  p100: 111.9,
  p166: 209,
} as const;

beforeEach(() => {
  localStorage.clear();
});

describe("authoritative ADP consistency", () => {
  it("matches the generated Sleeper PPR snapshot across the board", () => {
    const dataset = getAdpDataset("sleeper", "Full PPR");
    expect(dataset?.lastUpdated).toBe("2026-08-29");
    const values = new Map(
      dataset?.entries.map((entry) => [entry.playerId, entry.adp]),
    );
    for (const [playerId, expectedAdp] of Object.entries(SLEEPER_SPOT_CHECKS)) {
      expect(values.get(playerId), playerId).toBe(expectedAdp);
    }
  });

  it("feeds those exact values through the same pool builder used by drafting", () => {
    const resolved = resolveMarketData({
      format: "Full PPR",
      selection: {
        adpProviderId: "sleeper",
        projectionProviderId: null,
        format: "Full PPR",
      },
    });
    const pool = buildPlayerPool(resolved, {
      ...defaultLeague,
      scoring: "Full PPR",
    });
    const values = new Map(pool.map((player) => [player.playerId, player.adp]));
    for (const [playerId, expectedAdp] of Object.entries(SLEEPER_SPOT_CHECKS)) {
      expect(values.get(playerId), playerId).toBe(expectedAdp);
    }
  });

  it("never relabels the Full-PPR Sleeper fallback as another format", () => {
    expect(getAdpDataset("sleeper", "Half PPR")).toBeNull();
    expect(getAdpDataset("espn", "Half PPR")).toBeNull();
    const resolved = resolveMarketData({
      linkedPlatform: "sleeper",
      selection: {
        adpProviderId: "sleeper",
        projectionProviderId: null,
        format: "Half PPR",
      },
      format: "Half PPR",
    });
    expect(resolved.adpSource.providerId).toBe("draftiqu");
    expect(resolved.adpSource.format).toBe("Half PPR");
  });

  it("keeps stored live data authoritative and never mixes linked providers", () => {
    saveDataset({
      kind: "adp",
      providerId: "sleeper",
      format: "Full PPR",
      lastUpdated: "live-test",
      entries: [{ playerId: "p069", name: "Marvin Harrison Jr.", adp: 70.2 }],
    });
    const sleeper = resolveMarketData({
      linkedPlatform: "sleeper",
      selection: {
        adpProviderId: "espn",
        projectionProviderId: null,
        format: "Full PPR",
      },
      format: "Full PPR",
    });
    const espn = resolveMarketData({
      linkedPlatform: "espn",
      selection: {
        adpProviderId: "sleeper",
        projectionProviderId: null,
        format: "Full PPR",
      },
      format: "Full PPR",
    });

    expect(sleeper.adpSource.providerId).toBe("sleeper");
    expect(sleeper.adp.entries).toEqual([
      { playerId: "p069", name: "Marvin Harrison Jr.", adp: 70.2 },
    ]);
    expect(espn.adpSource.providerId).toBe("espn");
    expect(
      espn.adp.entries.find((entry) => entry.playerId === "p069")?.adp,
    ).not.toBe(70.2);

    deleteDataset("adp", "sleeper", "Full PPR");
  });
});