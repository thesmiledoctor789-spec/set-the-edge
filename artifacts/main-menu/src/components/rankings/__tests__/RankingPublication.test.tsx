import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { RankingPublication } from "../RankingPublication";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mockMutateAsync = vi.fn();
const mockInvalidateQueries = vi.fn();
const mockSetQueryData = vi.fn();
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

vi.mock("@clerk/react", () => ({ useAuth: () => ({ userId: "u1", isLoaded: true }) }));

vi.mock("@tanstack/react-query", async () => {
  const actual = await vi.importActual("@tanstack/react-query");
  return {
    ...actual,
    useQueryClient: () => ({
      invalidateQueries: mockInvalidateQueries,
      setQueryData: mockSetQueryData,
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

  const renderPub = (props: Partial<React.ComponentProps<typeof RankingPublication>> = {}) => render(
    <TestWrapper>
      <RankingPublication setId="set1" orderDirty={false} orderPending={false} orderConflict={false} expectedRevision={2} {...props} />
    </TestWrapper>
  );
  const openAndConfirm = () => {
    fireEvent.click(screen.getByRole("button", { name: /Publish Changes/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Publish$/ }));
  };

  it("renders status based on hook data", () => {
    render(
      <TestWrapper>
        <RankingPublication setId="set1" orderDirty={false} orderPending={false} orderConflict={false} expectedRevision={2} />
      </TestWrapper>
    );
    expect(screen.getByText(/No changes since publish/)).toBeTruthy();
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
    statusState.data!.status = "UNPUBLISHED_CHANGES";
    cleanup();
    renderPub({ expectedRevision: 5 });
    openAndConfirm();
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
    expect(await screen.findByText(/Snapshot published to Ranking History/i)).toBeTruthy();
  });

  it("preserves status and offers actionable retry after a stale mutation", async () => {
    mutationState = { isPending: false, isError: true, error: { status: 409 } };
    render(
      <TestWrapper>
        <RankingPublication setId="set1" orderDirty={false} orderPending={false} orderConflict={false} expectedRevision={2} />
      </TestWrapper>
    );

    expect(screen.getByText(/Published /)).toBeTruthy();
    expect(screen.getByText(/saved rankings changed before publishing/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Retry publish/i }));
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

  describe("phase 11 publish states", () => {
    it("never published: explains first snapshot and enables publish", () => {
      statusState.data = { status: "NO_PUBLICATION", canPublish: true, currentRevision: 2, publishedAt: null };
      renderPub();
      expect(screen.getByText("Never published")).toBeTruthy();
      expect(screen.getByText(/creates your first Ranking History snapshot/)).toBeTruthy();
      expect(screen.getByRole("button", { name: /Publish Changes/i })).toHaveProperty("disabled", false);
    });

    it("published with no changes: disabled with explicit no-changes copy", () => {
      statusState.data!.canPublish = false;
      renderPub();
      expect(screen.getByText(/No changes since publish/)).toBeTruthy();
      expect(screen.getByRole("button", { name: /Up to date/i })).toHaveProperty("disabled", true);
    });

    it("unpublished changes: indicator and active publish, same-day additional snapshot copy", () => {
      statusState.data!.status = "UNPUBLISHED_CHANGES";
      renderPub();
      expect(screen.getByText("Unpublished to history")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Publish Changes/i }));
      expect(screen.getByRole("dialog", { name: /Confirm publish/i })).toBeTruthy();
      expect(screen.getByText(/adds another Ranking History snapshot for today/)).toBeTruthy();
    });

    it("published other day stays publishable (fresh daily snapshot)", () => {
      statusState.data = { status: "PUBLISHED_OTHER_DAY", canPublish: true, currentRevision: 2, publishedAt: "2023-08-30T12:00:00Z" };
      renderPub();
      expect(screen.getByText(/Last published/)).toBeTruthy();
      expect(screen.getByRole("button", { name: /Publish Changes/i })).toHaveProperty("disabled", false);
    });

    it("cancel closes confirmation without publishing", () => {
      statusState.data!.status = "UNPUBLISHED_CHANGES";
      renderPub();
      fireEvent.click(screen.getByRole("button", { name: /Publish Changes/i }));
      fireEvent.click(screen.getByRole("button", { name: /Cancel/i }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(mockMutateAsync).not.toHaveBeenCalled();
    });

    it("success patches status from the server response immediately", async () => {
      statusState.data!.status = "UNPUBLISHED_CHANGES";
      mockMutateAsync.mockResolvedValue({ status: "created", snapshotId: "s", publicationDate: "2023-09-01", publishedAt: "2023-09-01T15:00:00Z", sourceRevision: 2 });
      mockRefetch.mockRejectedValue(new Error("network"));
      renderPub();
      openAndConfirm();
      expect(await screen.findByText(/Snapshot published to Ranking History/)).toBeTruthy();
      const [key, updater] = mockSetQueryData.mock.calls[0];
      expect(key).toEqual(["/api/rankings/sets/set1/publication-status"]);
      const patched = updater({ ...statusState.data, status: "UNPUBLISHED_CHANGES" });
      expect(patched).toMatchObject({ status: "PUBLISHED_TODAY", canPublish: false, sourceRevision: 2, publishedAt: "2023-09-01T15:00:00Z" });
    });

    it("unchanged response is a successful no-op with no-content-changes copy", async () => {
      statusState.data!.status = "UNPUBLISHED_CHANGES";
      mockMutateAsync.mockResolvedValue({ status: "unchanged", snapshotId: "s", publicationDate: "2023-09-01", publishedAt: "2023-09-01T12:00:00Z", sourceRevision: 2 });
      renderPub();
      openAndConfirm();
      expect(await screen.findByText(/No content changes/)).toBeTruthy();
      expect(screen.queryByText(/Publication failed/)).toBeNull();
    });

    it("failure keeps indicator, offers retry, and does not request order reload for non-stale errors", async () => {
      statusState.data!.status = "UNPUBLISHED_CHANGES";
      const onStale = vi.fn();
      mockMutateAsync.mockRejectedValueOnce({ status: 500 });
      const view = renderPub({ onStaleRevision: onStale });
      openAndConfirm();
      await waitFor(() => expect(mockMutateAsync).toHaveBeenCalledTimes(1));
      expect(onStale).not.toHaveBeenCalled();
      mutationState = { isPending: false, isError: true, error: { status: 500 } };
      view.rerender(<TestWrapper><RankingPublication setId="set1" orderDirty={false} orderPending={false} orderConflict={false} expectedRevision={2} onStaleRevision={onStale} /></TestWrapper>);
      expect(screen.getByText("Unpublished to history")).toBeTruthy();
      expect(screen.getByText(/saved rankings are unchanged/)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Retry publish/i }));
      await waitFor(() => expect(mockMutateAsync).toHaveBeenCalledTimes(2));
    });

    it("409 conflict asks the order owner for the latest persisted revision", async () => {
      statusState.data!.status = "UNPUBLISHED_CHANGES";
      const onStale = vi.fn();
      mockMutateAsync.mockRejectedValueOnce({ status: 409 });
      renderPub({ onStaleRevision: onStale });
      openAndConfirm();
      await waitFor(() => expect(onStale).toHaveBeenCalledTimes(1));
      expect(mockRefetch).toHaveBeenCalled();
      expect(mockInvalidateQueries).not.toHaveBeenCalled();
    });

    it("autosave boundary: dirty or saving blocks publish; a new persisted revision refetches status only", () => {
      statusState.data!.status = "UNPUBLISHED_CHANGES";
      const view = renderPub({ orderDirty: true });
      expect(screen.getByRole("button", { name: /Publish Changes/i })).toHaveProperty("disabled", true);
      expect(screen.getByText(/Waiting for autosave/)).toBeTruthy();
      expect(mockMutateAsync).not.toHaveBeenCalled();
      view.rerender(<TestWrapper><RankingPublication setId="set1" orderDirty={false} orderPending={false} orderConflict={false} expectedRevision={3} /></TestWrapper>);
      expect(mockRefetch).toHaveBeenCalledTimes(1);
      expect(mockMutateAsync).not.toHaveBeenCalled();
      expect(mockInvalidateQueries).not.toHaveBeenCalled();
    });

    it("status after reload is read from the persisted endpoint", () => {
      statusState.data!.status = "UNPUBLISHED_CHANGES";
      renderPub();
      cleanup();
      statusState.data = { status: "PUBLISHED_TODAY", canPublish: false, currentRevision: 2, publishedAt: "2023-09-01T12:00:00Z" };
      renderPub();
      expect(screen.queryByText("Unpublished to history")).toBeNull();
      expect(screen.getByText(/No changes since publish/)).toBeTruthy();
    });
});
});
