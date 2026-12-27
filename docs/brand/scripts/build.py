"""Builds the Habits brand kit: logo SVGs and PNGs, app icons, favicon.ico, social images, colour tokens.
python3 build.py OUT_DIR Outfit.ttf Inter.ttf   (needs fonttools, cairosvg, Pillow; both fonts are the variable fonts from google/fonts)"""
import io
import json
import os
import sys

import cairosvg
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from PIL import Image

OUT, OUTFIT, INTER = sys.argv[1:4]
INK = '#23303A'; PAPER = '#FBF9F4'; EDGE = '#E3DFD4'; GREEN = '#23855C'; GREEN_LIGHT = '#6CC096'; CORAL = '#F2734A'
PALE_GREEN = '#C5E6D3'; NIGHT = '#171E24'; WHITE = '#FFFFFF'; MUTED = '#56636E'; CANVAS = '#F7F5F0'; MIST = '#DCE3E8'; DIM = '#3A4A55'
BANNER_BG = '#F0ECE1'


def P(*a):
    p = os.path.join(OUT, *a); os.makedirs(os.path.dirname(p), exist_ok=True); return p
def r(v): return f"{v:.2f}".rstrip('0').rstrip('.')
def svg(body, w=512, h=512, title='Habits'):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {r(w)} {r(h)}" width="{r(w)}" height="{r(h)}" role="img" aria-label="{title}">'
            f'<title>{title}</title>{body}</svg>\n')
def save(text, *path): open(P(*path), 'w').write(text); return text
def png(text, path, w, h=None):
    cairosvg.svg2png(bytestring=text.encode(), write_to=path, output_width=round(w), output_height=round(h or w))
def rr(x, y, w, h, rx, fill): return f'<rect x="{r(x)}" y="{r(y)}" width="{r(w)}" height="{r(h)}" rx="{r(rx)}" fill="{fill}"/>'


# ---- the mark: Streak Grid, twelve days of a success calendar, three rows of four, read left to right, top to bottom.
# d = done (Green), p = partly done (Light Green), m = skipped (Pale Green), t = today (Coral).
DAYS = 'pddpdmdddpdt'
COLS, ROWS = 4, 3
def cells(cell, gap):
    x0 = 256 - (COLS * cell + (COLS - 1) * gap) / 2; y0 = 256 - (ROWS * cell + (ROWS - 1) * gap) / 2
    for i, day in enumerate(DAYS):
        yield x0 + (i % COLS) * (cell + gap), y0 + (i // COLS) * (cell + gap), day
def outline(x, y, cell, sw, color):
    return (f'<rect x="{r(x + sw / 2)}" y="{r(y + sw / 2)}" width="{r(cell - sw)}" height="{r(cell - sw)}" rx="{r(cell * 0.22 - sw / 2)}" '
            f'fill="none" stroke="{color}" stroke-width="{sw}"/>')
def scaled(s):
    return f'<g transform="translate(256 256) scale({r(s)}) translate(-256 -256)">'
def grid(s=1.0, small=False):
    cell, gap = (108, 10) if small else (86, 16)  # small: bigger cells, narrower gaps for 16 to 48 px
    fills = {'d': GREEN, 'p': GREEN_LIGHT, 'm': PALE_GREEN, 't': CORAL}
    out = scaled(s)
    for x, y, day in cells(cell, gap):
        out += rr(x, y, cell, cell, cell * 0.22, fills[day])
    return out + '</g>'
def mono(color, s=1.0):
    """One colour: every day filled except the skipped one, drawn as an outline."""
    out = scaled(s)
    for x, y, day in cells(86, 16):
        out += outline(x, y, 86, 14, color) if day == 'm' else rr(x, y, 86, 86, 86 * 0.22, color)
    return out + '</g>'
def tile(): return f'<rect x="7" y="7" width="498" height="498" rx="112" fill="{PAPER}" stroke="{EDGE}" stroke-width="6"/>'
def bleed(fill=PAPER): return f'<rect width="512" height="512" fill="{fill}"/>'


icon = tile() + grid()
fav = tile() + grid(small=True)
maskable = bleed() + grid(s=0.82)
L = ('logo', 'svg'); LP = ('logo', 'png')

# ---- wordmark and lockups: "Habits" in Outfit SemiBold, outlined
outfit = instancer.instantiateVariableFont(TTFont(OUTFIT), {"wght": 600})
inter = instancer.instantiateVariableFont(TTFont(INTER), {"wght": 500, "opsz": 14})
def text_path(font, s, size, tracking=0):
    gs = font.getGlyphSet(); cmap = font.getBestCmap(); sc = size / font['head'].unitsPerEm
    pen = SVGPathPen(gs); bp = BoundsPen(gs); cx = 0
    for ch in s:
        g = cmap[ord(ch)]
        gs[g].draw(TransformPen(pen, (sc, 0, 0, -sc, cx * sc, 0))); gs[g].draw(TransformPen(bp, (sc, 0, 0, -sc, cx * sc, 0)))
        cx += gs[g].width + tracking
    return pen.getCommands(), bp.bounds
d, (x0, y0, x1, y1) = text_path(outfit, 'Habits', 112, tracking=-10)
WW = x1 - x0; asc = -y0; desc = y1
def wordmark(color):
    pad = 4
    return svg(f'<path transform="translate({r(pad - x0)} {r(asc + pad)})" d="{d}" fill="{color}"/>', WW + 2 * pad, asc + desc + 2 * pad)
def lockup(ic_body, color):
    ic = 144; gap = 36; sc = ic / 512; ty = ic / 2 + asc / 2
    b = f'<g transform="scale({r(sc)})">{ic_body}</g><path transform="translate({r(ic + gap - x0)} {r(ty)})" d="{d}" fill="{color}"/>'
    return svg(b, ic + gap + WW + 4, ic)

logos = {
    'habits-icon': svg(icon),
    'habits-mark': svg(grid(s=1.26)),
    'habits-favicon': svg(fav),
    'habits-maskable': svg(maskable),
    'habits-monochrome': svg(mono(INK, 1.22)),
    'habits-monochrome-white': svg(mono(WHITE, 1.22)),
    'habits-wordmark': wordmark(INK),
    'habits-wordmark-white': wordmark(PAPER),
    'habits-lockup': lockup(icon, INK),
    'habits-lockup-white': lockup(icon, PAPER),
}
for name, text in logos.items():
    save(text, *L, f'{name}.svg')
    w, h = (float(v) for v in text.split('viewBox="0 0 ')[1].split('"')[0].split())
    png(text, P(*LP, f'{name}.png'), w * 2, h * 2)

# ---- app icons
I = 'icons'
save(svg(fav), I, 'favicon.svg')
for s in (16, 32, 48): png(svg(fav), P(I, f'icon-{s}.png'), s)
for s in (64, 128, 256, 512, 1024): png(svg(icon), P(I, f'icon-{s}.png'), s)
ims = [Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg(fav).encode(), output_width=s, output_height=s))).convert('RGBA') for s in (16, 32, 48)]
ims[2].save(P(I, 'favicon.ico'), format='ICO', sizes=[(16, 16), (32, 32), (48, 48)], append_images=ims[:2])
png(svg(bleed() + grid()), P(I, 'apple-touch-icon-180.png'), 180)
for s in (192, 512): png(svg(icon), P(I, f'android-chrome-{s}.png'), s)
png(svg(maskable), P(I, 'maskable-512.png'), 512)

# ---- social
S = 'social'
av = save(svg(bleed() + grid(s=0.98)), S, 'github-avatar-500.svg'); png(av, P(S, 'github-avatar-500.png'), 500)
def line(font, s, size, x, y, fill):
    dd, _ = text_path(font, s, size); return f'<path transform="translate({x} {y})" d="{dd}" fill="{fill}"/>'
ban = f'<rect width="1280" height="640" fill="{BANNER_BG}"/>'
ban += f'<g transform="translate(116 300)"><path transform="translate({r(-x0 * 1.2)} 0) scale(1.2)" d="{d}" fill="{INK}"/></g>'
ban += line(inter, 'A self-hosted habit tracker.', 30, 118, 372, MUTED)
ban += rr(116, 424, 14, 14, 3, CORAL) + line(inter, 'github.com/host39/habits', 22, 142, 437, MUTED)
ban += f'<g transform="translate(820 120) scale(0.625)">{icon}</g>'
ban = save(svg(ban, 1280, 640), S, 'banner-1280x640.svg'); png(ban, P(S, 'banner-1280x640.png'), 1280, 640)

# ---- colours
C = 'colors'
tokens = {"color": {
    "accent": {"light": "#1D6F4C", "dark": GREEN_LIGHT, "usage": "Buttons, links, selection"},
    "accent-hover": {"light": "#175A3E", "dark": "#93D4B1", "usage": "Hover and pressed"},
    "on-accent": {"light": PAPER, "dark": NIGHT, "usage": "Text and icons on an accent fill"},
    "canvas": {"light": CANVAS, "dark": NIGHT, "usage": "Page background"},
    "surface": {"light": WHITE, "dark": INK, "usage": "Cards, dialogs"},
    "line": {"light": MIST, "dark": "#34424D", "usage": "Borders, dividers"},
    "fg": {"light": INK, "dark": "#ECE9E2", "usage": "Body text"},
    "muted": {"light": MUTED, "dark": "#A3ABB3", "usage": "Secondary text"},
    "day-done": {"light": GREEN, "dark": GREEN, "usage": "Done days (artwork, never text)"},
    "day-partial": {"light": GREEN_LIGHT, "dark": GREEN_LIGHT, "usage": "Partly done days"},
    "day-empty": {"light": MIST, "dark": DIM, "usage": "Empty or missed days"},
    "day-skip": {"light": PALE_GREEN, "dark": PALE_GREEN, "usage": "Skipped day in the logo (artwork, never text)"},
    "today": {"light": CORAL, "dark": CORAL, "usage": "Today (artwork, never text)"},
    "today-text": {"light": "#A8431F", "dark": CORAL, "usage": "Today and missed as text"},
    "brand": {"ink": INK, "paper": PAPER, "edge": EDGE, "green": GREEN, "green-light": GREEN_LIGHT, "coral": CORAL, "pale-green": PALE_GREEN, "usage": "Logo and artwork only"}},
    "font": {"heading": "Outfit", "body": "Inter"}}
json.dump(tokens, open(P(C, 'tokens.json'), 'w'), indent=2)
open(P(C, 'tokens.json'), 'a').write('\n')
css = ['/* Habits colour tokens for the app.',
       '   Text tokens are 4.5:1 or more (WCAG AA) on canvas and surface in their theme. */', ':root {', '  color-scheme: light dark;']
for k, v in tokens['color'].items():
    if k == 'brand':
        for n, c in v.items():
            if n != 'usage': css.append(f'  --hb-brand-{n}: {c}; /* logo and artwork only */')
    else:
        css.append(f'  --hb-{k}: light-dark({v["light"]}, {v["dark"]}); /* {v["usage"]} */')
css += ['  --hb-font-heading: "Outfit", "Inter", system-ui, sans-serif;',
        '  --hb-font-body: "Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;', '}',
        ':root[data-theme="light"] { color-scheme: light; }', ':root[data-theme="dark"] { color-scheme: dark; }']
open(P(C, 'tokens.css'), 'w').write('\n'.join(css) + '\n')
sw = [('Ink', INK), ('Paper', PAPER), ('Edge', EDGE), ('Green', GREEN), ('Light Green', GREEN_LIGHT),
      ('Coral', CORAL), ('Pale Green', PALE_GREEN), ('Green Text', '#1D6F4C'), ('Coral Text', '#A8431F'), ('Night', NIGHT)]
pb = f'<rect width="1280" height="300" fill="{WHITE}"/>'
for i, (n, c) in enumerate(sw):
    x = 20 + i * 126; pb += f'<rect x="{x}" y="24" width="112" height="170" rx="16" fill="{c}" stroke="{MIST}" stroke-width="2"/>'
    pb += line(inter, n, 17, x + 2, 230, INK) + line(inter, c, 16, x + 2, 258, MUTED)
pal = save(svg(pb, 1280, 300, 'Habits palette'), C, 'palette.svg'); png(pal, P(C, 'palette.png'), 1280, 300)
