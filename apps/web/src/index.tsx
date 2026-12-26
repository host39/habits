import { loadRules } from "@habits/wasm";
import { captureEnrollment, forgetRestoredEnrollment } from "@web/auth/enrollment-link";
import { ErrorBoundary } from "@web/components/Error/ErrorBoundary";
import { ErrorView } from "@web/components/Error/ErrorView";
import { UpdateNotice } from "@web/components/UpdateNotice/UpdateNotice";
import { log } from "@web/logging";
import { startPwa } from "@web/pwa/release";
import { AppRouter } from "@web/routes";
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

const root = document.getElementById("root");
if (import.meta.env.HABITS_SERVER) {
  captureEnrollment(window);
  window.addEventListener("hashchange", () => captureEnrollment(window));
  window.addEventListener("pageshow", forgetRestoredEnrollment);
}
if (root) {
  const app = ReactDOM.createRoot(root);
  loadRules().then(
    () =>
      app.render(
        <React.StrictMode>
          <BrowserRouter>
            <ErrorBoundary>
              <AppRouter />
            </ErrorBoundary>
            <UpdateNotice />
          </BrowserRouter>
        </React.StrictMode>
      ),
    (error: unknown) => {
      log("error", "web.rules.load.failed", { reason: String(error) });
      app.render(<ErrorView onRetry={() => location.reload()} />);
    }
  );
}

startPwa();
