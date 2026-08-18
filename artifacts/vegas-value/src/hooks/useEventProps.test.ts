import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useEventProps } from "./useEventProps";
import { EVENT_PROPS } from "@/lib/weekly/weeklyFixture";

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => vi.restoreAllMocks());

describe("useEventProps", () => {
  it("does not fetch when eventId is null (game collapsed)", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderHook(() => useEventProps(null));
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lazily fetches props for the event id (root-relative, encoded)", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(EVENT_PROPS));
    const { result } = renderHook(() => useEventProps("evt-cin-kc"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "/api/weekly-odds/events/evt-cin-kc/props",
    );
    expect(result.current.data?.players).toHaveLength(2);
  });

  it("surfaces an error on failure without crashing", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("boom"));
    const { result } = renderHook(() => useEventProps("evt-x"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("boom");
    expect(result.current.data).toBeNull();
  });
});
