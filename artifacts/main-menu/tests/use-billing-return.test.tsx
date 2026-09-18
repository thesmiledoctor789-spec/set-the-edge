import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { useBillingReturn } from "../src/hooks/useBillingReturn";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState({}, "", "/account");
});

function Harness({
  identity = "user-1",
  signedIn = true,
  premium = false,
  refetch = vi.fn(),
}: {
  identity?: string;
  signedIn?: boolean;
  premium?: boolean;
  refetch?: () => unknown;
}) {
  const billing = useBillingReturn({
    identityKey: identity,
    isSignedIn: signedIn,
    hasPremiumAccess: premium,
    refetch,
  });
  return (
    <div>
      <span data-testid="pending">{String(billing.pendingBilling)}</span>
      <span data-testid="timeout">{String(billing.pollTimeout)}</span>
    </div>
  );
}

describe("useBillingReturn", () => {
  it("keeps the return marker while polling and times out on a stable deadline", async () => {
    vi.useFakeTimers();
    const refetch = vi.fn().mockRejectedValue(new Error("temporary"));
    window.history.replaceState({}, "", "/account?billing=pending&interval=annual");
    render(<Harness refetch={refetch} />);

    expect(screen.getByTestId("pending").textContent).toBe("true");
    expect(window.location.search).toBe("?billing=pending&interval=annual");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(22_000);
    });

    expect(refetch).toHaveBeenCalled();
    expect(screen.getByTestId("pending").textContent).toBe("false");
    expect(screen.getByTestId("timeout").textContent).toBe("true");
    expect(window.location.search).toBe("?billing=pending&interval=annual");
  });

  it("Premium access overrides pending and clears only the billing parameter", () => {
    window.history.replaceState({}, "", "/account?billing=success&interval=monthly");
    render(<Harness premium />);

    expect(screen.getByTestId("pending").textContent).toBe("false");
    expect(window.location.search).toBe("?interval=monthly");
  });

  it("does not carry pending state to another identity", () => {
    window.history.replaceState({}, "", "/account?billing=pending");
    const view = render(<Harness identity="user-1" />);
    window.history.replaceState({}, "", "/account");
    view.rerender(<Harness identity="user-2" />);

    expect(screen.getByTestId("pending").textContent).toBe("false");
  });

  it("does not keep a guest pending", () => {
    window.history.replaceState({}, "", "/premium?billing=pending");
    render(<Harness signedIn={false} identity="" />);
    expect(screen.getByTestId("pending").textContent).toBe("false");
  });
});