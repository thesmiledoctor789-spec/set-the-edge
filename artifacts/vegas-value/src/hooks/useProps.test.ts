// Regression tests for useProps — protects the fetch-path fix: the props
// request must go to the ROOT-relative /api path (shared proxy routes /api to
// the api-server); a BASE_URL-prefixed path hits this SPA's own dev server and
// silently returns index.html. An HTML response must select the fixture, not
// be parsed as props data.
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useProps } from "./useProps";
import { FIXTURE_RESPONSE } from "@/lib/props/propsFixture";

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

describe("useProps", () => {
  it("requests the ROOT-relative /api path (not a BASE_URL-prefixed one)", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        jsonResponse({ ...FIXTURE_RESPONSE, sourceMode: "mixed" }),
      );

    const { result } = renderHook(() => useProps(2026));
    await waitFor(() => expect(result.current.loading).toBe(false));

    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toBe("/api/player-props?season=2026");
    expect(result.current.usingFixture).toBe(false);
    expect(result.current.data?.sourceMode).toBe("mixed");
  });

  it("falls back to the fixture when the response is HTML (SPA index.html)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(htmlResponse());

    const { result } = renderHook(() => useProps(2026));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.usingFixture).toBe(true);
    expect(result.current.data).toBe(FIXTURE_RESPONSE);
    expect(result.current.error).toMatch(/content-type/i);
  });

  it("falls back to the fixture on network failure", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));

    const { result } = renderHook(() => useProps(2026));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.usingFixture).toBe(true);
    expect(result.current.data).toBe(FIXTURE_RESPONSE);
  });
});
