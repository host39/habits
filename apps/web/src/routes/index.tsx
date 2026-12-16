import Home from "@web/routes/home/page";
import { Route, Routes } from "react-router-dom";
import "@web/assets/styles/main.css";

export function AppRouter() {
  return (
    <Routes>
      <Route path="*" element={<Home />} />
    </Routes>
  );
}
