import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useDiscrepancies } from "./useDiscrepancies";
import { DEFAULT_DISCREPANCY_FILTERS } from "@/lib/weekly/discrepancyModels";
import { DISCREPANCY_RESPONSE } from "@/lib/weekly/discrepancyFixture";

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

describe("useDiscrepancies", () => {
  it("does not fetch while disabled (panel collapsed)", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderHook(() => useDiscrepancies(false, DEFAULT_DISCREPANCY_FILTERS, 10, 0));
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches the ROOT-relative discrepancies endpoint with filter params", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(DISCREPANCY_RESPONSE));
    const { result } = renderHook(() =>
      useDiscrepancies(
        true,
        { category: "receiving", type: "line", book: "fanduel" },
        10,
        0,
      ),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url.startsWith("/api/weekly-odds/discrepancies?")).toBe(true);
    expect(url).toContain("category=receiving");
    expect(url).toContain("type=line");
    expect(url).toContain("book=fanduel");
    expect(url).toContain("limit=10");
    expect(result.current.data?.items.length).toBe(3);
    expect(result.current.error).toBeNull();
  });

  it("refetches when filters change", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(DISCREPANCY_RESPONSE));
    const { result, rerender } = renderHook(
      ({ filters }) => useDiscrepancies(true, filters, 10, 0),
      { initialProps: { filters: DEFAULT_DISCREPANCY_FILTERS } },
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    const first = fetchMock.mock.calls.length;
    rerender({ filters: { category: "game", type: "price", book: "all" } });
    await waitFor(() =>
      expect(fetchMock.mock.calls.length).toBeGreaterThan(first),
    );
    expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain("category=game");
  });

  it("surfaces an error on HTML response (missing endpoint / SPA fallback)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(htmlResponse());
    const { result } = renderHook(() =>
      useDiscrepancies(true, DEFAULT_DISCREPANCY_FILTERS, 10, 0),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toBeNull();
    expect(result.current.error).toMatch(/content-type/i);
  });

  it("surfaces an error when the endpoint 404s", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("not found", { status: 404 }),
    );
    const { result } = renderHook(() =>
      useDiscrepancies(true, DEFAULT_DISCREPANCY_FILTERS, 10, 0),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toMatch(/404/);
  });
});
