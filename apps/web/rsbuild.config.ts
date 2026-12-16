import path from "node:path";
import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";

export default defineConfig({
  source: {
    define: {
      "import.meta.env.HABITS_SERVER": JSON.stringify(
        process.env.HABITS_SERVER === "1" && !process.env.HABITS_NATIVE
      ),
    },
  },
  plugins: [pluginReact()],
  html: {
    title: "Habits",
    template: "./src/index.html",
    meta: {
      viewport:
        "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content",
    },
    // Tauri supplies a platform-specific policy for the native shells.
    tags:
      process.env.NODE_ENV === "production" && !process.env.HABITS_NATIVE
        ? [
            {
              tag: "meta",
              head: true,
              append: false,
              attrs: {
                "http-equiv": "Content-Security-Policy",
                content: [
                  "default-src 'self'",
                  process.env.HABITS_SERVER === "1"
                    ? "script-src 'self' 'wasm-unsafe-eval'"
                    : "script-src 'self'",
                  "style-src 'self' 'unsafe-inline'",
                  "img-src 'self' data: blob:",
                  "frame-src 'none'",
                  "object-src 'none'",
                  "base-uri 'none'",
                  "form-action 'none'",
                ].join("; "),
              },
            },
          ]
        : [],
    favicon: path.join(import.meta.dirname, "src/assets/images/habits-icon.svg"),
  },
  server: {
    port: 4000,
  },
  resolve: {
    alias: {
      "@web": path.join(import.meta.dirname, "src"),
      "@contracts": path.join(import.meta.dirname, "../../packages/contracts/ts"),
    },
  },
});
