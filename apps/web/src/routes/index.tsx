// The page styles build on these, so they load first.
import "@web/assets/styles/main.css";
import { enrollmentPath, forgetEnrollment } from "@web/auth/enrollment-link";
import { DefaultLoading } from "@web/components/Suspense/DefaultLoading";
import Home from "@web/routes/home/page";
import { lazy, Suspense, useEffect } from "react";
import { Route, Routes, useLocation } from "react-router-dom";

const Enrollment = import.meta.env.HABITS_SERVER
  ? lazy(() => import("@web/auth/Enrollment"))
  : null;

export function AppRouter() {
  const { pathname } = useLocation();
  useEffect(() => {
    if (pathname !== enrollmentPath) forgetEnrollment();
  }, [pathname]);

  return (
    <Routes>
      {Enrollment && (
        <Route
          path={enrollmentPath}
          element={
            <Suspense fallback={<DefaultLoading />}>
              <Enrollment />
            </Suspense>
          }
        />
      )}
      <Route path="*" element={<Home />} />
    </Routes>
  );
}
