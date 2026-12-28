"""Cuts the fonts into files that a browser fetches only when a page has a character in them.

    uv run --no-project --with fonttools --with brotli python scripts/fonts.py [path to lok-design-system]

Writes public/fonts/*.woff2, fonts-zh.css (Chinese, loaded without blocking the page) and the
Latin block at the top of style.css. The Chinese files are ordered by how often the journal uses a
character, so run this again once in a while: a character in no file is shown in the system's font.
Latin is Ioskeley Mono from lok-design-system, Chinese is IBM Plex Sans SC from its npm package.
"""
import hashlib, html, io, re, sys, urllib.request
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont

ROOT = Path(__file__).parent.parent
LOK = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT.parent / 'lok-design-system') / 'kit/fonts'
OUT = ROOT / 'public/fonts'
SITE = 'https://journal.lok.computer'
PLEX = 'https://cdn.jsdelivr.net/npm/@ibm/plex-sans-sc@1.1.0/fonts/complete/woff2/hinted/IBMPlexSansSC-{}.woff2'
# Latin with its accents, punctuation, arrows; and what the mono may cover at most (never CJK)
BASIC = {c for a, b in [(0x20, 0xFF), (0x2000, 0x206F), (0x2190, 0x21FF)] for c in range(a, b + 1)}
MONO = {c for a, b in [(0x20, 0x2FFF), (0xA000, 0xFEFF)] for c in range(a, b + 1)}
WIDE = set(range(0x3000, 0x3030)) | set(range(0xFF01, 0xFF5F))      # full-width punctuation and forms
HEADINGS = '那年今日过去一年全部日志相关关联更新于星期一二三四五六日篇天找不到这上下写前两零七八九十'
SLICE = 230


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'}), timeout=60).read()


def ranges(codes):
    out = []
    for c in sorted(codes):
        if out and out[-1][1] == c - 1: out[-1][1] = c
        else: out.append([c, c])
    return ','.join(f'U+{a:X}' if a == b else f'U+{a:X}-{b:X}' for a, b in out)


def subset(data, codes, flavor='woff2'):
    o = Options(); o.flavor = flavor; o.hinting = False; o.notdef_outline = True; o.drop_tables += ['meta']
    font = TTFont(io.BytesIO(data), recalcTimestamp=False); s = Subsetter(o); s.populate(unicodes=codes); s.subset(font)
    font.flavor = flavor
    buf = io.BytesIO(); font.save(buf)
    return buf.getvalue()


def cut(data, codes, name):
    """One woff2 with only these characters; its name carries a hash, so it can be cached for good."""
    body = subset(data, codes)
    file = f'{name}.{hashlib.sha256(body).hexdigest()[:8]}.woff2'
    (OUT / file).write_bytes(body)
    print(f'{file}: {len(codes)} characters, {len(body) / 1024:.1f} KB')
    return file


def face(family, weight, style, file, codes, local=''):
    return (f'@font-face{{font-family:"{family}";font-weight:{weight};font-style:{style};font-display:swap;'
            f'src:{local}url("/fonts/{file}") format("woff2");unicode-range:{ranges(codes)}}}')


def text(markup):
    markup = re.sub(r'<(script|style).*?</\1>', '', markup, flags=re.S)
    return [ord(c) for c in html.unescape(re.sub(r'<[^>]+>', '', markup))]


def journal():
    """Every character of the journal by the number of entries that have it, and those set in bold."""
    count, bold, n = Counter(), Counter(), 1
    while 'thought-container' in (page := get(f'{SITE}/page/{n}').decode()):
        for entry in re.split(r'(?=<[a-z]+[^>]*class="thought-container)', page)[1:]: count.update(set(text(entry)))
        for m in re.findall(r'<(?:strong|b|h[1-6])\b[^>]*>.*?</', page, re.S): bold.update(set(text(m)))
        n += 1
    for t in re.findall(r'class="row-title">(.*?)</span>', get(SITE + '/').decode()): bold.update(set(text(t)))
    return count, bold


def common():
    """The 3755 everyday characters of GB 2312."""
    out = []
    for a in range(0xB0, 0xD8):
        for b in range(0xA1, 0xFF):
            try: out.append(ord(bytes([a, b]).decode('gb2312')))
            except UnicodeDecodeError: pass
    return out


def slices(order, has, first=()):
    order = [c for c in dict.fromkeys(order) if c in has and c > 0x2E80 and c not in WIDE and c not in first]
    head = [set(first) & has] if first else []
    parts = head + [set(order[i:i + SLICE]) for i in range(0, len(order), SLICE)]
    parts[0] |= WIDE & has
    return parts


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob('*.woff2'): old.unlink()
    latin, zh = [], ['/* Written by scripts/fonts.py. The first files hold what the journal uses most. */']
    for f in ('LICENSE-Ioskeley-Mono.txt', 'LICENSE-IBM-Plex.txt'): (OUT / f).write_bytes((LOK / f).read_bytes())
    with ProcessPoolExecutor(4) as pool:
        asked = pool.submit(journal)
        plex = {n: pool.submit(get, PLEX.format(n)) for n in ('Regular', 'SemiBold')}
        jobs = []
        for name, weight, style in (('Regular', '400', 'normal'), ('SemiBold', '600 700', 'normal'), ('Italic', '400', 'italic')):
            data = (LOK / f'IoskeleyMono-{name}.woff2').read_bytes()
            has = set(TTFont(io.BytesIO(data)).getBestCmap()) & MONO
            for part, codes in (('', has & BASIC), ('-more', has - BASIC)):
                jobs.append((latin, 'Ioskeley Mono', weight, style, codes, pool.submit(cut, data, codes, f'mono-{name.lower()}{part}')))
        count, bold = asked.result()
        used = [c for c, _ in count.most_common()]
        plan = []
        for name, weight, order, first in (
            ('Regular', '400', used + common(), ()),
            ('SemiBold', '600 700', [c for c, _ in bold.most_common()] + used, tuple(map(ord, HEADINGS))),
        ):
            data = plex[name].result()
            parts = slices(order, set(TTFont(io.BytesIO(data)).getBestCmap()), first)
            # Cut down once and without compression, so that each slice does not have to read the whole font again
            plan.append((name, weight, parts, pool.submit(subset, data, set().union(*parts), None)))
        for name, weight, parts, small in plan:
            for i, codes in enumerate(parts):
                jobs.append((zh, 'IBM Plex Sans SC', weight, 'normal', codes, pool.submit(cut, small.result(), codes, f'zh-{name.lower()}-{i}')))
        for out, family, weight, style, codes, file in jobs: out.append(face(family, weight, style, file.result(), codes))
    (ROOT / 'fonts-zh.css').write_text('\n'.join(zh) + '\n')

    css = (ROOT / 'style.css').read_text()
    block = '/* fonts: written by scripts/fonts.py */\n' + '\n'.join(latin) + '\n/* end of fonts */\n'
    css = re.sub(r'/\* fonts: .*?/\* end of fonts \*/\n', '', css, flags=re.S)
    (ROOT / 'style.css').write_text(block + css)
    # The two files nearly every page starts with are asked for in the head
    page = (ROOT / 'index.html').read_text()
    starts = [next(OUT.glob(f'{n}.*.woff2')).name for n in ('mono-regular', 'zh-regular-0')]
    page = re.sub(r'(<!-- first fonts -->).*?(<!-- /first fonts -->)', lambda m: m[1] + ''.join(
        f'\n        <link rel="preload" as="font" type="font/woff2" crossorigin href="/fonts/{f}" />' for f in starts) + '\n        ' + m[2], page, flags=re.S)
    (ROOT / 'index.html').write_text(page)
