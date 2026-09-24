import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPlayerHeadshotResolver,
  PlayerHeadshotProvider,
  type PlayerHeadshotRecord,
} from "@/components/rankings/player-headshots";
import {
  clearFailedHeadshotsForTests,
  PlayerHeadshot,
} from "@/components/rankings/PlayerHeadshot";
import { PLAYER_HEADSHOT_LOAD_TIMEOUT_MS } from "@/components/rankings/player-headshot-config";

function Subject({
  headshots,
  id = "player-1",
  name = "Josh Allen",
  eager = true,
}: {
  headshots: PlayerHeadshotRecord[];
  id?: string;
  name?: string | null;
  eager?: boolean;
}) {
  return (
    <PlayerHeadshotProvider headshots={headshots}>
      <PlayerHeadshot canonicalPlayerId={id} playerName={name} eager={eager} />
    </PlayerHeadshotProvider>
  );
}

beforeEach(clearFailedHeadshotsForTests);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("player headshots", () => {
  it("shows permanent initials beneath a valid allowlisted image", () => {
    render(<Subject headshots={[{
      canonicalPlayerId: "player-1",
      url: "https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/123.png",
    }]} />);
    const image = screen.getByTestId("headshot-image-player-1");
    expect(image.getAttribute("src")).toBe("https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/123.png");
    expect(image.getAttribute("draggable")).toBe("false");
    expect(screen.getByText("JA")).toBeTruthy();
    fireEvent.load(image);
    expect(image.className).toContain("opacity-100");
    expect(screen.getByText("JA")).toBeTruthy();
  });

  it.each([
    ["missing mapping", []],
    ["non-HTTPS URL", [{ canonicalPlayerId: "player-1", url: "http://a.espncdn.com/player.png" }]],
    ["unapproved host", [{ canonicalPlayerId: "player-1", url: "https://example.com/player.png" }]],
    ["URL credentials", [{ canonicalPlayerId: "player-1", url: "https://user:pass@a.espncdn.com/player.png" }]],
    ["nonstandard port", [{ canonicalPlayerId: "player-1", url: "https://a.espncdn.com:444/player.png" }]],
    ["legacy non-combiner path", [{ canonicalPlayerId: "player-1", url: "https://a.espncdn.com/i/headshots/nfl/players/full/123.png" }]],
    ["encoded image path", [{ canonicalPlayerId: "player-1", url: "https://a.espncdn.com/combiner/i?img=%2Fi%2Fheadshots%2Fnfl%2Fplayers%2Ffull%2F123.png" }]],
    ["extra query data", [{ canonicalPlayerId: "player-1", url: "https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/123.png&x=1" }]],
    ["malformed URL", [{ canonicalPlayerId: "player-1", url: "not a url" }]],
  ])("uses initials for %s", (_label, headshots) => {
    render(<Subject headshots={headshots as PlayerHeadshotRecord[]} />);
    expect(screen.getByText("JA")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("handles a missing player name", () => {
    render(<Subject headshots={[]} name={null} />);
    expect(screen.getByText("UP")).toBeTruthy();
    expect(screen.getByTestId("headshot-player-1").getAttribute("title")).toBe("Unknown player");
  });

  it("falls back on image error and does not retry that failed URL after remount", () => {
    const records = [{
      canonicalPlayerId: "player-1",
      url: "https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/404.png",
    }];
    const first = render(<Subject headshots={records} />);
    fireEvent.error(screen.getByTestId("headshot-image-player-1"));
    expect(screen.queryByTestId("headshot-image-player-1")).toBeNull();
    expect(screen.getByText("JA")).toBeTruthy();
    first.unmount();
    render(<Subject headshots={records} />);
    expect(screen.queryByTestId("headshot-image-player-1")).toBeNull();
    expect(screen.getByText("JA")).toBeTruthy();
  });

  it("falls back after the bounded image load timeout", () => {
    vi.useFakeTimers();
    render(<Subject headshots={[{
      canonicalPlayerId: "player-1",
      url: "https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/999.png",
    }]} />);
    expect(screen.getByTestId("headshot-image-player-1")).toBeTruthy();
    act(() => vi.advanceTimersByTime(PLAYER_HEADSHOT_LOAD_TIMEOUT_MS));
    expect(screen.queryByTestId("headshot-image-player-1")).toBeNull();
    expect(screen.getByText("JA")).toBeTruthy();
  });

  it("waits for viewport proximity when metadata arrives after mount", () => {
    let notifyIntersection: ((entries: Array<{ isIntersecting: boolean }>) => void) | undefined;
    const observe = vi.fn();
    const disconnect = vi.fn();
    class MockIntersectionObserver {
      root = null;
      rootMargin = "";
      thresholds: number[] = [];
      constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
        notifyIntersection = callback;
      }
      observe = observe;
      disconnect = disconnect;
      unobserve = vi.fn();
      takeRecords = () => [];
    }
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    const view = render(<Subject headshots={[]} eager={false} />);
    expect(observe).not.toHaveBeenCalled();
    view.rerender(<Subject eager={false} headshots={[{
      canonicalPlayerId: "player-1",
      url: "https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/4429795.png",
    }]} />);
    expect(observe).toHaveBeenCalledOnce();
    expect(screen.queryByTestId("headshot-image-player-1")).toBeNull();
    act(() => notifyIntersection?.([{ isIntersecting: true }]));
    const image = screen.getByTestId("headshot-image-player-1");
    expect(image.getAttribute("loading")).toBe("eager");
    expect(image.getAttribute("src")).toBe(
      "https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/4429795.png",
    );
  });

  it("caches a successful image load across remounts", () => {
    const records = [{
      canonicalPlayerId: "player-1",
      url: "https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/4429795.png",
    }];
    const first = render(<Subject headshots={records} />);
    fireEvent.load(screen.getByTestId("headshot-image-player-1"));
    first.unmount();
    render(<Subject headshots={records} />);
    expect(screen.getByTestId("headshot-image-player-1").className).toContain("opacity-100");
  });

  it("builds one synchronous batch resolver and reuses it for 260 canonical IDs", () => {
    const records = Array.from({ length: 260 }, (_, index) => ({
      canonicalPlayerId: `player-${index}`,
      url: `https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/${index + 1}.png`,
    }));
    const resolve = createPlayerHeadshotResolver(records);
    for (let index = 0; index < 260; index += 1) {
      expect(resolve(`player-${index}`)).toContain(`/${index + 1}.png`);
    }
    expect(resolve("missing")).toBeNull();
    expect(resolve("player-42")).toBe(resolve("player-42"));
  });
});