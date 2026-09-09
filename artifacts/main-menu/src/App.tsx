import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ClerkProvider } from "@clerk/react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { shadcn } from "@clerk/themes";
import { Switch, Route } from "wouter";

import { Layout } from "./components/Layout";
import { Home } from "./pages/Home";
import { Pricing } from "./pages/Pricing";
import { FAQ } from "./pages/FAQ";
import { AdminEmail } from "./pages/AdminEmail";
import { AdminFeedback } from "./pages/AdminFeedback";
import { AdminAnalytics } from "./pages/AdminAnalytics";
import { Account } from "./pages/Account";
import { SignInPage, SignUpPage } from "./pages/Auth";

const queryClient = new QueryClient();

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);

const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;

const clerkAppearance = {
  theme: shadcn,
  cssLayerName: "clerk",
  variables: {
    colorPrimary: "#FFC21A",
    colorForeground: "#f5f5f5",
    colorMutedForeground: "#8a8c96",
    colorDanger: "#ef4444",
    colorBackground: "#10111a",
    colorInput: "#252729",
    colorInputForeground: "#f5f5f5",
    colorNeutral: "#252729",
    fontFamily: "'Inter', sans-serif",
    borderRadius: "0.75rem",
  },
};

function NotFound() {
  return (
    <div className="flex h-[50vh] flex-col items-center justify-center text-center">
      <h2 className="font-display text-2xl font-bold text-foreground">Page not found</h2>
      <p className="mt-2 text-muted-foreground">The page you're looking for doesn't exist.</p>
    </div>
  );
}

function App() {
  return (
    <ClerkProvider
      publishableKey={clerkPubKey!}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
    >
      <QueryClientProvider client={queryClient}>
        <Layout>
          <Switch>
            <Route path="/sign-in/*?" component={SignInPage} />
            <Route path="/sign-up/*?" component={SignUpPage} />
            <Route path="/account" component={Account} />
            <Route path="/" component={Home} />
            <Route path="/pricing" component={Pricing} />
            <Route path="/faq" component={FAQ} />
            <Route path="/admin/email" component={AdminEmail} />
            <Route path="/admin/feedback" component={AdminFeedback} />
            <Route path="/admin/analytics" component={AdminAnalytics} />
            <Route component={NotFound} />
          </Switch>
        </Layout>
      </QueryClientProvider>
    </ClerkProvider>
  );
}

export default App;