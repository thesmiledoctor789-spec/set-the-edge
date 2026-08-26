import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useWeeklyAdminRefresh } from "./useWeeklyAdminRefresh";

const getToken = vi.fn(async () => "admin-token");
vi.mock("@clerk/react", () => ({
  useAuth: () => ({ getToken }),
}));
vi.mock("./useAdminAccess", () => ({
  useAdminAccess: () => true,
}));

afterEach(() => {
  vi.restoreAllMocks();
  getToken.mockClear();
});

describe("useWeeklyAdminRefresh", () => {
  it("posts server-side, then immediately refetches the cached board", async () => {
    const refetch = vi.fn();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          result: { status: "success" },
          board: { status: "live", statusNote: null },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const { result } = renderHook(() => useWeeklyAdminRefresh(refetch));

    await act(async () => result.current.refresh());

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/weekly-odds/refresh",
      expect.objectContaining({
        method: "POST",
        cache: "no-store",
        headers: { Authorization: "Bearer admin-token" },
      }),
    );
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBeNull();
  });

  it("still refetches and explains a budget-protected skipped run", async () => {
    const refetch = vi.fn();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: false,
          result: { status: "budget_exhausted" },
          board: { statusNote: "Monthly provider allowance reached." },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const { result } = renderHook(() => useWeeklyAdminRefresh(refetch));

    await act(async () => result.current.refresh());

    expect(refetch).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(result.current.error).toMatch(/Monthly provider allowance/i),
    );
  });
});
