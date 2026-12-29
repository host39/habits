# Progressive Web App

The web app can be installed from the browser (Chrome and Edge on Android, Linux, macOS and Windows) and starts without a connection. There is no setting to turn on; it needs HTTPS or `localhost`.

## What It Does

| Part | File |
| --- | --- |
| Name, colors and icons of the installed app | `apps/web/public/manifest.webmanifest`, `apps/web/public/icons/` |
| Service worker | `apps/web/pwa/worker.js` |
| Build step that gives the worker the list of files | `apps/web/pwa/plugin.ts` |
| Registration and the check for a new release | `apps/web/src/pwa/release.ts` |
| "A new version is ready" | `apps/web/src/components/UpdateNotice/UpdateNotice.tsx` |

- **Pages** come from the server first. The saved page is used when the server is away, answers `5xx`, or takes longer than 3 seconds, so an update shows at once and nobody is stuck on an old release.
- **Files under `/static/`** have the hash of their content in their name, so the saved copy is always right and is used first.
- **A page that stays open** asks for a new release when it becomes visible, at most once an hour, and offers a reload. It never reloads by itself, because that could lose something the person is typing.
- The files of the previous release stay until the next update, so an open page can still load its remaining parts.

The worker is not registered in development or in the Tauri apps, which carry their own files.

## What the Worker Saves at Install

The build prints the total size of the saved page, any configured public files and the static files listed in the worker. It fails above 2,000,000 bytes before HTTP compression. The list includes scripts, styles, the error illustration and the WebAssembly module that runs the habit rules. The worker saves fonts and the account vault WebAssembly module on first use. When a font is unavailable offline, the browser uses the system fallback. Source maps, license text and compressed copies stay out of the install list.

## What Works Offline

Habits kept on the device work completely. With a Habits server, the app opens and says that the server is away. An encrypted account keeps its sealed records on the device (`apps/web/src/habits/cache.ts`) to download less, not to work without the server. They stay there after sign-out, unreadable without the key.

## What Is Never Saved

The worker saves only files of the build, which are the same for everybody. It does not touch requests to the server's own paths (`serverPaths` in `rsbuild.config.ts`), to other servers, or any write. So no answer that belongs to an account is in the browser's cache, and signing out has nothing to clear there. `apps/web/pwa/worker.check.mjs` checks this.

**Add every path the server answers itself to `serverPaths`**, such as a download or a sign-in callback. A path that is missing there gets the saved page when the server is slow or away.

An app that keeps a person's data for offline use does that itself, in IndexedDB and never in the service worker:

- Key it by the account, and delete it at sign-out.
- For a hosted account, store only the sealed records the server also has. Decrypted data stays in memory.
- Show that the data is saved and may be old.

## Serving It

Send `/service-worker.js`, `/manifest.webmanifest` and `index.html` with `Cache-Control: no-cache`, and `/static/` with `public, max-age=31536000, immutable`. The web build writes Brotli and gzip copies of scripts, styles and WebAssembly under `/static/`. The server chooses a copy using `Accept-Encoding` and sends `Vary: Accept-Encoding`. A Content Security Policy needs `worker-src 'self'`, `manifest-src 'self'` and `connect-src 'self'` where `default-src` does not already allow them. The server does this itself (`apps/api/src/routes/web.rs`).
