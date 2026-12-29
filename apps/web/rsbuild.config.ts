import path from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { defineConfig, type RsbuildPlugin } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { pluginPwa } from "#pwa";

const precompress: RsbuildPlugin = {
  name: "precompress",
  apply: "build",
  setup(api) {
    // Tauri bundles the output directly and cannot negotiate HTTP encodings.
    if (process.env.HABITS_NATIVE) return;
    api.processAssets(
      { stage: "optimize-transfer", targets: ["web"] },
      ({ assets, compilation, sources }) => {
        for (const [name, asset] of Object.entries(assets)) {
          if (!/^static\/.*\.(js|css|wasm)$/.test(name)) continue;
          const bytes = asset.buffer();
          const br = brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } });
          compilation.emitAsset(`${name}.br`, new sources.RawSource(br));
          compilation.emitAsset(`${name}.gz`, new sources.RawSource(gzipSync(bytes)));
        }
      }
    );
  },
};

export default defineConfig({
  source: {
    define: {
      "import.meta.env.HABITS_SERVER": JSON.stringify(
        process.env.HABITS_SERVER === "1" && !process.env.HABITS_NATIVE
      ),
    },
  },
  plugins: [
    pluginReact(),
    precompress,
    pluginPwa({ serverPaths: ["/api", "/health", "/.well-known", "/authorize", "/auth", "/mcp"] }),
  ],
  html: {
    title: "Habits",
    template: "./src/index.html",
    meta: {
      "theme-color-light": {
        name: "theme-color",
        content: "#f7f5f0",
        media: "(prefers-color-scheme: light)",
      },
      "theme-color-dark": {
        name: "theme-color",
        content: "#171e24",
        media: "(prefers-color-scheme: dark)",
      },
      viewport:
        "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content",
    },
    // Tauri supplies a platform-specific policy for the native shells.
    tags: [
      { tag: "link", attrs: { rel: "manifest", href: "/manifest.webmanifest" } },
      ...(process.env.NODE_ENV === "production" && !process.env.HABITS_NATIVE
        ? [
            {
              tag: "meta",
              head: true,
              append: false,
              attrs: {
                "http-equiv": "Content-Security-Policy",
                content: [
                  "default-src 'self'",
                  "script-src 'self' 'wasm-unsafe-eval'",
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
        : []),
    ],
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
