import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const useGetPlayerHeadshots = vi.hoisted(() => vi.fn());
vi.mock("@workspace/api-client-react", () => ({
  useGetPlayerHeadshots,
  getGetPlayerHeadshotsQueryKey: () => ["/api/player-headshots"],
}));

import { PlayerHeadshotsQueryProvider } from "@/components/rankings/PlayerHeadshotsQueryProvider";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("keeps rankings nonblocking when the isolated metadata query fails", () => {
  useGetPlayerHeadshots.mockReturnValue({ data: undefined, error: new Error("unavailable") });
  render(
    <PlayerHeadshotsQueryProvider>
      <p>Ranking rows</p>
    </PlayerHeadshotsQueryProvider>,
  );
  expect(screen.getByText("Ranking rows")).toBeTruthy();
  expect(useGetPlayerHeadshots).toHaveBeenCalledOnce();
  const options = useGetPlayerHeadshots.mock.calls[0][0];
  expect(options.query).toMatchObject({
    queryKey: ["/api/player-headshots"],
    staleTime: 300_000,
    gcTime: 900_000,
    retry: false,
    retryOnMount: false,
    refetchOnWindowFocus: false,
  });
  expect(options.request.signal).toBeInstanceOf(AbortSignal);
});