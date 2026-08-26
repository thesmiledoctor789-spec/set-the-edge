import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useWeeklyBoard } from "./useWeeklyBoard";
import { LIVE_BOARD } from "@/lib/weekly/weeklyFixture";

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}
function htmlResponse(): Response {
  return new Response("<!DOCTYPE html><html></html>", {
    status: 200,
    headers: { "content-type": "text/html" },
  });
}

afterEach(() => vi.restoreAllMocks());

describe("useWeeklyBoard", () => {
  it("does not fetch while disabled (season tab active)", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderHook(() => useWeeklyBoard(false, 0));
    // Give effects a tick.
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches the ROOT-relative /api/weekly-odds/board when enabled", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(LIVE_BOARD));
    const { result } = renderHook(() => useWeeklyBoard(true, 0));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/weekly-odds/board");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: "no-store" });
    expect(result.current.data?.status).toBe("live");
    expect(result.current.error).toBeNull();
  });

  it("surfaces an error on HTML response (SPA index.html), keeps data null", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(htmlResponse());
    const { result } = renderHook(() => useWeeklyBoard(true, 0));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toBeNull();
    expect(result.current.error).toMatch(/content-type/i);
  });

  it("surfaces an error on network failure", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => useWeeklyBoard(true, 0));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("offline");
  });

  it("tears down the poll interval on unmount", () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(LIVE_BOARD));
      const clearSpy = vi.spyOn(globalThis, "clearInterval");
      const { unmount } = renderHook(() => useWeeklyBoard(true, 1000));
      unmount();
      expect(clearSpy).toHaveBeenCalled();
      const at = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length;
      vi.advanceTimersByTime(5000);
      expect(
        (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length,
      ).toBe(at);
    } finally {
      vi.useRealTimers();
    }
  });
});
