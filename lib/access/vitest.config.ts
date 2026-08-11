import { defineConfig } from "vitest/config";

// Standalone unit-test config for the shared access lib. The analytics logic
// under test is framework-agnostic; jsdom supplies localStorage/sessionStorage
// and URL/document.
export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    testTimeout: 15000,
  },
});
