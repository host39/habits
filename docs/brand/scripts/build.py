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
INK = '#23303A'; PAPER = '#F7F5F0'; SAGE = '#6FA287'; SAGE_LIGHT = '#A9CDB8'; SAGE_TEXT = '#47735C'
SAGE_NIGHT = '#8FC3A2'; EMBER = '#E07A5F'; RUST = '#A84F33'; MIST = '#DCE3E8'; DIM = '#3A4A55'
NIGHT = '#171E24'; WHITE = '#FFFFFF'; MUTED = '#56636E'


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


# ---- the mark: Streak Grid, nine days of a success calendar read left to right, top to bottom.
# d = done (Sage), p = partly done (Sage Light), m = missed (empty), t = today (Ember).
DAYS = 'ddpdmdpdt'
def grid(empty, s=1.0, small=False, done=SAGE, part=SAGE_LIGHT, today=EMBER):
    cell, gap = (124, 10) if small else (96, 24)  # small: bigger cells, narrower gaps for 16 to 48 px
    start = 256 - (3 * cell + 2 * gap) / 2
    fills = {'d': done, 'p': part, 'm': empty, 't': today}
    out = f'<g transform="translate(256 256) scale({r(s)}) translate(-256 -256)">' if s != 1 else '<g>'
    for i, day in enumerate(DAYS):
        x = start + (i % 3) * (cell + gap); y = start + (i // 3) * (cell + gap)
        out += rr(x, y, cell, cell, cell * 0.2, fills[day])
    return out + '</g>'
def mono(color, s=1.0):
    """One colour: every day filled except the missed one, drawn as an outline."""
    cell, gap, sw = 96, 24, 14; start = 256 - (3 * cell + 2 * gap) / 2
    out = f'<g transform="translate(256 256) scale({r(s)}) translate(-256 -256)">'
    for i, day in enumerate(DAYS):
        x = start + (i % 3) * (cell + gap); y = start + (i // 3) * (cell + gap)
        if day == 'm':
            out += f'<rect x="{r(x + sw / 2)}" y="{r(y + sw / 2)}" width="{r(cell - sw)}" height="{r(cell - sw)}" rx="{r(cell * 0.2 - sw / 2)}" fill="none" stroke="{color}" stroke-width="{sw}"/>'
        else:
            out += rr(x, y, cell, cell, cell * 0.2, color)
    return out + '</g>'
def tile(fill=INK, edge=None):
    stroke = f' stroke="{edge}" stroke-width="8"' if edge else ''
    return f'<rect x="4" y="4" width="504" height="504" rx="112" fill="{fill}"{stroke}/>'
def bleed(fill=INK): return f'<rect width="512" height="512" fill="{fill}"/>'


icon = tile() + grid(DIM)
icon_light = tile(PAPER, MIST) + grid(MIST)
fav = tile() + grid(DIM, small=True)
maskable = bleed() + grid(DIM, s=0.8)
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
    'habits-icon-light': svg(icon_light),
    'habits-favicon': svg(fav),
    'habits-maskable': svg(maskable),
    'habits-monochrome': svg(mono(INK, 1.15)),
    'habits-monochrome-white': svg(mono(WHITE, 1.15)),
    'habits-wordmark': wordmark(INK),
    'habits-wordmark-white': wordmark(PAPER),
    'habits-lockup': lockup(icon, INK),
    'habits-lockup-white': lockup(icon, PAPER),
    'habits-lockup-light-icon': lockup(icon_light, INK),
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
png(svg(bleed() + grid(DIM, s=1.1)), P(I, 'apple-touch-icon-180.png'), 180)
for s in (192, 512): png(svg(icon), P(I, f'android-chrome-{s}.png'), s)
png(svg(maskable), P(I, 'maskable-512.png'), 512)

# ---- social
S = 'social'
av = save(svg(bleed() + grid(DIM, s=1.15)), S, 'github-avatar-500.svg'); png(av, P(S, 'github-avatar-500.png'), 500)
def line(font, s, size, x, y, fill):
    dd, _ = text_path(font, s, size); return f'<path transform="translate({x} {y})" d="{dd}" fill="{fill}"/>'
ban = f'<rect width="1280" height="640" fill="{PAPER}"/>'
ban += f'<g transform="translate(116 300)"><path transform="translate({r(-x0 * 1.2)} 0) scale(1.2)" d="{d}" fill="{INK}"/></g>'
ban += line(inter, 'A self-hosted habit tracker.', 30, 118, 372, MUTED)
ban += rr(116, 424, 14, 14, 3, EMBER) + line(inter, 'github.com/host39/habits', 22, 142, 437, MUTED)
ban += f'<g transform="translate(820 120) scale(0.625)">{icon}</g>'
ban = save(svg(ban, 1280, 640), S, 'banner-1280x640.svg'); png(ban, P(S, 'banner-1280x640.png'), 1280, 640)

# ---- colours
C = 'colors'
tokens = {"color": {
    "accent": {"light": SAGE_TEXT, "dark": SAGE_NIGHT, "usage": "Buttons, links, selection"},
    "accent-hover": {"light": "#3B604C", "dark": SAGE_LIGHT, "usage": "Hover and pressed"},
    "on-accent": {"light": PAPER, "dark": NIGHT, "usage": "Text and icons on an accent fill"},
    "canvas": {"light": PAPER, "dark": NIGHT, "usage": "Page background"},
    "surface": {"light": WHITE, "dark": INK, "usage": "Cards, dialogs"},
    "line": {"light": MIST, "dark": "#34424D", "usage": "Borders, dividers"},
    "fg": {"light": INK, "dark": "#ECE9E2", "usage": "Body text"},
    "muted": {"light": MUTED, "dark": "#A3ABB3", "usage": "Secondary text"},
    "day-done": {"light": SAGE, "dark": SAGE, "usage": "Done days (artwork, never text)"},
    "day-partial": {"light": SAGE_LIGHT, "dark": SAGE_LIGHT, "usage": "Partly done days"},
    "day-empty": {"light": MIST, "dark": DIM, "usage": "Empty or missed days"},
    "today": {"light": EMBER, "dark": EMBER, "usage": "Today (artwork, never text)"},
    "today-text": {"light": RUST, "dark": EMBER, "usage": "Today and missed as text"},
    "brand": {"ink": INK, "paper": PAPER, "sage": SAGE, "sage-light": SAGE_LIGHT, "ember": EMBER, "mist": MIST, "dim": DIM, "usage": "Logo and artwork only"}},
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
sw = [('Ink', INK), ('Paper', PAPER), ('Sage', SAGE), ('Sage Light', SAGE_LIGHT), ('Sage Text', SAGE_TEXT),
      ('Sage Night', SAGE_NIGHT), ('Ember', EMBER), ('Rust Text', RUST), ('Mist', MIST), ('Dim', DIM)]
pb = f'<rect width="1280" height="300" fill="{WHITE}"/>'
for i, (n, c) in enumerate(sw):
    x = 20 + i * 126; pb += f'<rect x="{x}" y="24" width="112" height="170" rx="16" fill="{c}" stroke="{MIST}" stroke-width="2"/>'
    pb += line(inter, n, 17, x + 2, 230, INK) + line(inter, c, 16, x + 2, 258, MUTED)
pal = save(svg(pb, 1280, 300, 'Habits palette'), C, 'palette.svg'); png(pal, P(C, 'palette.png'), 1280, 300)
