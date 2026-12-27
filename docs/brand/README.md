# Habits Brand Guide

Habits is a self-hosted habit tracker. Its look is calm and clear: a Paper tile and page, two greens for days that are done, a pale green day for a skipped one, and one warm colour, **Coral**, for today. Headings use Outfit and body text uses Inter.

In the repo, this guide and its folders live in `docs/brand/`.

## Logo

The mark is Streak Grid: twelve days of a success calendar in three rows of four, read left to right and top to bottom. Done days are Green, partly done days are Light Green, the one skipped day is Pale Green, and the last day, today, is Coral. Every day is a square. The main logo sits on a Paper tile.

## What's Inside

Files ending in `-white` are for dark backgrounds.

- `logo/svg` and `logo/png`: the logo in every form. PNGs are at 2x.
  - `habits-icon`: the main logo, on the Paper tile with a soft edge. Default everywhere, on light and dark backgrounds.
  - `habits-mark`: the grid without the tile, where a tile would not fit.
  - `habits-wordmark` / `-white`: "Habits" in Outfit SemiBold, outlined.
  - `habits-lockup` / `-white`: icon plus wordmark, for headers and store pages.
  - `habits-monochrome` / `-white`: one colour on transparent, the skipped day as an outline, for print and stamps.
  - `habits-favicon`: bigger cells and narrower gaps, so the grid reads from 16 to 48 px.
  - `habits-maskable`: full-bleed Paper with the grid inside the 80% safe zone.
- `icons`: `icon-16` to `icon-1024` PNGs (16 to 48 use the favicon drawing), `favicon.ico` (16, 32, 48), `favicon.svg`, `apple-touch-icon-180.png` (full bleed, iOS rounds it), `android-chrome-192/512.png`, `maskable-512.png`.
- `social`: `github-avatar-500` and `banner-1280x640` (repo social preview), SVG and PNG.
- `colors`: `tokens.css` (CSS `light-dark()` variables), `tokens.json`, `palette.svg` and `palette.png`.
- `scripts/build.py`: builds every file above from one geometry. `python3 build.py OUT_DIR Outfit.ttf Inter.ttf` (needs fonttools, cairosvg and Pillow; both fonts are the variable fonts from google/fonts).

## Quick Use

Repo social preview: Settings, General, Social preview, upload `social/banner-1280x640.png`.

Web `<head>`:

```html
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon-180.png">
<link rel="manifest" href="/manifest.webmanifest">
```

Web manifest icons:

```json
"icons": [
  { "src": "/android-chrome-192.png", "sizes": "192x192", "type": "image/png" },
  { "src": "/android-chrome-512.png", "sizes": "512x512", "type": "image/png" },
  { "src": "/maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
]
```

README header:

```html
<div align="center">

<img src="docs/brand/logo/svg/habits-icon.svg" width="88" height="88" alt="" />

# Habits

</div>
```

## Rules

- Clear space around the icon is at least a quarter of its width.
- Smallest sizes: icon 16 px (use `icons/favicon.svg` at 48 px and below), lockup 120 px wide.
- The name is "Habits", capital H, in the wordmark and in running text. "homelab" is one word.
- Use the files as they are. Don't stretch, rotate, add shadows or gradients, or recolour outside the palette.
- Keep the days in order and square. Only the last day, today, is Coral, and only one day is skipped.

## Colour

| Name | Hex | Use |
| --- | --- | --- |
| Paper | #FBF9F4 | Logo tile |
| Edge | #E3DFD4 | Tile edge |
| Green | #23855C | Done days (artwork only) |
| Light Green | #6CC096 | Partly done days; buttons and links on dark |
| Coral | #F2734A | Today (artwork only on light) |
| Pale Green | #C5E6D3 | The skipped day |
| Ink | #23303A | Headings, text |
| Green Text | #1D6F4C | Buttons and links on light |
| Coral Text | #A8431F | Today and missed as text on light |

Every text token in `colors/tokens.css` is 4.5:1 or more on its canvas and surface.

## Type

- Headings: Outfit SemiBold (600).
- Body and interface: Inter, 400 and 500.
- The wordmark is outlined, so it needs no font installed.

## Branding Permissions

See [BRANDING.md](../../BRANDING.md) for logo and icon reuse, including in forks.
