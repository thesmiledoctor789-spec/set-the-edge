// Tests for useBookStatus — mirrors the useProps fetch-path guard: the request
// must go to the ROOT-relative /api path, and a non-JSON (HTML) response must
// surface an error rather than being parsed as status.
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useBookStatus } from "./useBookStatus";
import type { PropsStatusResponse } from "@/lib/props/statusModels";

const SAMPLE: PropsStatusResponse = {
  lastUpdated: new Date().toISOString(),
  providerAvailable: true,
  registeredBooks: ["betmgm", "draftkings", "bet365", "fanduel"],
  books: [
    {
      key: "betmgm",
      title: "BetMGM",
      available: true,
      livePlayerCount: 210,
      lastUpdated: new Date().toISOString(),
    },
    { key: "fanduel", title: "FanDuel", available: false },
  ],
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function htmlResponse(): Response {
  return new Response("<!DOCTYPE html><html><body>SPA</body></html>", {
    status: 200,
    headers: { "content-type": "text/html" },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useBookStatus", () => {
  it("requests the ROOT-relative /api/player-props/status path", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(SAMPLE));

    // Disable the interval so the test is deterministic.
    const { result } = renderHook(() => useBookStatus(0));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/player-props/status");
    expect(result.current.data?.providerAvailable).toBe(true);
    expect(result.current.data?.books[0].livePlayerCount).toBe(210);
    expect(result.current.error).toBeNull();
  });

  it("surfaces an error when the response is HTML (SPA index.html), no data", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(htmlResponse());

    const { result } = renderHook(() => useBookStatus(0));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.data).toBeNull();
    expect(result.current.error).toMatch(/content-type/i);
  });

  it("surfaces an error on network failure (no data → workbook fallback upstream)", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));

    const { result } = renderHook(() => useBookStatus(0));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.data).toBeNull();
    expect(result.current.error).toBe("offline");
  });

  it("refetch() triggers another request", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(SAMPLE));

    const { result } = renderHook(() => useBookStatus(0));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    result.current.refetch();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("an older in-flight response cannot overwrite a newer one (no race)", async () => {
    // Deferred promises: first request resolves LAST, second resolves FIRST.
    let resolveFirst!: (r: Response) => void;
    let resolveSecond!: (r: Response) => void;
    const first = new Promise<Response>((r) => (resolveFirst = r));
    const second = new Promise<Response>((r) => (resolveSecond = r));

    const older: PropsStatusResponse = {
      ...SAMPLE,
      providerNote: "OLDER",
      books: [{ key: "betmgm", title: "BetMGM", available: false }],
    };
    const newer: PropsStatusResponse = {
      ...SAMPLE,
      providerNote: "NEWER",
      books: [
        {
          key: "betmgm",
          title: "BetMGM",
          available: true,
          livePlayerCount: 999,
        },
      ],
    };

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockReturnValueOnce(first as unknown as Promise<Response>)
      .mockReturnValueOnce(second as unknown as Promise<Response>);

    const { result } = renderHook(() => useBookStatus(0));
    // Trigger the second request while the first is still pending.
    result.current.refetch();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    // Newer (2nd) request resolves FIRST and commits.
    resolveSecond(jsonResponse(newer));
    await waitFor(() =>
      expect(result.current.data?.providerNote).toBe("NEWER"),
    );

    // Older (1st) request resolves LAST — it must NOT overwrite the newer data.
    resolveFirst(jsonResponse(older));
    // Give any (incorrect) state commit a chance to flush.
    await new Promise((r) => setTimeout(r, 10));
    expect(result.current.data?.providerNote).toBe("NEWER");
    expect(result.current.data?.books[0].available).toBe(true);
  });

  it("tears down the poll interval on unmount", () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(SAMPLE));
      const clearSpy = vi.spyOn(globalThis, "clearInterval");

      const { unmount } = renderHook(() => useBookStatus(1000));
      // Mount fetch fired (fetch count is 1); no interval tick yet.
      unmount();
      expect(clearSpy).toHaveBeenCalled();

      const fetchCallsAtUnmount = (globalThis.fetch as ReturnType<typeof vi.fn>)
        .mock.calls.length;
      // Advancing past several intervals must NOT schedule more fetches.
      vi.advanceTimersByTime(5000);
      expect(
        (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length,
      ).toBe(fetchCallsAtUnmount);
    } finally {
      vi.useRealTimers();
    }
  });
});
