"""Build app data (blocks, cards, drills) from weeks.json.

usage: python3 tools/build_data.py tools/source/weeks.json data
"""
import sys, json, re, hashlib
from collections import Counter

SRC, OUT = sys.argv[1], sys.argv[2]
W = json.load(open(SRC))

WARN = []
def warn(*a):
    WARN.append(' '.join(str(x) for x in a))

def plain(s):
    s = re.sub(r'\*\*([^*]+)\*\*', r'\1', s)
    s = re.sub(r'\*([^*]+)\*', r'\1', s)
    return s.replace('*', '').strip()

def h6(*parts):
    return hashlib.sha1('|'.join(parts).encode()).hexdigest()[:7]

def norm_ans(s):
    s = plain(s).lower()
    s = re.sub(r'[‘’]', "'", s)
    s = re.sub(r'[“”"]', '', s)
    s = re.sub(r'[^a-z0-9\' \-]', ' ', s)
    s = re.sub(r'\s+', ' ', s).strip()
    return s

def split_list(s):
    """split 'a, b and c; d' style lists (outside parentheses)."""
    s = plain(s)
    out, depth, cur = [], 0, ''
    for ch in s:
        if ch == '(':
            depth += 1
        elif ch == ')':
            depth -= 1
        if depth == 0 and ch in ',;':
            out.append(cur); cur = ''
        else:
            cur += ch
    out.append(cur)
    res = []
    for x in out:
        x = x.strip().rstrip('.').strip()
        if not x:
            continue
        res.append(x)
    return res

def variants(ans):
    """accepted typed answers for a name like 'flashback (analepsis)' or 'the encounter'."""
    a = plain(ans).strip()
    v = {a}
    m = re.match(r'^(.*?)\s*\(([^)]+)\)\s*(.*)$', a)
    if m:
        v.add((m.group(1) + ' ' + m.group(3)).strip())
        inner = m.group(2)
        if not re.search(r'\b(mine|yours)\b', inner):
            v.add(inner.strip())
    for x in list(v):
        x2 = re.sub(r'^(the|a|an)\s+', '', x, flags=re.I)
        v.add(x2)
    return sorted(x for x in v if x)

# ---------------------------------------------------------------- source fixes
def fix_week(wk):
    out = []
    for b in wk['blocks']:
        x = b.get('x')
        if x is not None:
            if wk['id'] == 'kit-1' and (x.startswith('The kits for the weeks after this one')
                                         or x.startswith('Weeks 6 to 10 add a second ten verbs')
                                         or x.startswith('Weeks 11 to 20 build the twenty verbs')):
                continue
            if x.endswith('Cover the Means column to test yourself.v Y'):
                b = dict(b, x=x[:-3])
            if wk['id'] == 'lit-map' and x.startswith('Weeks 11 to 20 add ten more choices.'):
                b = dict(b, x=('Weeks 11 to 20 add ten more choices. Each tab places one master on these axes in its own card: '
                               'voice (Week 11), irony (Week 12), pattern (Week 13), feeling (Week 14), place (Week 15), '
                               'the strange (Week 16), rhythm (Week 17), the long form (Week 18), cast (Week 19), your style (Week 20).'))
            if x.strip() == '(2019).' and out and out[-1]['t'] == 'p':
                out[-1] = dict(out[-1], x=out[-1]['x'] + ' (2019).')
                continue
            b = dict(b, x=b['x'].replace('Moby- Dick', 'Moby-Dick'))
        if b['t'] == 'table':
            rows = [[c.replace('cto, toward', 'to, toward').replace('Moby- Dick', 'Moby-Dick') for c in r] for r in b['rows']]
            b = dict(b, rows=rows)
        out.append(b)
    wk['blocks'] = out
    return wk

# ---------------------------------------------------------------- card factory
class Week:
    def __init__(self, wk, track):
        self.id = wk['id']
        self.track = track
        self.title = wk['title']
        m = re.match(r'Week (\d+)(?: Kit)?: (.*)$', self.title)
        self.n = int(m.group(1)) if m else 0
        self.short = m.group(2) if m else self.title
        self.blocks = wk['blocks']
        self.cards = []
        self.drills = []
        self.models = []
        self.awake = []
        self.ids = set()

    def card(self, t, q, a='', **kw):
        base = self.id + '-' + t[0] + h6(t, plain(q), plain(a) if isinstance(a, str) else json.dumps(a), kw.get('sec', ''), kw.get('ask', ''))
        cid = base
        k = 2
        while cid in self.ids:
            cid = base + str(k); k += 1
        self.ids.add(cid)
        c = {'id': cid, 't': t, 'q': q}
        if a != '':
            c['a'] = a
        if 'acc' in kw and kw['acc']:
            seen, acc = set(), []
            for x in kw['acc']:
                k2 = x.strip().lower()
                if k2 and k2 not in seen:
                    seen.add(k2); acc.append(x.strip())
            kw['acc'] = acc
        if t == 'pick' and kw.get('opts') and a not in kw['opts']:
            kw['opts'] = list(kw['opts']) + [a]
        for key, val in kw.items():
            if val not in (None, '', [], {}):
                c[key] = val
        self.cards.append(c)
        return cid

PERSONAL = lambda h: bool(re.search(r'\byour\b|\bthe mother, so far\b', h, re.I))
REFERENCE = {'where to see it', 'where to hear it', 'who lives there', 'seen in', 'seen on', 'heard from', 'found in',
             'where you meet it', 'who says it so', 'usually from', 'from', 'built in', 'week'}
EXAMPLE = {'example', 'example (mine)', 'the same thought', 'what it sounds like', 'sentence', 'the moment', 'the memory',
           'the same evening', 'the outline'}

ASK = {
    'The teller': 'Which kind of teller?', 'How often': 'Which frequency?', 'Point of view': 'Which point of view?',
    'Kind of detail': 'Which kind of detail?', 'Kind of aside': 'Which kind of aside?', 'Irony': 'Which kind of irony?',
    'Way': 'Which way of showing a feeling?', 'Mark': 'Which mark?', 'Step': 'Which step?', 'Marker': 'Which marker?',
    'Size': 'Which size?', 'Speed': 'Which speed?', 'Shape': 'Which shape?', 'Kind': 'Which kind?', 'Mode': 'Which mode?',
    'Part': 'Which part?', 'Ending': 'Which ending?', 'Opening': 'Which opening?', 'Form': 'Which form?',
}
def ask_for(h0):
    return ASK.get(h0, 'Which ' + h0.lower() + '?')

# ---------------------------------------------------------------- curated concept cards
LIT_CONCEPTS = [
    ('lit-1', 'Your own page is the material for all twenty weeks', 'Why does the course keep your own page as the material for all twenty weeks?'),
    ('lit-1', 'The patron of the method is Raymond Queneau', 'Who is the patron of the method, and what did he do?'),
    ('lit-1', 'A scene is one stretch of continuous time', 'What is a scene, and what is everything else?'),
    ('lit-1', 'Neither is better. Summary covers years', 'Scene or summary: what does each do, and how does a story use them?'),
    ('lit-1', '"Show, don\'t tell" is half of this', 'What is wrong with "show, don\'t tell" on its own?'),
    ('lit-1', 'A want can be small.', 'How big must a want be? (Vonnegut)'),
    ('lit-1', 'Enter late and leave early', 'Enter late and leave early: what does it mean?'),
    ('lit-1', 'A beat is the smallest unit of a scene', 'What is a beat, and why do scenes feel static?'),
    ('lit-1', 'Write the answer in the order a body has it', 'In a beat, in what order does a body answer?'),
    ('lit-2', 'Point of view is four choices made at once', 'Point of view is four choices made at once. Which four?'),
    ('lit-2', 'Two more switches cross all nine', 'Which two switches cross all nine points of view?'),
    ('lit-2', 'Gérard Genette separated two questions', 'Which two questions did Genette separate, and why does it matter in a retrospective telling?'),
    ('lit-2', 'Hugh Kenner added a rule of thumb', 'What is the Uncle Charles Principle?'),
    ('lit-2', 'Inside any point of view the teller can stand nearer or farther', 'What is psychic distance?'),
    ('lit-2', 'Distance moves like a camera', 'How does psychic distance usually move, and what reads as a mistake?'),
    ('lit-2', 'A filter verb reports the act of perceiving', 'What is a filter verb?'),
    ('lit-2', 'Keep a filter when the perceiving is the event', 'When do you keep a filter verb, and when do you cut it?'),
    ('lit-3', 'A story makes four decisions about time', 'Time: which four decisions does a story make?'),
    ('lit-3', 'A flashback is three sentences of carpentry', 'What carpentry does a flashback need?'),
    ('lit-3', 'White space is the other bridge', 'What is the other bridge into the past?'),
    ('lit-4', 'A page of thought moves by hand-offs', 'How does a page of thought move?'),
    ('lit-4', 'Free indirect style gives a character', 'What is free indirect style?'),
    ('lit-4', 'The risk is doubt about who is judging', 'What is the risk of free indirect style, and why is it also the point?'),
    ('lit-5', 'A character reaches the reader through six channels', 'How does a character reach the reader?'),
    ('lit-5', 'E. M. Forster drew the flat and round', 'Flat and round: whose distinction, and what is the test for a round character?'),
    ('lit-5', 'A gesture is one small physical act', 'What is a gesture?'),
    ('lit-5', 'A gesture has three tests', 'What are the three tests of a gesture?'),
    ('lit-5', 'The best gestures are slightly wrong for the type', 'What makes the best gestures?'),
    ('lit-6', 'Direct speech is the slowest mode', 'Where do you spend direct speech?'),
    ('lit-6', 'Good dialogue has three layers', 'What are the three layers of good dialogue?'),
    ('lit-6', 'A tag says who spoke', 'What does a tag do, what does a beat of action do, and why "said"?'),
    ('lit-7', 'Description is three decisions', 'Description is three decisions. Which three?'),
    ('lit-7', 'Three details chosen well make a room', 'How many details make a room?'),
    ('lit-7', 'Lead with the exact and the wrong', 'Which details do you lead with?'),
    ('lit-7', 'The same room is a different room to a different mood', 'What is Gardner\'s barn exercise for?'),
    ('lit-7', 'T. S. Eliot\'s name for the result', 'What is the objective correlative?'),
    ('lit-7', 'A simile has three parts', 'What are the three parts of a simile?'),
    ('lit-8', 'Compound sentences set things side by side', 'Parataxis and hypotaxis: what does each do?'),
    ('lit-8', 'Cadence is how a sentence ends', 'What is cadence?'),
    ('lit-8', 'Copying by hand is the oldest training', 'Why copy by hand?'),
    ('lit-9', 'Shape is the path a story takes', 'What is shape?'),
    ('lit-9', 'E. M. Forster split the two', 'Story and plot: what is the difference?'),
    ('lit-9', 'Every shape has a turn', 'What is the turn?'),
    ('lit-9', 'White space is the turn\'s tool', 'What can white space do at the turn?'),
    ('lit-10', 'The first page makes promises', 'What do the first page and the last page do?'),
    ('lit-10', 'The first sentence sets five things at once', 'What does a first sentence set, and what does the last one do?'),
    ('lit-10', 'Revise from large to small', 'In what order do you revise, and what is the rule?'),
    ('lit-11', 'Voice is the sound of one particular person', 'What is voice?'),
    ('lit-11', 'An aside is the voice turning', 'What is an aside, and why is it the smallest unit of voice?'),
    ('lit-12', 'Irony is a gap between what is said', 'What is irony?'),
    ('lit-12', 'Wayne Booth called a narrator unreliable', 'When is a narrator unreliable (Booth)?'),
    ('lit-12', 'The risk of irony is the sneer', 'What is the risk of irony, and why is Chekhov the model?'),
    ('lit-12', 'Understatement says less than the case deserves', 'What is understatement?'),
    ('lit-12', 'There are three ways to build one', 'What are the three ways to build an understatement?'),
    ('lit-12', 'The rule: the bigger the event', 'What is the rule of understatement?'),
    ('lit-13', 'Three rules hold for all of them', 'What are the three rules of pattern?'),
    ('lit-13', 'And a theme is a question', 'What is a theme?'),
    ('lit-13', 'An echo is a phrase or image that comes back changed', 'What is an echo?'),
    ('lit-13', 'An echo should be felt before it is noticed', 'How visible should an echo be?'),
    ('lit-14', 'A reader feels what a character feels only when', 'When does a reader feel what a character feels?'),
    ('lit-14', 'Naming is not forbidden', 'When can you name a feeling?'),
    ('lit-14', 'Chekhov\'s advice to a young writer was to be colder', 'What was Chekhov\'s advice about pity?'),
    ('lit-14', 'A feeling becomes real on the page', 'When does a feeling become real on the page?'),
    ('lit-14', 'The recipe has three parts', 'What is the three-part recipe for an exact feeling?'),
    ('lit-15', 'Place is the part of a story', 'What is place?'),
    ('lit-15', 'Eudora Welty\'s essay', 'What does Welty\'s "Place in Fiction" argue?'),
    ('lit-15', 'A proper noun is a name with a capital letter', 'What does one proper noun do?'),
    ('lit-15', 'There are three rules. Name what a local', 'What are the three rules for proper nouns?'),
    ('lit-15', '"Everything that\'s expensive\'s expensive for a reason" is a sentence about class', 'What does money do in a story\'s world?'),
    ('lit-16', 'Freud named the uncanny', 'What is the uncanny?'),
    ('lit-16', 'The strange enters a story best', 'How does the strange enter a story best?'),
    ('lit-16', 'The rule: put the wonder in the fact', 'What is the rule of the flat statement?'),
    ('lit-17', 'Rhythm is what sentences do in a row', 'What is rhythm?'),
    ('lit-17', 'The first is a comma splice', 'When is a comma splice a tool in fiction?'),
    ('lit-17', 'Choose the mark by the relation you mean', 'How do you choose a punctuation mark?'),
    ('lit-18', 'A long work is not a long story', 'What makes a long work different from a long story?'),
    ('lit-18', 'The middle is where long works fail', 'Where do long works fail, and what is the cure?'),
    ('lit-18', 'A chapter is a unit of attention', 'What is a chapter?'),
    ('lit-18', 'Use hooks sparingly', 'Why use chapter hooks sparingly?'),
    ('lit-19', 'In a long work people are a system', 'How do people work in a long work?'),
    ('lit-19', 'Two people can stay in balance forever', 'Why does a triangle drive a cast?'),
    ('lit-19', 'Blocking is a stage word', 'What is blocking?'),
    ('lit-20', 'A style is the sum of a writer', 'What is a style?'),
    ('lit-20', 'A rule you set yourself can make a style faster', 'What can a constraint do for a style?'),
    ('lit-20', 'A signature is a move a reader comes to recognize', 'Signature or tic: what is the difference?'),
]
KIT_CONCEPTS = [
    ('kit-1', 'A root is a tool for choosing a word', 'What is a root for, and what is it never?', 'sentence'),
    ('kit-1', 'A Latin prefix reshapes its last letter', 'Why does ad- turn up as ac-, af-, at- and plain a-?', 'para'),
    ('kit-1', 'Two traps.', 'What are the two prefix traps?', 'para'),
    ('kit-1', 'All ten are things a hand or body does', 'What do the first ten verbs have in common?', 'para'),
    ('kit-1', 'Romans once paid by weighing out metal', 'Why are hang, weigh and pay one verb?', 'para'),
    ('kit-1', 'Verse turns back at the end of each line', 'What do the words verse and prose say?', 'para'),
    ('kit-1', 'The verb borrowed its second stem from another verb', 'Why does each fer- word have a lat- twin?', 'para'),
    ('kit-1', 'The endings tell you how the light behaves', 'Which endings mark an unsteady light, and what do they mean?', 'para'),
    ('kit-2', 'English tends to sort hard sounds by their first letters', 'What do cl- and cr- sort?', 'sentence'),
    ('kit-2', 'The vowel tells you the size', 'What does the vowel tell you about a sound word?', 'para'),
    ('kit-2', 'The endings -le and -er mean repetition here too', 'What do -le and -er do in sound words?', 'para'),
    ('kit-3', 'Three English families sort movement by its feel', 'How do fl-, sl- and sw- sort movement?', 'para'),
    ('kit-3', 'A fourth family, tr-', 'Which family is for going on foot?', 'para'),
    ('kit-4', 'Turn has an English family in wr-', 'What is the wr- family?', 'para'),
    ('kit-4', 'A second, smaller family comes from two', 'Which family comes from "two"?', 'para'),
    ('kit-5', 'A dozen English words in sn-', 'Where do the sn- words happen, and where does smell borrow its words from?', 'para'),
    ('kit-5', 'A smell also moves, and its verb says how', 'Which verbs say how a smell moves?', 'para'),
    ('kit-6', 'English keeps its contact verbs in three sound families', 'What are the three contact families?', 'para'),
    ('kit-7', 'The throat\'s own sound is g.', 'What is the throat\'s own sound?', 'para'),
    ('kit-7', 'Latin had one verb, sapere', 'What links taste and wisdom in Latin?', 'para'),
    ('kit-8', 'English sorts falling water by the size of the drop', 'How does English sort falling water?', 'para'),
    ('kit-9', 'English sorts speech by where the sound is made', 'How do m-, gr- and wh- sort speech?', 'para'),
    ('kit-10', 'English keeps its words for firmness under st-', 'What does st- hold?', 'para'),
    ('kit-10', 'Latin cubare, with its compound form -cumbere', 'What does cubare, -cumbere give?', 'para'),
    ('kit-11', 'Through, thorough, thrill and nostril are relatives', 'What links through, thorough, thrill and nostril?', 'para'),
    ('kit-12', 'English keeps its quick, light, low movements under one sound', 'What does sk-/sc- hold?', 'para'),
    ('kit-13', 'English gives its abrupt movements a j', 'Why do abrupt movements start with j?', 'para'),
    ('kit-14', 'English stretches its long, narrow, pulled things under str-', 'What does str- hold?', 'para'),
    ('kit-16', 'English keeps its knobby, knotted, compact things under kn-', 'What does kn- hold?', 'para'),
    ('kit-17', 'Week 2 gave cl- to hard sounds', 'What is the second cl- family?', 'para'),
    ('kit-17', 'Cleave is two verbs with one spelling', 'What are the two verbs spelled cleave?', 'para'),
    ('kit-17', 'Breath has its own sound in English: bl-', 'Which sound belongs to breath?', 'para'),
    ('kit-18', 'The sm- words are the dirty ones', 'What are the sm- words?', 'para'),
    ('kit-19', 'Single movements have their own words', 'Name the words for single movements of the body.', 'para'),
    ('kit-19', 'Shake, shiver, shudder, shimmy, shift, shuffle and shrug all begin alike', 'What do the sh- words share?', 'para'),
    ('kit-20', 'To reveal is to draw back a veil', 'What is inside the word reveal?', 'para'),
]

def find_para(wk, needle):
    for b in wk.blocks:
        if b['t'] in ('p', 'li') and needle in b['x']:
            return b['x']
    return None

def sentence_of(text, needle):
    i = text.find(needle)
    start = max(text.rfind('. ', 0, i) + 2 if text.rfind('. ', 0, i) >= 0 else 0, 0)
    end = text.find('. ', i)
    end = len(text) if end < 0 else end + 1
    return text[start:end].strip()

# ---------------------------------------------------------------- lit builder
DRILL_TITLES = {
    'lit-1-d5': 'Take apart the Hemingway',
    'lit-2-d5': 'Distance in "The Dead"',
    'lit-3-d1': 'The bus, three sizes',
    'lit-3-d6': 'Speed in "Bullet in the Brain"',
    'lit-4-d6': 'Take apart the Emma chapter',
    'lit-6-d6': 'Annotate the Hemingway',
    'lit-9-d6': 'Reverse-outline two models',
}
MASTERS = ['Nabokov', 'Chekhov', 'Joyce', 'Tolstoy', 'Faulkner', 'Kafka', 'Woolf', 'Flaubert', 'Austen']

def build_lit(wk):
    sec = sub = ''
    sec_first_p = {}
    tables = [b for b in wk.blocks if b['t'] == 'table']
    # first pass: remember first paragraph of each h2 section (joint definitions)
    cur = ''
    for b in wk.blocks:
        if b['t'] == 'h2':
            cur = b['x']
        elif b['t'] == 'p' and cur and cur not in sec_first_p:
            sec_first_p[cur] = b['x']
    speed_names = []
    shape_names = []
    for b in wk.blocks:
        if b['t'] == 'table' and b['rows'][0][0] == 'Speed' and len(b['rows'][0]) == 3:
            speed_names = [r[0] for r in b['rows'][1:]]
        if b['t'] == 'table' and b['rows'][0][:2] == ['Shape', 'How it moves']:
            shape_names = [r[0] for r in b['rows'][1:]]
    if wk.id == 'lit-9' and not shape_names:
        warn('no shapes')
    master = ''
    in_drills = False
    prev = None
    ti = 0
    for bi, b in enumerate(wk.blocks):
        t = b['t']
        if t == 'h2':
            sec, sub = b['x'], ''
            in_drills = sec.startswith('Drills and pages due')
            m = re.match(r'The master: (\w+)', sec)
            if m:
                master = m.group(1)
            prev = b; continue
        if t == 'h3':
            sub = b['x']; prev = b; continue
        where = sec + (' · ' + sub if sub else '')
        if t == 'li' and in_drills:
            m = re.match(r'^(\d+)\.\s*(.*)$', b['x'])
            text = m.group(2) if m else b['x']
            tm = re.match(r'^([^.]{2,40})\.\s+(.*)$', text)
            title = tm.group(1) if tm else ''
            did = wk.id + '-d' + (m.group(1) if m else str(len(wk.drills) + 1))
            title = title or DRILL_TITLES.get(did, ' '.join(text.split()[:4]))
            wk.drills.append({'id': did, 'kind': 'drill',
                              'title': title, 'text': text})
        if t == 'p' and b['x'].startswith('**Pages due:**'):
            wk.drills.append({'id': wk.id + '-due', 'kind': 'due', 'title': 'Pages due',
                              'text': b['x'].replace('**Pages due:**', '').strip()})
        if t == 'quote' and prev is not None and prev['t'] == 'p' and re.search(r'in (his|her) manner', prev['x']) and master:
            wk.card('pick', b['x'], master, ask='Whose manner is this pastiche in?', opts=MASTERS, sec=where, tag='master')
        if t == 'li' and sub in ('Ten tests', 'Six rules', 'How to take a scene apart'):
            pass  # handled as list cards below
        if t == 'table':
            b['tid'] = 'T%d' % ti; ti += 1
            lit_table(wk, b, where, sec, sub, master, sec_first_p.get(sec, ''), speed_names, shape_names)
        prev = b
    # list cards
    for name, ask in (('Ten tests', 'Recall the ten tests for revision.'), ('Six rules', 'Recall the six rules for the strange.'),
                      ('How to take a scene apart', 'Recall the five steps for taking a scene apart.')):
        items, on = [], False
        for b in wk.blocks:
            if b['t'] in ('h2', 'h3'):
                on = (b['x'] == name)
                continue
            if on and b['t'] == 'li':
                items.append(re.sub(r'^\d+\.\s*', '', b['x']))
        if items:
            wk.card('list', ask, '', items=items, sec=name, tag='list')
            if name == 'Ten tests':
                wk.drills.append({'id': wk.id + '-tests', 'kind': 'tests', 'title': 'Ten tests', 'text': 'Run the ten tests on your story.', 'items': items})
    if wk.id == 'lit-20':
        tests = [x for x in (find_para(wk, 'Test 11:'), find_para(wk, 'Test 12:')) if x]
        wk.drills.append({'id': wk.id + '-tests', 'kind': 'tests', 'title': 'Twelve tests',
                          'text': 'Run week 10\'s ten tests first. Then add two.', 'items': tests})
    EXTRA = {
        'lit-10': [('Take your finished story into one new mode', 'drill', 'One new mode'),
                   ('A 3,000-word story holds about six movements', 'drill', 'The plan in proportion')],
        'lit-20': [('This is my reading of the page you pasted. Correct it', 'drill', 'Your style card'),
                   ('You have taken one move from each master', 'drill', 'Nine masters, one move each'),
                   ('A rule you set yourself can make a style faster', 'drill', 'A constraint'),
                   ('Choose three of your five to keep', 'drill', 'Three signatures'),
                   ('The pages due are one long story', 'due', 'Pages due'),
                   ('Keep a commonplace book', 'drill', 'A commonplace book')],
    }
    for needle, kind, title in EXTRA.get(wk.id, []):
        p = find_para(wk, needle)
        if not p:
            warn('extra drill not found', wk.id, needle); continue
        if needle.startswith('A rule you set'):
            p = p + ' ' + (find_para(wk, 'A constraint is a tool for a draft') or '')
        wk.drills.append({'id': wk.id + ('-due' if kind == 'due' else '-x' + h6(needle)), 'kind': kind, 'title': title, 'text': p})
    for wid, needle, q in LIT_CONCEPTS:
        if wid != wk.id:
            continue
        p = find_para(wk, needle)
        if not p:
            warn('concept not found', wid, needle); continue
        wk.card('self', q, p, sec='Concepts', tag='concept')

def cols(h):
    hl = [x.lower() for x in h]
    prompt, reveal, ex = [], [], None
    for i, x in enumerate(hl):
        if i == 0:
            continue
        if x in EXAMPLE and ex is None:
            ex = i
            continue
        if PERSONAL(h[i]) or x in REFERENCE:
            reveal.append(i)
        else:
            prompt.append(i)
    return prompt, reveal, ex

def lit_table(wk, b, where, sec, sub, master, principle, speed_names, shape_names):
    rows = b['rows']
    h = rows[0]
    body = rows[1:]
    sig = ' | '.join(h)
    names = [r[0] for r in body]
    b['cover'] = []

    def more(r, idxs):
        return '\n'.join('%s: %s' % (h[i], r[i]) for i in idxs)

    if h[0] == 'Model':
        for r in body:
            wk.models.append({'id': wk.id + '-m' + h6(r[0]), 'model': r[0], 'shows': r[1] if len(r) > 2 else '',
                              'showsLabel': h[1] if len(h) > 2 else '', 'todo': r[-1]})
        return
    if h[0] == 'Week' and h[1] == 'The choice':
        for r in body:
            n = r[0]
            wk.card('type', 'Week %s of the fiction course: which construction choice?' % n, r[1], acc=variants(r[1]),
                    more='Every way to make it: %s\nThe joint: %s' % (r[2], r[3]), sec='The course at a glance', tag='map', g='wk' + n)
            wk.card('type', 'Week %s (%s): what is the sentence-level joint?' % (n, r[1]), r[3], acc=variants(r[3]),
                    sec='The course at a glance', tag='map', g='wk' + n)
            if 'The master' in h:
                mi = h.index('The master')
                wk.card('type', 'Week %s (%s): whose master\'s card?' % (n, r[1]), r[mi], acc=variants(r[mi]),
                        sec='The course at a glance', tag='map', g='wk' + n)
        b['cover'] = [1, 3]
        return
    if sig in ('Filtered | Unfiltered', 'Overstated | Understated', 'Stock | Exact (mine)', 'Generic | Named',
               'Announced | Flat (mine)', 'Weak | Why | Stronger (mine)', 'First time | When it returns | What the change does'):
        for r in body:
            if sig.startswith('Weak'):
                wk.card('rewrite', r[0], r[2], hint='Why it is weak: ' + r[1], principle=principle, sec=where, tag='rewrite',
                        ask='Rewrite it stronger.')
            elif sig.startswith('First time'):
                wk.card('rewrite', r[0], r[1], more='What the change does: ' + r[2], principle=principle, sec=where, tag='rewrite',
                        ask='Write its return: bring it back changed.')
            else:
                verb = {'Filtered': 'Cut the filter.', 'Overstated': 'Understate it.', 'Stock': 'Make it exact: one place in the body, one verb.',
                        'Generic': 'Name it as a local would.', 'Announced': 'State it flat.'}[h[0]]
                wk.card('rewrite', r[0], r[1], principle=principle, sec=where, tag='rewrite', ask=verb)
        b['cover'] = [len(h) - 1] if not sig.startswith('First') else [1]
        return
    if sig == 'Step | The page gives | Example':
        for r in body:
            g = 'dist' + r[0]
            wk.card('type', 'Psychic distance: the page gives %s.' % r[1], 'step ' + r[0], acc=[r[0], 'step ' + r[0]],
                    ask='Which step (1 = farthest, 5 = closest)?', more='Example: ' + r[2], sec=where, tag='term', g=g)
            wk.card('pick', r[2], 'step ' + r[0], opts=['step ' + x[0] for x in body], ask='Which step of psychic distance?',
                    more='The page gives ' + r[1], sec=where, tag='classify', g=g)
        wk.card('order', 'Order these sentences from the farthest psychic distance to the closest.', '',
                items=[r[2] for r in body], sec=where, tag='scale')
        b['cover'] = [0]
        return
    if sig == 'Pass | The level | The question | From':
        for r in body:
            wk.card('self', 'Revision pass %s: which level, and what question?' % r[0], '%s: %s' % (r[1], r[2]),
                    more='From ' + r[3], sec=where, tag='concept')
        wk.card('order', 'Order the five revision passes, from large to small.', '', items=[r[1] for r in body], sec=where, tag='scale')
        b['cover'] = [1, 2]
        return
    SELF = {
        'The line | What is meant': ('What is meant?', 0, [1], []),
        'Rule | Why': ('Why?', 0, [1], []),
        'Rule of thumb | Reason': ('Why?', 0, [1], []),
        'Constraint | What it forces': ('What does it force?', 0, [1], []),
        'Rule | The test': ('The test?', 0, [1], []),
        'Every | Do': ('What do you do?', 0, [1], []),
        'Difference | The test': ('The test?', 0, [1], []),
        'Shape | Where the turn sits': ('Where does the turn sit?', 0, [1], []),
        'Version | Ends on | Effect': ('What does it end on, and with what effect?', 0, [1, 2], []),
        'Master | Where to copy from | What to hear': ('Where do you copy from, and what do you listen for?', 0, [1, 2], []),
        'Master | Week | The move': ('Which one move do you take from this master?', 0, [2], [1]),
        'Axis | His habit': ('', 0, [1], []),
        'Axis | Her habit': ('', 0, [1], []),
        'Axis | The options | Week': ('Name the options.', 0, [1], [2]),
        'Book | Use it for': ('', 1, [0], []),
    }
    if sig in SELF:
        ask, qi, ai, mi = SELF[sig]
        for r in body:
            q = r[qi]
            a = ' — '.join(r[i] for i in ai) if len(ai) > 1 else r[ai[0]]
            tag = 'self'
            if sig.startswith('Axis | H'):
                q = '%s on %s' % (master, r[0])
                ask = 'What is %s\'s habit?' % master
                tag = 'master'
            elif sig.startswith('Axis | The options'):
                q = 'The axis: %s' % r[0]
                tag = 'map'
            elif sig.startswith('Book'):
                q = 'Which craft book do you use for: %s?' % r[1]
                tag = 'shelf'
            elif sig.startswith('Master | Week'):
                q = '%s (week %s)' % (r[0], r[1])
                tag = 'master'
            elif sig.startswith('Master | Where'):
                tag = 'master'
                wk.models.append({'id': wk.id + '-c' + h6(r[0]), 'model': r[0], 'shows': r[2], 'showsLabel': 'What to hear',
                                  'todo': 'Copy one paragraph by hand from ' + r[1] + ', then write a paragraph of your own page in that manner.'})
            elif sig.startswith('Constraint'):
                q = 'Constraint: ' + r[0]
            elif sig.startswith('Every'):
                q = 'After the course, every %s' % r[0]
            elif sig.startswith('Difference'):
                q = 'Telling a cast apart by %s' % r[0]
            elif sig.startswith('Shape | Where'):
                q = 'The turn in ' + r[0]
            elif sig.startswith('Rule | The test'):
                q = 'Signature rule: ' + r[0]
            wk.card('self', q, a, ask=ask, more='\n'.join('%s: %s' % (h[i], r[i]) for i in mi), sec=where, tag=tag)
        b['cover'] = ai if qi == 0 else [qi]
        return
    if sig == 'The join | What it claims':
        for r in body:
            wk.card('pick', r[1], r[0], opts=names, ask='Which join makes this claim?', sec=where, tag='classify')
        b['cover'] = [1]
        return
    REF = ('Part | Words | What it must do | Built in', 'Movement | Words | What it must do | From', 'Yours | What it sets or settles',
           'Axis | Your habit now | Decide', 'The move | Your example | What it does | Its risk', 'Axis | Your page now', 'Story | Take it apart for')
    if sig in REF:
        if sig == 'Story | Take it apart for':
            for r in body:
                wk.models.append({'id': wk.id + '-s' + h6(r[0]), 'model': r[0], 'shows': '', 'showsLabel': '', 'todo': 'Take it apart for ' + r[1]})
        return
    # generic term / classify tables
    prompt, reveal, ex = cols(h)
    pool = names
    if sig == 'Speed | The same evening' and speed_names:
        pool = speed_names
    if sig == 'Shape | The outline' and shape_names:
        pool = shape_names
    if prompt:
        for r in body:
            q = '\n'.join(('%s: %s' % (h[i], r[i])) if len(prompt) > 1 else r[i] for i in prompt)
            rv = reveal + ([ex] if ex is not None else [])
            wk.card('type', q, r[0], acc=variants(r[0]), ask=ask_for(h[0]),
                    qlabel=h[prompt[0]] if len(prompt) == 1 else '', more=more(r, rv), sec=where, tag='term', g=h6(wk.id, sig, r[0]))
    if ex is not None:
        for r in body:
            wk.card('pick', r[ex], r[0], opts=pool, ask=ask_for(h[0]).rstrip('?') + ' is this?',
                    more=more(r, prompt + reveal), sec=where, tag='classify', g=h6(wk.id, sig, r[0]))
    if not prompt and ex is None:
        warn('unhandled lit table', wk.id, sig)
    b['cover'] = [0]
    if sig in ('Material | What it is | Its signal on the page | A page of nothing else reads as',
               'Part | The question it answers | On your page now', 'Kind | What drives it | Where to see it',
               'Engine | The reader asks | It runs on', 'Component | The question | Your page now'):
        label = {'Material': 'the five materials of fiction', 'Part': 'the five parts of a scene', 'Kind': 'the eight kinds of scene',
                 'Engine': 'the four engines of tension', 'Component': 'the six components of voice'}[h[0]]
        wk.card('list', 'Name ' + label + '.', '', items=names, sec=where, tag='list')

# ---------------------------------------------------------------- kit builder
ORDER_HINTS = {
    ('kit-3', 'How they walk | Word'): 'from least energy to most',
    ('kit-7', 'How it eats | Word'): 'from least greedy to most',
    ('kit-7', 'How it drinks | Word'): 'from least greedy to most',
    ('kit-10', 'How the body is | Word'): 'from upright to flat',
    ('kit-19', 'What the body does | Word | Usually from'): 'from the slightest movement to the most violent',
}
WORD_HEADS = ('Word', 'Name', 'Words')

def kit_family_head(x):
    m = re.match(r'^(\d+)\.\s+(.+?),\s+(.+?):\s+(.+)$', x)
    if not m:
        return None
    return {'n': int(m.group(1)), 'latin': m.group(2), 'stem': m.group(3), 'meaning': m.group(4)}

def build_kit(wk):
    sec = sub = label = ''
    fam = None
    families = []
    ti = 0
    neighbors = False
    for bi, b in enumerate(wk.blocks):
        t = b['t']
        if t == 'h2':
            sec, sub, label = b['x'], '', ''
            neighbors = False
            if not re.match(r'^(\d+)\.', sec):
                fam = None if not sec.startswith('Verbs') and not sec.startswith('The first ten verbs') else fam
            continue
        if t == 'h3':
            sub, label = b['x'], ''
            f = kit_family_head(b['x'])
            if f:
                fam = dict(f, words=[], standing='', worn='', cousins=[], false='', awake='', notes=[])
                families.append(fam)
            continue
        where = sec + (' · ' + sub if sub else '') + (' · ' + label if label else '')
        if t == 'p':
            x = b['x']
            if re.match(r'^[A-Z][^.:]{2,60}:$', x):
                label = x[:-1]
                if label == 'Five neighbors worth separating':
                    neighbors = True
                continue
            if neighbors:
                m = re.match(r'^([a-z]+): (.+)$', x)
                if m:
                    wk.card('type', m.group(2), m.group(1), acc=[m.group(1)], ask='Which word?', sec=sec + ' · Five neighbors', tag='vocab')
                    continue
                neighbors = False
            m = re.match(r'^From (.+?) to (.+?): (.+)$', x)
            if m:
                items = split_list(m.group(3))
                wk.card('order', 'Order from %s to %s.' % (m.group(1), m.group(2)), '', items=items, sec=where, tag='scale')
            if x.startswith('Drill:') or x.startswith('Awake drill:'):
                kind = 'awake' if x.startswith('Awake drill:') else 'drill'
                body = x.split(':', 1)[1].strip()
                wk.drills.append({'id': wk.id + '-d' + h6(x), 'kind': kind, 'title': ('Awake: ' if kind == 'awake' else '') + plain(sec),
                                  'text': body[:1].upper() + body[1:], 'sec': sec})
            if 'write your own for three words in each family' in x:
                wk.drills.append({'id': wk.id + '-dawake', 'kind': 'awake', 'title': 'Awake sentences',
                                  'text': 'Each family ends with one sentence where the image is awake; write your own for three words in each family.', 'sec': sec})
            if fam is not None:
                if x.startswith('Standing alone:'):
                    fam['standing'] = x.split(':', 1)[1].strip()
                elif x.startswith('Worn down:'):
                    fam['worn'] = x.split(':', 1)[1].strip()
                elif re.match(r'^(English cousins|Greek cousins?|Cousins?|Sister verb|Sister words|Same root|A sister verb|Greek cousin)\b', x):
                    fam['cousins'].append(x)
                elif x.startswith('False friend'):
                    fam['false'] = x.split(':', 1)[1].strip()
                elif x.startswith('Awake:'):
                    fam['awake'] = x.split(':', 1)[1].strip()
            if x.startswith('Awake:'):
                wk.awake.append({'id': wk.id + '-a' + h6(x), 'verb': (fam['latin'] + ', ' + fam['stem'] + ': ' + fam['meaning']) if fam else sec,
                                 'text': x.split(':', 1)[1].strip()})
            continue
        if t == 'table':
            b['tid'] = 'T%d' % ti; ti += 1
            kit_table(wk, b, where, sec, sub, label, fam)
    # family cards
    for f in families:
        head = '%s, %s: %s' % (f['latin'], f['stem'], f['meaning'])
        allwords = f['words'][:]
        extra = []
        if f['standing']:
            extra.append('Standing alone: ' + f['standing'])
        if f['worn']:
            extra.append('Worn down: ' + f['worn'])
        extra += f['cousins']
        wk.card('list', 'The family of %s, %s (%s): produce as many words as you can.' % (f['latin'], f['stem'], f['meaning']), '',
                items=allwords, more='\n'.join(extra), sec='Verb %d · %s' % (f['n'], head), tag='family')
        if f['worn']:
            words = []
            for part in split_list(re.sub(r'\([^)]*\)', '', f['worn'])):
                part = re.sub(r'\s+', ' ', part).strip()
                for w2 in re.split(r'\s+and\s+|,\s*', part):
                    w2 = re.sub(r'^(and|so)\s+', '', w2).strip(' .;:')
                    w2 = re.sub(r',?\s*which.*$', '', w2)
                    if w2 and len(w2) < 30:
                        words.append(w2)
            meaning_words = [x for x in re.split(r'[,;]\s*|\s+', f['meaning'].replace('to ', '')) if len(x) > 2]
            wk.card('type', 'Worn down: %s.' % ', '.join(words), head, ask='Which Latin verb is worn down inside these words?',
                    acc=[f['latin'], f['stem'].rstrip('-')] + meaning_words, more='Worn down: ' + f['worn'],
                    sec='Verb %d · %s' % (f['n'], head), tag='hidden')
        if f['false']:
            wk.card('self', 'Which look-alikes are not in the family of %s, %s (%s), and where do they come from?' % (f['latin'], f['stem'], f['meaning']),
                    f['false'], sec='Verb %d · %s' % (f['n'], head), tag='false')
    for wid, needle, q, mode in KIT_CONCEPTS:
        if wid != wk.id:
            continue
        p = find_para(wk, needle)
        if not p:
            warn('kit concept not found', wid, needle); continue
        wk.card('self', q, sentence_of(p, needle) if mode == 'sentence' else p, sec='Principles', tag='concept')
    wk.families = [{'latin': f['latin'], 'stem': f['stem'], 'meaning': f['meaning'], 'n': f['n'], 'awake': f['awake'], 'words': f['words']} for f in families]

def kit_table(wk, b, where, sec, sub, label, fam):
    rows = b['rows']
    h = rows[0]
    body = rows[1:]
    sig = ' | '.join(h)
    b['cover'] = []
    if sig == 'Prefix and disguises | Means | In plain sight | In hiding':
        for r in body:
            m = re.match(r'^\*\*(.+?)\*\*\s*(?:\((.*)\))?$', r[0])
            pre = m.group(1) if m else plain(r[0])
            dis = m.group(2) if m and m.group(2) else ''
            g = 'pre' + pre + h6(r[1])
            means = [x for x in split_list(r[1])]
            meanacc = [re.sub(r'\s*\(.*\)$', '', x) for x in means]
            wk.card('type', pre, r[1], acc=meanacc + [r[1]], ask='What does this prefix mean?',
                    more=('Disguises: ' + dis) if dis else '', sec=where, tag='prefix', g=g)
            wk.card('type', r[1], pre, acc=[pre, pre.rstrip('-')], ask='Which Latin prefix means this?',
                    more=('Disguises: ' + dis) if dis else '', sec=where, tag='prefix', g=g)
            ws = [re.sub(r'\s*\(.*?\)', '', x).strip() for x in split_list(r[2])]
            wk.card('self', 'Decode these %s words, word by word: %s' % (pre, ' · '.join(ws)), r[2], ask='What does each literally say?',
                    sec=where, tag='prefix', g=g)
            hid = r[3]
            hw = re.sub(r'\s*\(.*?\)', '', hid)
            hw = re.sub(r'\s*\(.*$', '', hw)
            wk.card('type', 'Which prefix is hiding in: ' + ' · '.join(x.strip() for x in split_list(hw)) + '?', pre,
                    acc=[pre, pre.rstrip('-')] + ([d.strip() for d in dis.split(',')] if dis else []), ask='Name the prefix in hiding.',
                    more=hid, sec=where, tag='hidden', g=g)
        b['cover'] = [1]
        return
    if sig == 'Literal reading | Word':
        ctx = ('%s, %s: %s' % (fam['latin'], fam['stem'], fam['meaning'])) if (fam and sub and kit_family_head(sub)) else sec
        for r in body:
            words = split_list(r[1])
            if fam and sub and kit_family_head(sub):
                fam['words'].append('%s (%s)' % (r[1], r[0]))
            wk.card('type', r[0], r[1], acc=words + [r[1]], ask='Which word?', ctx=ctx, sec=where, tag='vocab', g=h6(wk.id, r[1]))
        b['cover'] = [1]
        return
    if sig == 'Word | Sentence | Source | What it does':
        for r in body:
            m = re.search(r'\*\*([^*]+)\*\*', r[1])
            form = m.group(1) if m else r[0]
            blank = re.sub(r'\*\*[^*]+\*\*', '[[blank]]', r[1], count=1)
            ctx = ('%s, %s: %s' % (fam['latin'], fam['stem'], fam['meaning'])) if (fam and kit_family_head(sub or '')) else sec
            wk.card('cloze', blank, form, acc=sorted({form, r[0]}), src=r[2], ctx=ctx, more=r[3], sec=where, tag='books')
        b['cover'] = []
        return
    if sig == 'Smaller, higher | Bigger, lower':
        for r in body:
            wk.card('type', r[0], r[1], acc=split_list(r[1]) + [r[1]], ask='The bigger, lower sound?', sec=where, tag='vocab', g=h6('sz', r[0]))
            wk.card('type', r[1], r[0], acc=[r[0]], ask='The smaller, higher sound?', sec=where, tag='vocab', g=h6('sz', r[0]))
        b['cover'] = [1]
        return
    if sig.startswith('How the light behaves') or sig.startswith('How the sound behaves'):
        cats = [r[0] for r in body]
        what = 'light' if 'light' in sig else 'sound'
        for r in body:
            for wd in split_list(r[1]):
                wk.card('pick', wd, r[0], opts=cats, ask='How does the %s behave?' % what, more='%s: %s' % (r[0], r[1]), sec=where, tag='classify')
        b['cover'] = [0]
        return
    if sig == 'Force | Name | What you see on land':
        for r in body:
            wk.card('type', r[2], r[1], acc=[r[1]], ask='Which wind, by its Beaufort name?', more='Force ' + r[0], sec=where, tag='vocab')
        wk.card('order', 'Order the Beaufort names from calm to hurricane.', '', items=[r[1] for r in body], sec=where, tag='scale')
        b['cover'] = [1]
        return
    if sig == 'Verb | Meaning | Starter words':
        for r in body:
            latin = r[0].split(',')[0].strip()
            mean = [x.replace('to ', '', 1).strip() for x in split_list(r[1])]
            g = h6('vm', latin)
            wk.card('type', r[0], r[1], acc=mean + [r[1]], ask='What does the verb mean?', more='Starter words: ' + r[2], sec=where, tag='verb', g=g)
            wk.card('type', r[1], r[0], acc=[latin, r[0].split(',')[1].strip().rstrip('-')], ask='Which Latin verb?', more='Starter words: ' + r[2],
                    sec=where, tag='verb', g=g)
        b['cover'] = [1]
        return
    if sig == 'What you have | Count':
        return
    if len(h) == 2 and (re.search(r' to ', h[1]) or h[1] == 'The verbs'):
        # scale rows
        lohi = h[1]
        for r in body:
            items = split_list(r[1])
            ordered = bool(re.search(r' to ', h[1])) or bool(re.search(r' to ', r[0]))
            if ordered and len(items) >= 3:
                if re.search(r' to ', r[0]):
                    q = 'Order: %s.' % r[0]
                else:
                    q = 'Order %s: %s.' % (lohi.lower(), r[0])
                wk.card('order', q, '', items=items, sec=where, tag='scale')
            else:
                wk.card('list', 'Name the verbs for %s.' % r[0], '', items=items, sec=where, tag='list')
        b['cover'] = [1]
        return
    # meaning -> word tables
    wi = None
    for i, x in enumerate(h):
        if x in WORD_HEADS and i > 0:
            wi = i
    if wi is not None:
        hint_cols = [i for i in range(len(h)) if i not in (0, wi)]
        kind = ''
        for r in body:
            if h[0] == 'Kind':
                kind = r[0] or kind
                q = r[1]
                ctx = '%s look' % kind
                hint = ''
            else:
                q = r[0]
                ctx = ''
                hint = ' · '.join(r[i] for i in hint_cols if i != 0)
            ctxt = ctx or (sub if sub else '') or label
            wk.card('type', q, r[wi], acc=split_list(r[wi]) + [r[wi]], ask='Which word?' if h[wi] != 'Name' else 'Which name?',
                    hint=hint, hintLabel=' · '.join(h[i] for i in hint_cols) if hint else '', ctx=ctxt, sec=where,
                    tag='name' if h[wi] == 'Name' else 'vocab', g=h6(wk.id, r[wi]))
        order_hint = ORDER_HINTS.get((wk.id, sig))
        if order_hint:
            wk.card('order', 'Order these %s.' % order_hint, '', items=[r[wi] for r in body], sec=where, tag='scale')
        if wk.id == 'kit-10' and sig == 'What the eye finds | Word':
            wk.card('order', 'Order these words for dimness from a little light to none.', '', items=[r[wi] for r in body[:6]], sec=where, tag='scale')
        b['cover'] = [wi]
        return
    warn('unhandled kit table', wk.id, sig)

# ---------------------------------------------------------------- run
def strip_title(title):
    return title

def week_json(wk):
    blocks = []
    for b in wk.blocks:
        nb = {'t': b['t']}
        if 'x' in b:
            nb['x'] = b['x']
        if b['t'] == 'table':
            nb['rows'] = b['rows']
            if b.get('cover'):
                nb['cover'] = b['cover']
            if b.get('tid'):
                nb['id'] = b['tid']
        blocks.append(nb)
    out = {'id': wk.id, 'track': wk.track, 'n': wk.n, 'title': wk.short, 'full': wk.title, 'blocks': blocks,
           'cards': wk.cards, 'drills': wk.drills}
    if wk.models:
        out['models'] = wk.models
    if wk.awake:
        out['awake'] = wk.awake
    if getattr(wk, 'families', None):
        out['families'] = wk.families
    return out

result = {}
for track in ('lit', 'kit'):
    weeks = []
    for raw in W[track]:
        wk = Week(fix_week(dict(raw)), track)
        (build_lit if track == 'lit' else build_kit)(wk)
        weeks.append(wk)
    result[track] = weeks

import os
os.makedirs(OUT, exist_ok=True)
summary = Counter()
for track, weeks in result.items():
    data = {'track': track,
            'title': 'Literary Fiction: Weeks 1 to 20 and the Map' if track == 'lit' else 'Vocabulary Kit: Weeks 1 to 20',
            'weeks': [week_json(w) for w in weeks]}
    s = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
    open(os.path.join(OUT, track + '.json'), 'w').write(s)
    print(track, 'bytes', len(s))
    for w in weeks:
        c = Counter(x['t'] for x in w.cards)
        tags = Counter(x.get('tag') for x in w.cards)
        summary.update({track + ':' + k: v for k, v in c.items()})
        print('  %-8s cards %4d  drills %2d  models %2d  %s' % (w.id, len(w.cards), len(w.drills), len(w.models), dict(c)))
print(dict(summary))
print('TOTAL', sum(summary.values()))
for x in WARN:
    print('WARN', x)
