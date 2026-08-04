import { createRoot } from "react-dom/client";
import { ClerkProvider } from "@clerk/react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { RequireAuth } from "@workspace/access";
import App from "./App";
import "./index.css";

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;

createRoot(document.getElementById("root")!).render(
  <ClerkProvider
    publishableKey={clerkPubKey!}
    proxyUrl={clerkProxyUrl}
    signInUrl="/best-ball/sign-in"
    signUpUrl="/best-ball/sign-up"
  >
    <RequireAuth>
      <App />
    </RequireAuth>
  </ClerkProvider>,
);
