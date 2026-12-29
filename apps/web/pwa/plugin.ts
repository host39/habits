import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { RsbuildPlugin } from "@rsbuild/core";

const PRECACHE_LIMIT = 2_000_000;

type Options = {
  /** Paths the server answers itself. The worker never touches a request below them. */
  serverPaths: string[];
  /** Files of `public/` that the page needs to start offline, such as a theme script. */
  publicFiles?: string[];
};

type Asset = { name: string; size: number; source?: string };

/** Count uncompressed files alongside the HTML and any public files saved at install. */
export function precache(assets: Asset[], pageAndPublicBytes: number) {
  let total = pageAndPublicBytes;
  const files: string[] = [];
  for (const { name, size, source } of assets) {
    if (!name.startsWith("static/") || /\.(?:map|txt|gz|br)$/.test(name)) continue;
    // Fonts have system fallbacks. Cache them when first requested.
    if (name.endsWith(".woff2")) continue;
    // Hosted accounts need the vault only after connecting. Habit rules run at startup.
    if (source?.endsWith("rsauth_vault_wasm_bg.wasm")) continue;
    files.push(`/${name}`);
    total += size;
  }
  if (total > PRECACHE_LIMIT) {
    throw new Error(`Offline precache: ${total} bytes exceeds the limit of ${PRECACHE_LIMIT}.`);
  }
  return { files: files.sort(), total };
}

function digest(data: string | Uint8Array) {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * Writes `service-worker.js` (`worker.js` with the list of this build's files), which makes the app
 * start without a connection. See `docs/pwa.md`.
 */
export function pluginPwa({ serverPaths, publicFiles = [] }: Options): RsbuildPlugin {
  return {
    name: "app-pwa",
    apply: "build",
    setup(api) {
      api.processAssets(
        { stage: "report", targets: ["web"] },
        ({ assets, compilation, sources }) => {
          const page = assets["index.html"]?.source().toString() ?? "";
          const entries = [...page.matchAll(/(?:src|href)="(\/static\/[^"]+\.(?:js|css))"/g)].map(
            (match) => match[1]
          );
          if (!entries.length)
            throw new Error("index.html names no script or style of this build.");

          const publicBytes = publicFiles.map((name) =>
            readFileSync(path.join(api.context.rootPath, "public", name))
          );
          const { files, total } = precache(
            Object.entries(assets).map(([name, asset]) => ({
              name,
              size: asset.size(),
              source: compilation.getAsset(name)?.info.sourceFilename,
            })),
            publicBytes.reduce((sum, data) => sum + data.length, Buffer.byteLength(page))
          );
          api.logger.info(`Offline precache: ${total} bytes (limit ${PRECACHE_LIMIT})`);
          const worker = readFileSync(path.join(import.meta.dirname, "worker.js"), "utf8");
          const version = digest(
            JSON.stringify([
              digest(worker),
              digest(page),
              files,
              serverPaths,
              publicBytes.map(digest),
            ])
          );
          const build = { version, entries, files, publicFiles, serverPaths };
          compilation.emitAsset(
            "service-worker.js",
            new sources.RawSource(worker.replace('"__BUILD__"', () => JSON.stringify(build)))
          );
        }
      );
    },
  };
}
