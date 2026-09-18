import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

test("Clerk proxy retains callback query and authentication headers, independently of telemetry", async () => {
  // Inspect the real proxy configuration without contacting Clerk or reading keys.
  const built = await build({
    entryPoints: [new URL("../src/middlewares/clerkProxyMiddleware.ts", import.meta.url).pathname],
    bundle: true, format: "esm", platform: "node", write: false,
    define: {
      "process.env.NODE_ENV": '"production"',
      "process.env.CLERK_SECRET_KEY": '"synthetic_proxy_key"',
    },
    plugins: [{
      name: "capture-proxy-options",
      setup(builder) {
        builder.onResolve({ filter: /^http-proxy-middleware$/ }, () => ({
          path: "proxy-options", namespace: "fixture",
        }));
        builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents: "export function createProxyMiddleware(options) { return options; }",
          loader: "js",
        }));
      },
    }],
  });
  const { clerkProxyMiddleware } = await import(
    `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString("base64")}`
  );
  const options = clerkProxyMiddleware();
  const callback = "/api/__clerk/v1/client/sign_ins?__clerk_ticket=synthetic_ticket&code=synthetic_code&redirect_url=https%3A%2F%2Fexample.com%2Faccount";
  assert.equal(options.pathRewrite(callback), callback.replace("/api/__clerk", ""));
  assert.equal(options.target, "https://frontend-api.clerk.dev");
  const req = {
    url: callback,
    headers: {
      authorization: "Bearer synthetic_auth",
      cookie: "session=synthetic_cookie",
      host: "internal.example",
      "x-forwarded-host": "example.com",
      "x-forwarded-proto": "https",
      "x-forwarded-for": "192.0.2.1",
    },
  };
  const before = JSON.stringify(req);
  const forwardedHeaders = { ...req.headers };
  options.on.proxyReq({
    setHeader(key, value) { forwardedHeaders[key] = value; },
  }, req);
  assert.equal(forwardedHeaders["Clerk-Secret-Key"], "synthetic_proxy_key");
  assert.equal(forwardedHeaders["Clerk-Proxy-Url"], "https://example.com/api/__clerk");
  assert.equal(forwardedHeaders.authorization, req.headers.authorization);
  assert.equal(forwardedHeaders.cookie, req.headers.cookie);
  assert.equal(JSON.stringify(req), before);
});