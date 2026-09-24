import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { RankingPublication } from "../RankingPublication";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mockMutateAsync = vi.fn();
const mockInvalidateQueries = vi.fn();
const mockRefetch = vi.fn();
let mutationState: {
  isPending: boolean;
  isError: boolean;
  error: unknown;
};
let statusState: {
  data?: {
    status: "PUBLISHED_TODAY" | "UNPUBLISHED_CHANGES" | "NO_PUBLICATION" | "PUBLISHED_OTHER_DAY";
    canPublish: boolean;
    currentRevision: number;
    publishedAt: string | null;
  };
  isLoading: boolean;
  isError: boolean;
  error: unknown;
};

vi.mock("@tanstack/react-query", async () => {
  const actual = await vi.importActual("@tanstack/react-query");
  return {
    ...actual,
    useQueryClient: () => ({
      invalidateQueries: mockInvalidateQueries
    })
  };
});

vi.mock("@workspace/api-client-react", async () => {
  const actual = await vi.importActual("@workspace/api-client-react");
  return {
    ...actual,
    usePublishRankingSet: () => ({
      mutateAsync: mockMutateAsync,
      ...mutationState,
    }),
    useGetRankingPublicationStatus: vi.fn(() => ({
      ...statusState,
      refetch: mockRefetch,
    })),
    getGetRankingPublicationStatusQueryKey: (id: string) => [`/api/rankings/sets/${id}/publication-status`],
  };
});

describe("RankingPublication", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mutationState = { isPending: false, isError: false, error: null };
    statusState = {
      data: {
        status: "PUBLISHED_TODAY",
        canPublish: true,
        currentRevision: 2,
        publishedAt: "2023-09-01T12:00:00Z",
      },
      isLoading: false,
      isError: false,
      error: null,
    };
    mockMutateAsync.mockResolvedValue({
      status: "created",
      snapshotId: "snapshot-1",
      publicationDate: "2023-09-01",
      publishedAt: "2023-09-01T12:00:00Z",
      sourceRevision: 2,
    });
    mockRefetch.mockResolvedValue(undefined);
  });

  const TestWrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>
      {children}
    </QueryClientProvider>
  );

  it("renders status based on hook data", () => {
    render(
      <TestWrapper>
        <RankingPublication setId="set1" orderDirty={false} orderPending={false} orderConflict={false} expectedRevision={2} />
      </TestWrapper>
    );
    expect(screen.getByText(/private history snapshot matches your saved rankings/)).toBeTruthy();
  });

  it("disables publish while autosave is pending", () => {
    render(
      <TestWrapper>
        <RankingPublication setId="set1" orderDirty={false} orderPending={true} orderConflict={false} expectedRevision={2} />
      </TestWrapper>
    );
    const btn = screen.getByRole("button", { name: /Publish Changes/i });
    expect(btn).toHaveProperty("disabled", true);
  });

  it("shows Publishing while the mutation is pending", () => {
    mutationState.isPending = true;
    render(
      <TestWrapper>
        <RankingPublication setId="set1" orderDirty={false} orderPending={false} orderConflict={false} expectedRevision={2} />
      </TestWrapper>
    );
    expect(screen.getByRole("button", { name: "Publishing…" })).toHaveProperty("disabled", true);
  });

  it("disables publish when status has a stale persisted revision", () => {
    render(
      <TestWrapper>
        <RankingPublication setId="set1" orderDirty={false} orderPending={false} orderConflict={false} expectedRevision={5} />
      </TestWrapper>
    );
    expect(screen.getByRole("button", { name: /Publish Changes/i })).toHaveProperty("disabled", true);
  });

  it("publishes the expected revision and invalidates actual player history keys", async () => {
    statusState.data!.currentRevision = 5;
    render(
      <TestWrapper>
        <RankingPublication setId="set1" orderDirty={false} orderPending={false} orderConflict={false} expectedRevision={5} />
      </TestWrapper>
    );
    const btn = screen.getByRole("button", { name: /Publish Changes/i });
    fireEvent.click(btn);
    
    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        id: "set1",
        data: { expectedRevision: 5 }
      });
    });

    const { predicate } = mockInvalidateQueries.mock.calls[0][0];
    expect(predicate({ queryKey: ["/api/rankings/sets/set1/players/player-a/history"] })).toBe(true);
    expect(predicate({ queryKey: ["/api/rankings/sets/set1/players/player-b/history"] })).toBe(true);
    expect(predicate({ queryKey: ["/api/rankings/sets/set2/players/player-a/history"] })).toBe(false);
    expect(predicate({ queryKey: ["/api/rankings/sets/set1/publication-status"] })).toBe(false);
    expect(screen.getByText(/snapshot was created/i)).toBeTruthy();
  });

  it("preserves status and offers actionable retry after a stale mutation", async () => {
    mutationState = { isPending: false, isError: true, error: { status: 409 } };
    render(
      <TestWrapper>
        <RankingPublication setId="set1" orderDirty={false} orderPending={false} orderConflict={false} expectedRevision={2} />
      </TestWrapper>
    );

    expect(screen.getByText(/private history snapshot matches/i)).toBeTruthy();
    expect(screen.getByText(/saved rankings changed before publishing/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Publish Changes/i }));
    await waitFor(() => expect(mockMutateAsync).toHaveBeenCalledTimes(1));
  });

  it("does not describe loading or failed status as never published and retries status", () => {
    statusState = {
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error("Status request failed"),
    };
    render(
      <TestWrapper>
        <RankingPublication setId="set1" orderDirty={false} orderPending={false} orderConflict={false} expectedRevision={2} />
      </TestWrapper>
    );

    expect(screen.queryByText(/never published/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });

  it("refetches at UTC midnight and cleans up its timer", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2025-01-01T23:59:59.000Z"));
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");
    const { unmount } = render(
      <TestWrapper>
        <RankingPublication setId="set1" orderDirty={false} orderPending={false} orderConflict={false} expectedRevision={2} />
      </TestWrapper>
    );

    expect(mockRefetch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(mockRefetch).toHaveBeenCalledTimes(1);
    unmount();
    expect(clearTimeoutSpy).toHaveBeenCalled();
  });
});
