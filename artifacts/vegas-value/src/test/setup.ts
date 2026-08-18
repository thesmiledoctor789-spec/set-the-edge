// Global test setup: jsdom stubs for browser APIs the components use but jsdom
// doesn't implement (matchMedia for the mobile-breakpoint hook, scrollIntoView
// for discrepancy→board navigation). Registered via vitest.config setupFiles.
import { vi } from "vitest";

if (typeof window !== "undefined") {
  if (!window.matchMedia) {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
  if (!Element.prototype.scrollIntoView) {
    // eslint-disable-next-line @typescript-eslint/no-empty-function
    Element.prototype.scrollIntoView = () => {};
  }
}

// Keep a reference so tree-shakers don't drop the vi import in some setups.
void vi;
