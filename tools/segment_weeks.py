import sys, json, re
from collections import Counter, OrderedDict

def segment(blocks, track):
    weeks = []
    cur = None
    last_table = None
    pending_page_break = False
    for b in blocks:
        if b['t'] == 'page':
            pending_page_break = True; continue
        if b['t'] == 'meta':
            continue
        if b['t'] == 'h1':
            title = b['x']
            m = re.match(r'Week (\d+)', title)
            if m: wid = f"{track}-{int(m.group(1))}"
            else: wid = f"{track}-map"
            cur = {'id': wid, 'title': title, 'blocks': []}
            weeks.append(cur); last_table=None; pending_page_break=False; continue
        if cur is None: continue
        bl = cur['blocks']
        # merge table continued across page
        if b['t']=='table' and pending_page_break and bl and bl[-1]['t']=='table' and bl[-1]['rows'][0]==b['rows'][0]:
            bl[-1]['rows'].extend(b['rows'][1:]); pending_page_break=False; continue
        # merge paragraph continued across page (prev para lacks terminal punctuation)
        if b['t']=='p' and pending_page_break and bl and bl[-1]['t'] in ('p','li') and not re.search(r'[.:!?"”)\]*]$', bl[-1]['x']):
            bl[-1]['x'] += ' ' + b['x']; pending_page_break=False; continue
        if b['t']=='li' and pending_page_break and bl and bl[-1]['t']=='li' and not re.match(r'^\d+\.', b['x']):
            bl[-1]['x'] += ' ' + b['x']; pending_page_break=False; continue
        pending_page_break = False
        nb = dict(b)
        if 'x' in nb:
            nb['x'] = re.sub(r'(Week \d+) ([.:,])', r'\1\2', nb['x'])
        bl.append(nb)
    return weeks

if __name__ == '__main__':
    lit = segment(json.load(open(sys.argv[1])), 'lit')
    kit = segment(json.load(open(sys.argv[2])), 'kit')
    json.dump({'lit':lit,'kit':kit}, open(sys.argv[3],'w'), ensure_ascii=False, indent=0)
    for name, weeks in (('LIT',lit),('KIT',kit)):
        print('=====', name, len(weeks), [w['id'] for w in weeks])
        sig = Counter()
        ex = {}
        for w in weeks:
            for b in w['blocks']:
                if b['t']=='table':
                    h = ' | '.join(b['rows'][0])
                    sig[h]+=1
                    ex.setdefault(h, (w['id'], len(b['rows'])-1))
        for h,c in sig.most_common():
            print(f"{c:3d}  {h}   [{ex[h][0]}, {ex[h][1]} rows]")
