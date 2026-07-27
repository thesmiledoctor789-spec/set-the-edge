import { createRoot } from "react-dom/client";
import { Route, Router, Switch } from "wouter";
import App from "./App";
import SimulationLab from "./pages/SimulationLab";
import "./index.css";

const base = import.meta.env.BASE_URL.replace(/\/$/, "");

createRoot(document.getElementById("root")!).render(
  <Router base={base}>
    <Switch>
      {/* Developer-only tool for validating the Draft Simulation Engine. */}
      <Route path="/lab" component={SimulationLab} />
      <Route component={App} />
    </Switch>
  </Router>,
);
