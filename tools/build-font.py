"""Собирает из растрового шрифта Minecraft файл assets-built/minecraft.woff2.
nix-shell -p 'python3.withPackages (p: [p.fonttools p.brotli p.pillow])' --run 'python3 tools/build-font.py [client.jar]'"""
import io, json, os, sys, zipfile
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from PIL import Image

jar = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/.local/share/PrismLauncher/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar')
z, U = zipfile.ZipFile(jar), 128  # 128 единиц на пиксель, 8 пикселей в кегле
glyphs, widths, cmap = {'.notdef': TTGlyphPen(None).glyph(), 'space': TTGlyphPen(None).glyph()}, {'.notdef': 6 * U, 'space': 4 * U}, {32: 'space', 160: 'space'}
for p in json.loads(z.read('assets/minecraft/font/include/default.json'))['providers']:
    if p['type'] != 'bitmap': continue
    im = Image.open(io.BytesIO(z.read('assets/minecraft/textures/' + p['file'].split(':')[1]))).convert('RGBA')
    rows = p['chars']; cw, ch = im.width // len(rows[0]), im.height // len(rows); k = p.get('height', 8) / ch
    for j, row in enumerate(rows):
        for i, c in enumerate(row):
            if ord(c) in cmap or c in '\0 ': continue
            on = [[im.getpixel((i * cw + x, j * ch + y))[3] > 0 for x in range(cw)] for y in range(ch)]
            w = max((x + 1 for r in on for x in range(cw) if r[x]), default=0)
            if not w: continue
            pen = TTGlyphPen(None); s = k * U
            for y, r in enumerate(on):
                x = 0
                while x < cw:
                    if not r[x]: x += 1; continue
                    e = x
                    while e < cw and r[e]: e += 1
                    t, b = round(p['ascent'] * U - y * s), round(p['ascent'] * U - (y + 1) * s)
                    pen.moveTo((round(x * s), b)); pen.lineTo((round(x * s), t)); pen.lineTo((round(e * s), t)); pen.lineTo((round(e * s), b)); pen.closePath()
                    x = e
            n = 'u%04X' % ord(c); glyphs[n] = pen.glyph(); widths[n] = round(w * s) + U; cmap[ord(c)] = n
f = FontBuilder(8 * U, isTTF=True)
f.setupGlyphOrder(list(glyphs)); f.setupCharacterMap(cmap); f.setupGlyf(glyphs)
f.setupHorizontalMetrics({n: (widths[n], getattr(g, 'xMin', 0) or 0) for n, g in glyphs.items()})
f.setupHorizontalHeader(ascent=8 * U, descent=-2 * U); f.setupNameTable({'familyName': 'Minecraft UI', 'styleName': 'Regular'})
f.setupOS2(sTypoAscender=8 * U, sTypoDescender=-2 * U, usWinAscent=10 * U, usWinDescent=2 * U); f.setupPost()
f.font.flavor = 'woff2'; f.save(os.path.join(os.path.dirname(__file__), '../assets-built/minecraft.woff2')); print(len(glyphs), 'символов')
