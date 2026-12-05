import sys, json, re, pdfplumber
from collections import Counter

path, out_json = sys.argv[1], sys.argv[2]

def classify(size):
    if size >= 23: return 'h1'
    if size >= 16: return 'h2'
    if size >= 13: return 'h3'
    if size >= 11.9: return 'body'
    if size >= 11.0: return 'small'
    if size >= 10.0: return 'meta'
    if size >= 7: return 'fig'
    return 'hf'

def in_bbox(ch, bb, pad=1.5):
    x0,top,x1,bottom = bb
    return ch['x0'] >= x0-pad and ch['x1'] <= x1+pad and ch['top'] >= top-pad and ch['bottom'] <= bottom+pad

def style_of(fn):
    if 'Italic' in fn: return 'i'
    if 'Semibold' in fn or 'Bold' in fn: return 'b'
    return 'n'

def line_text(chars):
    segs = []  # (style, text)
    prev = None
    for ch in chars:
        t = ch['text']
        if t == '​': continue
        st = style_of(ch['fontname'])
        sp = ''
        if prev is not None and ch['x0'] - prev['x1'] > ch['size']*0.18:
            sp = ' '
        if segs and segs[-1][0] == st:
            segs[-1][1] += sp + t
        else:
            if sp: 
                if segs: segs[-1][1] += ' '
            segs.append([st, t])
        prev = ch
    return segs

def segs_to_md(segs):
    out = ''
    for st, t in segs:
        lead = ' ' if t.startswith(' ') else ''
        trail = ' ' if t.endswith(' ') else ''
        core = t.strip()
        if not core: out += t; continue
        if st == 'i': out += lead + '*' + core + '*' + trail
        elif st == 'b': out += lead + '**' + core + '**' + trail
        else: out += t
    return out

def group_lines(chars):
    chars = [c for c in chars if c['text'] != '​']
    chars = sorted(chars, key=lambda c: (round(c['top'],0), c['x0']))
    lines = []
    for ch in chars:
        for ln in lines:
            if abs(ln['top'] - ch['top']) < 2.6 and abs(ln['sz'] - ch['size']) < 3.5:
                ln['chars'].append(ch); break
        else:
            lines.append({'top': ch['top'], 'sz': ch['size'], 'chars':[ch]})
    res = []
    for ln in lines:
        cs = sorted(ln['chars'], key=lambda c: c['x0'])
        size = Counter(round(c['size'],1) for c in cs).most_common(1)[0][0]
        segs = line_text(cs)
        allital = all(s[0]=='i' for s in segs if s[1].strip())
        res.append({'top': min(c['top'] for c in cs), 'bottom': max(c['bottom'] for c in cs),
                    'x0': cs[0]['x0'], 'x1': cs[-1]['x1'], 'kind': classify(size), 'md': segs_to_md(segs).strip(),
                    'allital': allital and bool(segs)})
    res.sort(key=lambda l: l['top'])
    return res

def clean(s):
    s = re.sub(r'(?<!\*)\*\s+\*(?!\*)', ' ', s)     # merge split italics
    s = re.sub(r'\*\*\s+\*\*', ' ', s)               # merge split bold
    s = re.sub(r'\s+', ' ', s).strip()
    return s


PREFIXES = set("""ab ad ante anti con com contra de dis ex in inter ob per prae pre pro re se sub super trans
gl cl cr fl sl sw wr sn scr squ gr dr sp st sk sc j str kn bl sm sh tw tr m wh th thr
fer lat tag sta sed ked ghredh kers gwa ten plek leu stere klau yeug skribh meue ag dhe weid deik wekw kad gheu sek bhreg
cid cis fic fect fy sist stit stant stance ced cess gress curs vent salt sil sult scend scans tens tent plic plicat solut struct
claus clude clus junct haes spirat script posit mot act fact vis prem prim press tact ting tig caed caes fract frang fring cad cas
fund fus dict vocat voc stat sess sid cept cip ceive tin tain vers spect spic duct ject miss pens tract er le ward cide""".split())
def join_lines(a, b):
    if not a: return b
    if not b: return a
    m = re.search(r'([A-Za-z]+)-$', a)
    if m and re.match(r'[a-z]', b):
        if m.group(1).lower() in PREFIXES:
            return a + ' ' + b
        return a + b
    return a + ' ' + b

pages = []
with pdfplumber.open(path) as pdf:
    for pi, page in enumerate(pdf.pages):
        tables = page.find_tables()
        real = []
        for t in tables:
            ncols = max(len(r.cells) for r in t.rows)
            if ncols < 2: continue
            hdr = t.rows[0].cells
            nonempty = sum(1 for c in hdr if c is not None)
            if nonempty < 2: continue
            real.append(t)
        tbbs = [t.bbox for t in real]
        free = [c for c in page.chars if not any(in_bbox(c, bb) for bb in tbbs)]
        lines = group_lines(free)
        header = ' '.join(l['md'] for l in lines if l['kind']=='hf' and l['top'] < 40).strip()
        items = []
        for l in lines:
            if l['kind'] == 'hf': continue
            items.append(dict(type='line', **l))
        for t in real:
            rows = []
            for r in t.rows:
                row = []
                for cell in r.cells:
                    if cell is None: row.append(''); continue
                    cc = [c for c in page.chars if in_bbox(c, cell, pad=0.5)]
                    cl = group_lines(cc)
                    txt=''
                    for x in cl: txt = join_lines(txt, x['md'])
                    row.append(clean(txt))
                rows.append(row)
            items.append({'type':'table','top': t.bbox[1], 'bottom': t.bbox[3], 'rows': rows})
        items.sort(key=lambda it: it['top'])
        pages.append({'page': pi+1, 'header': header, 'items': items})

# ---- build blocks ----
blocks = []
def add(b): blocks.append(b)
for pg in pages:
    add({'t':'page','n':pg['page'],'hdr':pg['header']})
    prev = None
    for it in pg['items']:
        if it['type'] == 'table':
            add({'t':'table','rows': it['rows']}); prev = None; continue
        k, md = it['kind'], it['md']
        if not md: continue
        if k in ('h1','h2','h3'):
            if prev and prev['t']==k and it['top'] - prev['_bottom'] < 8:
                prev['x'] += ' ' + md; prev['_bottom'] = it['bottom']; continue
            b = {'t':k,'x':md,'_bottom':it['bottom']}; add(b); prev=b; continue
        if k == 'meta':
            b = {'t':'meta','x':md,'_bottom':it['bottom']}; add(b); prev=b; continue
        if k == 'fig':
            b = {'t':'fig','x':md,'_bottom':it['bottom']}; add(b); prev=b; continue
        # body/small
        is_item = re.match(r'^(\d+)\.\s', md)
        if is_item:
            b = {'t':'li','x':md,'_bottom':it['bottom'],'_x0':it['x0'],'ital':False}; add(b); prev=b; continue
        if prev and prev['t'] in ('p','li','quote') and it['top'] - prev['_bottom'] < 7.5:
            if prev['t']=='quote' and not it['allital']:
                pass
            else:
                prev['x'] = join_lines(prev['x'], md); prev['_bottom'] = it['bottom']; continue
        t = 'quote' if it['allital'] else 'p'
        b = {'t':t,'x':md,'_bottom':it['bottom']}; add(b); prev=b

for b in blocks:
    b.pop('_bottom',None); b.pop('_x0',None); b.pop('ital',None)
    if 'x' in b: b['x'] = clean(b['x'])
json.dump(blocks, open(out_json,'w'), indent=0, ensure_ascii=False)
print(len(blocks), Counter(b['t'] for b in blocks))
