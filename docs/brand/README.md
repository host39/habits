# Habits Brand Guide

Habits is a self-hosted habit tracker. Its look is calm and warm: an Ink tile, a Paper page, Sage for days that are done, and one warm colour, **Ember**, for today. Headings use Outfit and body text uses Inter.

In the repo, this guide and its folders live in `docs/brand/`.

## Logo

The mark is Streak Grid: nine days of a success calendar, read left to right and top to bottom. Done days are Sage, partly done days are Sage Light, the one missed day is empty, and the last day, today, is Ember. It sits on an Ink tile.

## What's Inside

Files ending in `-white` are for dark backgrounds.

- `logo/svg` and `logo/png`: the logo in every form. PNGs are at 2x.
  - `habits-icon`: the main logo, on the Ink tile. Default everywhere, on light and dark backgrounds.
  - `habits-icon-light`: Paper tile with a Mist edge, for light pages that need a light icon.
  - `habits-wordmark` / `-white`: "Habits" in Outfit SemiBold, outlined.
  - `habits-lockup` / `-white`: icon plus wordmark, for headers and store pages.
  - `habits-lockup-light-icon`: the light tile with the Ink wordmark.
  - `habits-monochrome` / `-white`: one colour on transparent, the missed day as an outline, for print and stamps.
  - `habits-favicon`: bigger cells and narrower gaps, so the grid reads from 16 to 48 px.
  - `habits-maskable`: full-bleed Ink with the grid inside the 80% safe zone.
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
- Keep the days in order. Only the last day, today, is Ember, and only one day is missed.

## Colour

| Name | Hex | Use |
| --- | --- | --- |
| Ink | #23303A | Tile, headings, text |
| Paper | #F7F5F0 | Page background |
| Sage | #6FA287 | Done days, shapes (artwork only, never text) |
| Sage Light | #A9CDB8 | Partly done days |
| Sage Text | #47735C | Buttons and links on light |
| Sage Night | #8FC3A2 | Buttons and links on dark |
| Ember | #E07A5F | Today (artwork only on light) |
| Rust Text | #A84F33 | Today and missed as text on light |
| Mist | #DCE3E8 | Empty days and borders on light |
| Dim | #3A4A55 | Empty days on Ink |

Every text token in `colors/tokens.css` is 4.5:1 or more on its canvas and surface. Sage and Ember stay in artwork on light backgrounds.

## Type

- Headings: Outfit SemiBold (600).
- Body and interface: Inter, 400 and 500.
- The wordmark is outlined, so it needs no font installed.

## Trademark

The Habits™ name and logo are trademarks of this project. The repository's license does not cover them or the image files in this folder, and nobody may use them for another project. See [TRADEMARKS.md](../../TRADEMARKS.md).
