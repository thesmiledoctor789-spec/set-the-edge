// Must run before any store module reads localStorage.
import { runPoolMigration } from "@/lib/storage/poolMigration";
runPoolMigration();

import { createRoot } from "react-dom/client";
import { Route, Router, Switch } from "wouter";
import { RequireAuth } from "@workspace/access";
import App from "./App";
import { AnalyticsBootstrap } from "./providers/AnalyticsBootstrap";
import SimulationLab from "./pages/SimulationLab";
import IronThroneLab from "./pages/IronThroneLab";
import DraftForecastLab from "./pages/DraftForecastLab";
import DecisionLab from "./pages/DecisionLab";
import DraftProfilePage from "./pages/DraftProfilePage";
import AdminMarketData from "./pages/AdminMarketData";
import { VideoRedraftPage } from "./pages/admin/VideoRedraftPage";
import BoardPopout from "./pages/BoardPopout";
import { AppProviders } from "./providers/AppProviders";
import "./index.css";

const base = import.meta.env.BASE_URL.replace(/\/$/, "");

createRoot(document.getElementById("root")!).render(
  <Router base={base}>
    <AppProviders>
      {/* Analytics init, page-view tracking, account-state + identify. */}
      <AnalyticsBootstrap />
      {/* Tool routes are public — guests get full local functionality. */}
      <Switch>
        {/* Developer-only tool for validating the Draft Simulation Engine. */}
        <Route path="/lab/validation" component={SimulationLab} />
        {/* The Iron Throne Lab - user facing study */}
        <Route path="/lab" component={IronThroneLab} />
        {/* Developer-only tool for the Draft Forecast Engine. */}
        <Route path="/forecast" component={DraftForecastLab} />
        {/* Developer-only tool for the Decision Engine. */}
        <Route path="/decisions" component={DecisionLab} />
        {/* User Draft Profile — rankings, tiers, favorites, fades. */}
        <Route path="/profile" component={DraftProfilePage} />
        {/* Pop-out draft board — read-only live view for a second window. */}
        <Route path="/board" component={BoardPopout} />
        {/* Developer/admin-only market data importer — dev builds only.
            Walled: admin pages stay behind auth. */}
        {import.meta.env.DEV && (
          <Route path="/admin/market">
            <RequireAuth>
              <AdminMarketData />
            </RequireAuth>
          </Route>
        )}
        <Route path="/admin/video">
          <RequireAuth>
            <VideoRedraftPage />
          </RequireAuth>
        </Route>
        <Route component={App} />
      </Switch>
    </AppProviders>
  </Router>,
);
