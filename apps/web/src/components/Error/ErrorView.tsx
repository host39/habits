import genericErrorIllustration from "@web/assets/images/generic-error.svg";
import "@web/assets/styles/auth.css";
import path from "@web/routes/path";
import type { FC } from "react";

type ErrorViewProps = {
  onRetry: () => void;
};

export const ErrorView: FC<ErrorViewProps> = ({ onRetry }) => (
  <main className="app account-page" data-theme="Match System">
    <div className="text-center">
      <img src={genericErrorIllustration} alt="" className="mx-auto mb-6 h-48 w-auto" />
      <h1>Something Went Wrong</h1>
      <p>An unexpected error stopped this page.</p>
      <div className="actions justify-center">
        <button type="button" className="primary" onClick={onRetry}>
          Try Again
        </button>
        {/* A full load: moving to another page alone would keep this view open. */}
        <button type="button" onClick={() => window.location.assign(path.home)}>
          Go Home
        </button>
      </div>
    </div>
  </main>
);
