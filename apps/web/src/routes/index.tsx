// The page styles build on these, so they load first.
import "@web/assets/styles/main.css";
import Home from "@web/routes/home/page";
import { Route, Routes } from "react-router-dom";

export function AppRouter() {
  return (
    <Routes>
      <Route path="*" element={<Home />} />
    </Routes>
  );
}
