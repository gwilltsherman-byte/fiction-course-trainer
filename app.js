{
'use strict';
/* ------------------------------------------------------------------ helpers */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const md = s => esc(s).replace(/\*\*([^*]+?)\*\*/g, '<b>$1</b>').replace(/\*([^*\n]+?)\*/g, '<i>$1</i>').replace(/\n/g, '<br>');
const plain = s => String(s == null ? '' : s).replace(/\*\*([^*]+?)\*\*/g, '$1').replace(/\*([^*]+?)\*/g, '$1');
const DAY = 864e5;
const view = $('#view');
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const pick = a => a[Math.floor(Math.random() * a.length)];
const countWords = s => (String(s || '').match(/[A-Za-z0-9À-ɏ]+(?:['’-][A-Za-zÀ-ɏ]+)*/g) || []).length;
const plural = (n, w, ws) => n + ' ' + (n === 1 ? w : (ws || w + 's'));
function timeout(p, ms) { return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej({ code: 'timeout' }), ms))]); }
const use = name => { try { return (window.claude && typeof window.claude.use === 'function') ? Promise.resolve(window.claude.use(name)).catch(() => null) : Promise.resolve(null); } catch (e) { return Promise.resolve(null); } };
function setSave(t) { const el = $('#saveState'); if (el) el.textContent = t; }

/* ------------------------------------------------------------------ data */
const D = { weeks: {}, order: [], cards: {}, lit: null, kit: null, kitWords: null };
async function loadJSON(url, onBytes) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Could not load ' + url);
  if (!res.body || !res.body.getReader) { const j = await res.json(); return j; }
  const reader = res.body.getReader(); const parts = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); n += value.length; onBytes(value.length); }
  const buf = new Uint8Array(n); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
  return JSON.parse(new TextDecoder().decode(buf));
}
function indexData() {
  for (const tr of ['lit', 'kit']) for (const w of D[tr].weeks) {
    D.weeks[w.id] = w;
    for (const c of w.cards) { c.w = w.id; D.cards[c.id] = c; }
  }
  for (let n = 1; n <= 20; n++) D.order.push('lit-' + n, 'kit-' + n);
  D.order.push('lit-map');
}
function kitWordSet() {
  if (D.kitWords) return D.kitWords;
  const s = new Set();
  const add = t => { for (const w of String(plain(t)).toLowerCase().split(/[^a-z'-]+/)) if (w.length > 3) s.add(w); };
  for (const w of D.kit.weeks) for (const c of w.cards) {
    if (c.t === 'type' && /vocab|name|hidden/.test(c.tag || '') && c.tag !== 'hidden') add(c.a);
    if (c.t === 'cloze') (c.acc || []).forEach(add);
    if (c.t === 'order' || c.t === 'list') (c.items || []).forEach(x => add(String(x).replace(/\(.*$/, '')));
    if (c.t === 'pick' && c.tag === 'classify') add(c.q);
  }
  ['the', 'that', 'with', 'from', 'this', 'what', 'into', 'over', 'away', 'back', 'down'].forEach(w => s.delete(w));
  D.kitWords = s; return s;
}
const weekLabel = w => w.id === 'lit-map' ? 'The Map' : (w.track === 'lit' ? 'Fiction' : 'Kit') + ' week ' + w.n;
const trackName = t => t === 'lit' ? 'Fiction course' : 'Vocabulary kit';

/* ------------------------------------------------------------------ storage */
const Store = {
  mode: 'local', db: null, uid: null, docs: {}, timers: {}, busy: {}, again: {}, note: '',
  async init() {
    const [db, user] = await Promise.all([use('db'), use('user')]);
    if (db && user) {
      let uid = null;
      try { uid = await user.id(); } catch (e) { uid = null; }
      if (uid) {
        try {
          const snap = await timeout(db.collection('data/users/' + uid).limit(1000).get(), 10000);
          for (const d of snap.docs) { const v = d.data(); if (v) this.docs[d.id] = JSON.parse(JSON.stringify(v)); }
          this.db = db; this.uid = uid; this.mode = 'db';
          return;
        } catch (e) { this.note = 'Your saved progress could not be reached just now, so this visit saves in this browser only.'; }
      }
    }
    this.loadLocal();
  },
  loadLocal() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('fct.')) { try { this.docs[k.slice(4)] = JSON.parse(localStorage.getItem(k)); } catch (e) { /* skip */ } }
      }
    } catch (e) { this.note = 'This browser blocks saving, so progress lasts only while the page is open.'; }
  },
  doc(n) { return this.docs[n] || (this.docs[n] = {}); },
  touch(n, delay = 1500) { setSave('Saving…'); clearTimeout(this.timers[n]); this.timers[n] = setTimeout(() => this.flush(n), delay); },
  async flush(n) {
    clearTimeout(this.timers[n]); delete this.timers[n];
    if (this.busy[n]) { this.again[n] = true; return; }
    this.busy[n] = true;
    const data = JSON.parse(JSON.stringify(this.docs[n] || {}));
    if (JSON.stringify(data).length > 250000) { this.busy[n] = false; setSave('Not saved: this document is too long, split it in two'); return; }
    try {
      if (this.mode === 'db') {
        const ref = this.db.collection('data/users/' + this.uid).doc(n);
        try { await ref.set(data); }
        catch (e) {
          if (e && e.code === 'unavailable') { await new Promise(r => setTimeout(r, 800 + Math.random() * 1600)); await ref.set(data); }
          else throw e;
        }
        setSave('Saved to your account');
      } else {
        localStorage.setItem('fct.' + n, JSON.stringify(data));
        setSave('Saved in this browser');
      }
    } catch (e) {
      if (this.mode === 'db') {
        this.mode = 'local';
        this.note = (e && e.code === 'quota_exceeded') ? 'Your account storage for this page is full, so saving moved to this browser.' : 'Saving to your account failed, so this visit saves in this browser.';
        try { for (const k of Object.keys(this.docs)) localStorage.setItem('fct.' + k, JSON.stringify(this.docs[k])); setSave('Saved in this browser'); } catch (e2) { setSave('Not saved'); }
      } else setSave('Not saved: this browser blocks storage');
    } finally {
      this.busy[n] = false;
      if (this.again[n]) { this.again[n] = false; this.flush(n); }
    }
  },
  flushAll() { for (const n of Object.keys(this.timers)) this.flush(n); }
};
window.addEventListener('pagehide', () => Store.flushAll());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') Store.flushAll(); });

/* ------------------------------------------------------------------ settings & days */
const DEF = { retention: 0.9, newPerDay: 25, maxReviews: 250, tracks: 'both', dayStart: 4, typing: true, voice: 'buttery', rate: 1, ai: true };
const P = () => Store.doc('profile');
let SET = Object.assign({}, DEF);
function loadSettings() { SET = Object.assign({}, DEF, P().settings || {}); }
function saveSetting(k, v) { const p = P(); p.settings = Object.assign({}, p.settings || {}, { [k]: v }); loadSettings(); Store.touch('profile', 600); }
function dayNum(ts = Date.now()) { const d = new Date(ts - SET.dayStart * 36e5); return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY); }
const dayKey = n => new Date(n * DAY).toISOString().slice(0, 10);
const dayLabel = (n, o) => new Date(n * DAY).toLocaleDateString(undefined, Object.assign({ timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }, o || {}));

/* ------------------------------------------------------------------ FSRS-6 */
const FW = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542];
const DECAY = -FW[20], FACTOR = Math.pow(0.9, 1 / DECAY) - 1;
const clampD = d => Math.min(10, Math.max(1, d));
const clampS = s => Math.min(36500, Math.max(0.001, s));
const retr = (t, s) => Math.pow(1 + FACTOR * t / s, DECAY);
const ivlFor = (s, r) => s / FACTOR * (Math.pow(r, 1 / DECAY) - 1);
const d0 = g => clampD(FW[4] - Math.exp(FW[5] * (g - 1)) + 1);
function nextD(d, g) { const d1 = d + (-FW[6] * (g - 3)) * (10 - d) / 9; return clampD(FW[7] * d0(4) + (1 - FW[7]) * d1); }
function sRecall(d, s, r, g) { const hard = g === 2 ? FW[15] : 1, easy = g === 4 ? FW[16] : 1; return clampS(s * (Math.exp(FW[8]) * (11 - d) * Math.pow(s, -FW[9]) * (Math.exp(FW[10] * (1 - r)) - 1) * hard * easy + 1)); }
function sForget(d, s, r) { const f = FW[11] * Math.pow(d, -FW[12]) * (Math.pow(s + 1, FW[13]) - 1) * Math.exp(FW[14] * (1 - r)); return clampS(Math.min(f, s / Math.exp(FW[17] * FW[18]))); }
function sShort(s, g) { let inc = Math.exp(FW[17] * (g - 3 + FW[18])) * Math.pow(s, -FW[19]); if (g >= 2) inc = Math.max(inc, 1); return clampS(s * inc); }
function interval(s, fuzz) {
  let i = Math.max(1, Math.round(ivlFor(s, SET.retention)));
  if (fuzz && i >= 3) { const f = Math.max(1, Math.round(i * 0.05)); i += Math.round((Math.random() * 2 - 1) * f); }
  return Math.min(36500, Math.max(1, i));
}
/* state: [stability, difficulty, dueDay, lastReviewMs, reps, lapses, phase(1 learning, 2 review, 3 relearning)] */
function schedule(st, g, now = Date.now(), fuzz = true) {
  const today = dayNum(now);
  let s, d, reps, lapses, ph;
  if (!st) { s = FW[g - 1]; d = d0(g); reps = 1; lapses = 0; ph = g >= 3 ? 2 : 1; }
  else {
    s = st[0]; d = st[1]; reps = st[4]; lapses = st[5]; ph = st[6];
    if (dayNum(st[3]) === today) s = sShort(s, g);
    else { const r = retr(Math.max(0, (now - st[3]) / DAY), s); s = g === 1 ? sForget(d, s, r) : sRecall(d, s, r, g); }
    d = nextD(d, g); reps += 1;
    if (g === 1) { if (ph === 2) { lapses += 1; ph = 3; } }
    else if ((ph === 1 || ph === 3) && g >= 3) ph = 2;
  }
  const due = ph === 2 ? today + interval(s, fuzz) : today;
  return [Math.round(s * 1e4) / 1e4, Math.round(d * 1e4) / 1e4, due, now, reps, lapses, ph];
}
function ivlText(days) { if (days < 1) return 'again today'; if (days < 30) return plural(days, 'day'); if (days < 365) return Math.round(days / 30.4) + ' mo'; return (Math.round(days / 36.5) / 10) + ' yr'; }
function previewLabel(st, g) { const n = schedule(st, g, Date.now(), false); return n[6] === 2 ? ivlText(n[2] - dayNum()) : 'again soon'; }

/* ------------------------------------------------------------------ card state */
function stOf(id) { const c = D.cards[id]; if (!c) return undefined; const doc = Store.docs['c-' + c.w]; return doc && doc.c ? doc.c[id] : undefined; }
function setSt(id, st) { const w = D.cards[id].w; const doc = Store.doc('c-' + w); (doc.c || (doc.c = {}))[id] = st; Store.touch('c-' + w); }
const unlocked = () => P().unlocked || {};
const trackOn = id => SET.tracks === 'both' || id.startsWith(SET.tracks);
const activeWeeks = () => { const u = unlocked(); return D.order.filter(id => u[id] && trackOn(id)); };
function logReview(isNew, wasReview, passed, ms) {
  const L = Store.doc('log'); const k = dayKey(dayNum());
  const d = (L.days || (L.days = {}))[k] || (L.days[k] = [0, 0, 0, 0, 0]);
  d[0]++; if (isNew) d[2]++; if (wasReview) { d[4]++; if (passed) d[1]++; } d[3] += Math.min(ms, 120000);
  Store.touch('log', 3000);
}
const todayLog = () => ((Store.doc('log').days || {})[dayKey(dayNum())]) || [0, 0, 0, 0, 0];
function weekStats(wid) {
  const w = D.weeks[wid]; const today = dayNum(); const r = { total: w.cards.length, seen: 0, mature: 0, learning: 0, due: 0 };
  for (const c of w.cards) { const st = stOf(c.id); if (!st) continue; r.seen++; if (st[6] !== 2) r.learning++; else if (st[0] >= 21) r.mature++; if (st[2] <= today) r.due++; }
  return r;
}
function interleaveNew(cards) {
  const by = new Map();
  for (const c of cards) { const k = c.sec || ''; if (!by.has(k)) by.set(k, []); by.get(k).push(c); }
  const lists = [...by.values()]; const out = [];
  for (let i = 0; out.length < cards.length; i++) for (const l of lists) if (l[i]) out.push(l[i]);
  return out;
}
function buildQueue(extraNew = 0) {
  const today = dayNum(), now = Date.now(); const weeks = activeWeeks();
  const due = []; const groups = new Set();
  for (const wid of weeks) for (const c of D.weeks[wid].cards) {
    const st = stOf(c.id);
    if (st) { if (st[2] <= today) due.push(c); if (c.g && dayNum(st[3]) === today) groups.add(c.g); }
  }
  const rank = new Map(due.map(c => { const st = stOf(c.id); return [c.id, (st[6] === 2 ? retr(Math.max(0, (now - st[3]) / DAY), st[0]) : 0) + Math.random() * 0.05]; }));
  due.sort((a, b) => rank.get(a.id) - rank.get(b.id));
  const reviews = due.slice(0, SET.maxReviews);
  let left = Math.max(0, SET.newPerDay + extraNew - todayLog()[2]);
  const lit = [], kit = [];
  for (const wid of weeks) {
    const all = D.weeks[wid].cards.filter(c => !stOf(c.id));
    const late = c => c.t === 'list' || c.t === 'order';
    const fresh = interleaveNew(all.filter(c => !late(c))).concat(interleaveNew(all.filter(late)));
    (wid.startsWith('lit') ? lit : kit).push(...fresh);
  }
  const fresh = [];
  let li = 0, ki = 0;
  while (left > 0 && (li < lit.length || ki < kit.length)) {
    const lr = lit.length - li, kr = kit.length - ki;
    const takeLit = lr > 0 && (kr === 0 || Math.random() < Math.max(0.25, lr / (lr + kr)));
    const c = takeLit ? lit[li++] : kit[ki++];
    if (c.g && groups.has(c.g)) continue;
    if (c.g) groups.add(c.g);
    fresh.push(c); left--;
  }
  const out = []; const step = fresh.length ? Math.max(1, Math.floor(reviews.length / (fresh.length + 1))) : 0;
  let ri = 0;
  for (const f of fresh) { for (let k = 0; k < step && ri < reviews.length; k++) out.push(reviews[ri++]); out.push(f); }
  while (ri < reviews.length) out.push(reviews[ri++]);
  for (let i = 1; i < out.length - 1; i++) if (out[i].sec && out[i].sec === out[i - 1].sec) { const j = out.findIndex((c, k) => k > i && c.sec !== out[i - 1].sec); if (j > 0) { const t = out[i]; out[i] = out[j]; out[j] = t; } }
  return out;
}
function queueCounts() {
  const today = dayNum(); let due = 0, avail = 0;
  for (const wid of activeWeeks()) for (const c of D.weeks[wid].cards) { const st = stOf(c.id); if (st) { if (st[2] <= today) due++; } else avail++; }
  return { due: Math.min(due, SET.maxReviews), fresh: Math.min(avail, Math.max(0, SET.newPerDay - todayLog()[2])), avail };
}

/* ------------------------------------------------------------------ answer checking */
function normA(s) {
  return plain(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[‘’]/g, "'").replace(/["“”]/g, '')
    .replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(the|a|an) /, '');
}
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 9;
  const m = a.length, n = b.length; let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[n];
}
const STOP = new Set('the a an of and or to in on at for with by from as is it its this that be are was were one his her their your what'.split(' '));
function checkTyped(input, accs) {
  const ni = normA(input); if (!ni) return 'empty';
  let best = 'bad';
  for (const a of accs) {
    const na = normA(a); if (!na) continue;
    if (ni === na || ni.replace(/ /g, '') === na.replace(/ /g, '')) return 'good';
    const tol = na.length <= 4 ? 0 : na.length <= 8 ? 1 : 2;
    if (tol && lev(ni, na) <= tol) best = 'typo';
    const ta = na.split(' ').filter(x => x.length > 2 && !STOP.has(x)); const ti = new Set(ni.split(' '));
    if (ta.length >= 2 && ta.every(x => ti.has(x))) return 'good';
    if (best === 'bad' && na.length >= 5 && ni.length >= 4) { let k = 0; while (k < na.length && k < ni.length && na[k] === ni[k]) k++; if (k >= Math.max(4, Math.min(na.length, ni.length) - 3)) best = 'close'; }
  }
  return best;
}
function listKeys(item) {
  const base = plain(item).replace(/\s*\(.*$/, '').trim();
  const parts = base.split(/,\s*|\s+and\s+/).map(x => x.trim()).filter(Boolean);
  return parts.length && parts.every(p => p.split(' ').length <= 3) ? parts : null;
}

/* ------------------------------------------------------------------ capabilities lit later */
let AI = null, TTS = null, DL = null;
function aiOn() { return !!AI && SET.ai; }
function aiError(e) {
  const c = e && e.code;
  if (c === 'not_granted' || c === 'sampling_disabled' || c === 'not_declared' || c === 'capability_disabled' || c === 'capability_removed') { AI = null; return 'Claude is not available on this page, so the feedback buttons are hidden.'; }
  if (c === 'rate_limited') return 'Claude is busy for you right now. Try again in a minute.';
  if (c === 'session_expired') return 'Please sign in to Claude again, then retry.';
  if (c === 'refused') return 'Claude declined that one. Change the text and try again.';
  if (c === 'cancelled') return '';
  if (c === 'invalid_json') return 'The answer came back in the wrong shape. Try again.';
  return 'Something went wrong reaching Claude. Try again.';
}
async function askClaude(prompt, out, btn, opts = {}) {
  if (!AI) return null;
  const ctl = new AbortController();
  out.hidden = false; out.textContent = 'Thinking…';
  if (btn) btn.disabled = true;
  try {
    const r = await AI(prompt, Object.assign({ signal: ctl.signal, onText: ({ text }) => { out.textContent = text; }, cache: false }, opts));
    if (r.truncated) out.textContent += '\n\n(Cut short.)';
    return r.text;
  } catch (e) { out.textContent = (e && e.text ? e.text + '\n\n' : '') + aiError(e); return null; }
  finally { if (btn) btn.disabled = false; }
}
async function askJSON(prompt, opts = {}) { if (!AI) throw { code: 'not_granted' }; return AI.json(prompt, Object.assign({ cache: false }, opts)); }

/* ------------------------------------------------------------------ card UI */
const TYPE_LABEL = { type: 'Recall', cloze: 'In the books', pick: 'Tell them apart', order: 'Put in order', self: 'Explain', list: 'Free recall', rewrite: 'Rewrite' };
let CUR = null;
function pickOptions(card) {
  let opts = Array.from(new Set(card.opts));
  if (opts.length > 6) opts = [card.a, ...shuffle(opts.filter(o => o !== card.a)).slice(0, 4)];
  return shuffle(opts);
}
function cardUI(host, card, mode, done) {
  const w = D.weeks[card.w];
  const st = mode === 'review' ? stOf(card.id) : null;
  const t0 = Date.now();
  let revealed = false, sug = 3, finished = false, outcome = null;
  const long = plain(card.q).length > 160;
  host.innerHTML = `<article class="icard flip"><div class="head"><span class="where">${esc(weekLabel(w))}${card.sec ? ' · ' + esc(card.sec) : ''}</span><span>${esc(TYPE_LABEL[card.t] || '')}</span></div><div class="body" id="cb"></div></article><div id="gh"></div>`;
  const cb = $('#cb', host), gh = $('#gh', host);
  const ctxLine = card.ctx ? `<p class="ctx">${md(card.ctx)}</p>` : '';
  const ask = t => `<p class="ask">${esc(t)}</p>`;
  const typing = SET.typing || mode !== 'review';

  function reveal(html) {
    if (revealed) return; revealed = true;
    cb.insertAdjacentHTML('beforeend', `<div class="back">${html}${card.more ? `<p class="more">${md(card.more)}</p>` : ''}${card.src ? `<p class="src">${md(card.src)}</p>` : ''}</div>`);
    $$('.inp button, .inp input, .inp textarea', cb).forEach(el => { if (el.tagName === 'BUTTON') el.disabled = true; else el.readOnly = true; });
    if (mode === 'review') grades(); else nextBtn();
    const back = $('.back', cb); if (back && back.scrollIntoView && back.getBoundingClientRect().bottom > innerHeight) back.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function grades() {
    gh.innerHTML = `<div class="grades">${[1, 2, 3, 4].map(g => `<button type="button" data-g="${g}" class="${g === sug ? 'sug' : ''}">${['Again', 'Hard', 'Good', 'Easy'][g - 1]}<small>${esc(previewLabel(st, g))}</small></button>`).join('')}</div><p class="kbd" style="text-align:center;margin-top:8px">Press 1 to 4, or Enter for the marked grade.</p>`;
    gh.onclick = e => { const b = e.target.closest('button[data-g]'); if (b) finish(+b.dataset.g); };
    const sb = $('.grades .sug', gh); if (sb) sb.focus({ preventScroll: true });
  }
  function setSug(g) { sug = g; $$('.grades button', gh).forEach(b => b.classList.toggle('sug', +b.dataset.g === g)); }
  function nextBtn() {
    gh.innerHTML = `<div class="row" style="max-width:760px;margin:14px auto 0;justify-content:flex-end"><button class="btn primary" id="nx">Next</button></div>`;
    $('#nx', gh).onclick = () => finish(sug); $('#nx', gh).focus({ preventScroll: true });
  }
  function finish(g) { if (finished) return; finished = true; done({ g, ms: Date.now() - t0, outcome }); }
  function overrideBtn() { return `<button type="button" class="btn ghost small" id="ovr">I was right</button>`; }
  function bindOverride() { const b = $('#ovr', cb); if (b) b.onclick = () => { outcome = 'good'; setSug(3); b.textContent = 'Counted as right'; b.disabled = true; const v = $('.verdict', cb); if (v) { v.className = 'verdict good'; v.textContent = 'Counted as right.'; } }; }
  function verdictHTML(v, answerShown) {
    const t = { good: ['good', 'Right.'], typo: ['good', 'Right, with a slip in the spelling.'], close: ['close', 'Close: the right family, not the exact word.'], bad: ['bad', 'Not this time.'], empty: ['close', 'Here it is.'] }[v];
    return `<p class="verdict ${t[0]}">${t[1]} ${v === 'bad' || v === 'close' ? overrideBtn() : ''}</p>${answerShown || ''}`;
  }

  if (card.t === 'type' || card.t === 'cloze') {
    const accs = [card.a].concat(card.acc || []);
    let q = md(card.q);
    if (card.t === 'cloze') q = q.replace('[[blank]]', '<span class="blank" id="blank">&nbsp;</span>');
    const hint = card.t === 'cloze' ? `${esc(card.a[0])}… (${card.a.length} letters)` : card.hint ? `${card.hintLabel ? esc(card.hintLabel) + ': ' : ''}${md(card.hint)}` : '';
    cb.innerHTML = `${card.t === 'cloze' && card.ctx ? `<p class="ctx">From ${md(card.ctx)}</p>` : ctxLine}${card.qlabel ? `<p class="ctx">${esc(card.qlabel)}</p>` : ''}<p class="q${long ? ' long' : ''}">${q}</p>${ask(card.t === 'cloze' ? 'Which word fills the gap?' : (card.ask || 'Answer'))}${hint ? `<p class="hint" id="hintP"><button type="button" class="btn ghost small" id="hintB">Show a hint</button></p>` : ''}
      <form class="inp" id="f" autocomplete="off">${typing ? `<input type="text" id="ans" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Type your answer" aria-label="Your answer">` : ''}<div class="row" style="margin-top:8px">${typing ? '<button class="btn primary" type="submit">Check</button>' : ''}<button class="btn${typing ? ' ghost' : ' primary'}" type="button" id="skip">${typing ? 'Show answer' : 'Show answer'}</button></div></form>`;
    let usedHint = false;
    const hb = $('#hintB', cb); if (hb) hb.onclick = () => { usedHint = true; $('#hintP', cb).innerHTML = hint; };
    const done2 = v => {
      outcome = v === 'typo' ? 'good' : v;
      sug = v === 'good' || v === 'typo' ? (usedHint ? 2 : 3) : v === 'close' ? 2 : v === 'empty' ? 3 : 1;
      const typed = $('#ans', cb) ? $('#ans', cb).value.trim() : '';
      if (card.t === 'cloze') { const b = $('#blank', cb); if (b) { b.textContent = card.a; b.style.color = 'var(--blue)'; } }
      reveal(verdictHTML(v, `${card.t === 'cloze' ? '' : `<p class="ans">${md(card.a)}</p>`}${typed && v !== 'good' ? `<p class="ctx">You wrote: ${esc(typed)}</p>` : ''}`));
      bindOverride();
      if (v === 'empty' && mode === 'review') { setSug(3); }
    };
    $('#f', cb).onsubmit = e => { e.preventDefault(); const val = $('#ans', cb).value; done2(checkTyped(val, accs)); };
    $('#skip', cb).onclick = () => { const val = $('#ans', cb) ? $('#ans', cb).value : ''; done2(val.trim() ? checkTyped(val, accs) : 'empty'); };
    const inp = $('#ans', cb); if (inp) setTimeout(() => inp.focus({ preventScroll: true }), 30);
  } else if (card.t === 'pick') {
    const opts = pickOptions(card);
    cb.innerHTML = `${ctxLine}<p class="q${long ? ' long' : ''}">${md(card.q)}</p>${ask(card.ask || 'Which is it?')}<div class="opts inp" role="group">${opts.map((o, i) => `<button type="button" class="opt" data-i="${i}"><span class="k">${i + 1}</span>${md(o)}</button>`).join('')}</div>`;
    const choose = i => {
      if (revealed) return;
      const o = opts[i]; const right = o === card.a;
      $$('.opt', cb).forEach((b, k) => { if (opts[k] === card.a) b.classList.add('right'); else if (k === i) b.classList.add('wrong'); });
      outcome = right ? 'good' : 'bad'; sug = right ? 3 : 1;
      if (!right) { const p = P(); const key = card.a + ' | ' + o; (p.conf || (p.conf = {}))[key] = (p.conf[key] || 0) + 1; Store.touch('profile', 3000); }
      reveal(`<p class="verdict ${right ? 'good' : 'bad'}">${right ? 'Right.' : 'Not this one. It is ' + esc(plain(card.a)) + '.'}</p>`);
    };
    $$('.opt', cb).forEach(b => b.onclick = () => choose(+b.dataset.i));
    cb._choose = choose; cb._n = opts.length;
  } else if (card.t === 'order') {
    let idx = card.items.map((_, i) => i);
    if (idx.length > 7) idx = shuffle(idx).slice(0, 6).sort((a, b) => a - b);
    const shown = shuffle(idx); const seq = [];
    cb.innerHTML = `${ctxLine}<p class="q">${md(card.q)}</p>${ask('Tap them in order, first to last.')}<div class="opts inp" id="pool">${shown.map(i => `<button type="button" class="opt" data-i="${i}">${md(card.items[i])}</button>`).join('')}</div><ol id="seq" style="margin:8px 0 0;padding-left:1.6em"></ol><div class="row inp" style="margin-top:8px"><button type="button" class="btn" id="undo">Undo</button><button type="button" class="btn primary" id="chk" disabled>Check</button></div>`;
    const draw = () => { $('#seq', cb).innerHTML = seq.map(i => `<li class="serif" style="font-size:18px">${md(card.items[i])}</li>`).join(''); $$('#pool .opt', cb).forEach(b => b.disabled = seq.includes(+b.dataset.i)); $('#chk', cb).disabled = seq.length !== idx.length; };
    $('#pool', cb).onclick = e => { const b = e.target.closest('.opt'); if (!b || revealed) return; seq.push(+b.dataset.i); draw(); if (seq.length === idx.length) $('#chk', cb).focus(); };
    $('#undo', cb).onclick = () => { seq.pop(); draw(); };
    $('#chk', cb).onclick = () => {
      let ok = 0, tot = 0;
      for (let a = 0; a < seq.length; a++) for (let b = a + 1; b < seq.length; b++) { tot++; if (seq[a] < seq[b]) ok++; }
      const score = tot ? ok / tot : 1; const exact = seq.every((v, k) => v === idx[k]);
      outcome = exact ? 'good' : score >= 0.8 ? 'close' : 'bad'; sug = exact ? 3 : score >= 0.8 ? 2 : 1;
      reveal(`<p class="verdict ${exact ? 'good' : score >= 0.8 ? 'close' : 'bad'}">${exact ? 'Right order.' : (score >= 0.8 ? 'Nearly: ' : 'Not yet: ') + Math.round(score * 100) + '% of pairs in order.'}</p><p class="ask">The order</p><ol style="margin:0;padding-left:1.6em">${idx.map((i, k) => `<li class="serif" style="font-size:18px">${md(card.items[i])}${seq[k] === i ? '' : ' <span class="small" style="color:var(--red)">(you had ' + esc(plain(card.items[seq[k]])) + ')</span>'}</li>`).join('')}</ol>${idx.length < card.items.length ? `<p class="more">The whole scale: ${md(card.items.join(', '))}</p>` : ''}`);
    };
  } else if (card.t === 'list') {
    cb.innerHTML = `${ctxLine}<p class="q">${md(card.q)}</p>${ask('Write down all you can, then check.')}<div class="inp"><textarea id="ans" rows="5" placeholder="One per line, or separated by commas"></textarea><div class="row" style="margin-top:8px"><button type="button" class="btn primary" id="chk">Check</button></div></div>`;
    $('#chk', cb).onclick = () => {
      const typed = $('#ans', cb).value; const toks = typed.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean);
      let auto = 0, hit = 0;
      const allKeyed = card.items.every(it => listKeys(it));
      const rows = card.items.map(it => {
        const keys = allKeyed ? listKeys(it) : null; let got = null;
        if (keys) { auto++; got = keys.some(k => toks.some(t => { const v = checkTyped(t, [k]); return v === 'good' || v === 'typo'; })); if (got) hit++; }
        return `<li class="serif" style="font-size:18px">${got === true ? '<b style="color:var(--blue)">✓</b> ' : got === false ? '<span style="color:var(--mute)">○</span> ' : ''}${md(it)}</li>`;
      });
      const cov = auto ? hit / auto : null;
      outcome = cov == null ? null : cov >= 0.9 ? 'good' : cov >= 0.6 ? 'close' : 'bad';
      sug = cov == null ? 3 : cov >= 0.9 ? 3 : cov >= 0.6 ? 2 : 1;
      reveal(`${cov == null ? '<p class="verdict close">Compare your list with these, then grade how much you had.</p>' : `<p class="verdict ${outcome === 'good' ? 'good' : outcome === 'close' ? 'close' : 'bad'}">You recalled ${hit} of ${auto}.</p>`}<ol style="margin:0;padding-left:1.6em">${rows.join('')}</ol>`);
    };
  } else if (card.t === 'self' || card.t === 'rewrite') {
    const rw = card.t === 'rewrite';
    cb.innerHTML = `${ctxLine}${rw ? '<p class="ctx">The sentence</p>' : ''}<p class="q${long ? ' long' : ''}">${md(card.q)}</p>${ask(card.ask || 'Recall it, then check.')}${rw && card.hint ? `<p class="hint">${md(card.hint)}</p>` : ''}${rw && card.principle ? `<details class="small" style="line-height:1.5;margin:4px 0"><summary>The principle</summary><p class="more" style="line-height:1.6">${md(card.principle)}</p></details>` : ''}<div class="inp"><textarea id="ans" rows="${rw ? 3 : 2}" placeholder="${rw ? 'Your version' : 'Say it, or type it first (optional)'}"></textarea><div class="row" style="margin-top:8px"><button type="button" class="btn primary" id="show">${rw ? 'Compare with the course' : 'Show answer'}</button></div></div>`;
    $('#show', cb).onclick = () => {
      const typed = $('#ans', cb).value.trim(); sug = 3;
      reveal(`${typed ? `<p class="ctx">Yours: ${esc(typed)}</p>` : ''}${rw ? '<p class="ctx">The course\'s version</p>' : ''}<p class="ans">${md(card.a)}</p>${aiOn() && typed ? `<p><button type="button" class="btn small" id="aib">Ask Claude to check mine</button></p><div class="aiout" id="aio" hidden></div>` : ''}`);
      const aib = $('#aib', cb);
      if (aib) aib.onclick = () => {
        const prompt = rw
          ? `You coach a student in a literary fiction course. The principle: ${plain(card.principle || card.ask)}\nOriginal sentence: ${plain(card.q)}\nThe course's rewrite: ${plain(card.a)}\nThe student's rewrite: ${typed}\n\nIn at most three short sentences of plain text: does the student's version apply the principle, how does it compare with the course's, and one sharper alternative if there is one.`
          : `A student is reviewing a flashcard from a literary fiction course.\nQuestion: ${plain(card.q)} ${plain(card.ask || '')}\nThe course's answer: ${plain(card.a)}\nThe student's answer: ${typed}\n\nIn at most two short sentences of plain text, say whether the student's answer captures the course's answer, and name anything essential that is missing.`;
        askClaude(prompt, $('#aio', cb), aib, { modelTier: 'quick' });
      };
    };
  }
  CUR = {
    key(e) {
      if (finished) return;
      const tag = (e.target && e.target.tagName) || '';
      const inField = tag === 'INPUT' || tag === 'TEXTAREA';
      if (!revealed && card.t === 'pick' && !inField && /^[1-9]$/.test(e.key) && +e.key <= cb._n) { e.preventDefault(); cb._choose(+e.key - 1); return; }
      if (!revealed) return;
      if (mode === 'review' && /^[1-4]$/.test(e.key) && !inField) { e.preventDefault(); finish(+e.key); }
      else if (e.key === 'Enter' && !inField) { e.preventDefault(); finish(sug); }
    }
  };
  return CUR;
}
document.addEventListener('keydown', e => { if (CUR && !e.metaKey && !e.ctrlKey && !e.altKey) CUR.key(e); });

/* ------------------------------------------------------------------ router */
let ROUTE = '';
function setNav(name) { $$('nav.main a, .tabbar a').forEach(a => a.setAttribute('aria-current', a.getAttribute('href') === '#' + name ? 'page' : 'false')); }
function route() {
  CUR = null; closeSheet();
  if (TTS && TTS.active && TTS.active()) TTS.stop().catch(() => {});
  const h = (location.hash || '').slice(1) || 'today';
  ROUTE = h;
  if (/^(lit|kit)-(\d+|map)$/.test(h) && D.weeks[h]) { setNav(h === 'lit-map' ? 'map' : 'course'); return vWeek(h); }
  const r = { today: vToday, course: vCourse, review: vReview, practice: vPractice, studio: vStudio, map: vMap, progress: vProgress, method: vMethod, setup: vSetup }[h] || vToday;
  setNav(r === vToday ? 'today' : h);
  r();
  window.scrollTo(0, 0);
}
function go(h) { if (location.hash === '#' + h) route(); else location.hash = h; }
function closeSheet() { const s = $('#sheet'); if (s) s.remove(); }
$('#moreBtn').addEventListener('click', e => {
  e.preventDefault(); if ($('#sheet')) return closeSheet();
  const s = document.createElement('div'); s.id = 'sheet'; s.className = 'sheet';
  s.innerHTML = '<a href="#map">The Map</a><a href="#progress">Progress</a><a href="#method">The method</a><a href="#setup">Setup and backup</a>';
  document.body.appendChild(s); s.addEventListener('click', closeSheet);
});
document.addEventListener('click', e => {
  const a = e.target.closest('[data-go]'); if (a) { e.preventDefault(); go(a.dataset.go); }
  const sh = $('#sheet'); if (sh && !sh.contains(e.target) && !e.target.closest('#moreBtn')) closeSheet();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#sheet')) { e.preventDefault(); closeSheet(); } });

/* ------------------------------------------------------------------ course progress */
function currentWeekN() { const u = unlocked(); let n = 0; for (let i = 1; i <= 20; i++) if (u['lit-' + i] || u['kit-' + i]) n = i; return n; }
function docText(id) { return (Store.docs['w-' + id] || {}).text || ''; }
function drillDone(id) { return !!((Store.docs['w-index'] || {}).d || {})[id]?.done; }
function weekTodo(n) {
  const out = [];
  for (const tr of ['lit', 'kit']) {
    const wid = tr + '-' + n; const w = D.weeks[wid]; if (!w || !trackOn(wid)) continue;
    const u = unlocked()[wid];
    if (!u) out.push({ label: `Read ${weekLabel(w).toLowerCase()}: ${w.title}`, sub: 'Guess first, read with the answers covered, then add its ' + plural(w.cards.length, 'card') + ' to your reviews.', go: wid });
  }
  for (const tr of ['lit', 'kit']) {
    const wid = tr + '-' + n; const w = D.weeks[wid]; if (!w || !unlocked()[wid]) continue;
    const open = w.drills.filter(d => !drillDone(d.id));
    if (open.length) { const d = open[0]; out.push({ label: `${weekLabel(w)} · ${d.title || 'Drill'}`, sub: plain(d.text).slice(0, 150) + (d.text.length > 150 ? '…' : ''), write: d.id }); }
  }
  return out;
}
function nextSteps() {
  const steps = [];
  if (!docText('page').trim()) steps.push({ label: 'Paste your own page into the Studio', sub: 'Every drill rewrites it. The material stays fixed, so every difference you feel belongs to the technique.', write: 'page' });
  const n = Math.max(1, currentWeekN());
  steps.push(...weekTodo(n));
  if (n < 20 && unlocked()['lit-' + n] && unlocked()['kit-' + n]) {
    const s1 = weekStats('lit-' + n), s2 = weekStats('kit-' + n);
    const frac = (s1.seen + s2.seen) / Math.max(1, s1.total + s2.total);
    const days = (Date.now() - Math.min(unlocked()['lit-' + n], unlocked()['kit-' + n])) / DAY;
    if (days >= 5 || frac > 0.6) steps.push({ label: `Open week ${n + 1}: ${D.weeks['lit-' + (n + 1)].title}`, sub: 'A week is six sessions of about an hour. Its new cards join the queue behind this week\'s.', go: 'lit-' + (n + 1) });
  }
  return steps.slice(0, 4);
}
function stepHTML(s, i) {
  const act = s.go ? `<a class="btn small" href="#${esc(s.go)}">Open</a>` : `<button type="button" class="btn small" data-write="${esc(s.write)}">Write</button>`;
  return `<li class="${i === 0 ? 'now' : ''}"><span class="dot">${i + 1}</span><div style="flex:1"><b>${esc(s.label)}</b><span class="small mute">${esc(s.sub)}</span></div>${act}</li>`;
}
document.addEventListener('click', e => { const b = e.target.closest('[data-write]'); if (b) { e.preventDefault(); STUDIO.cur = b.dataset.write; go('studio'); } });

/* ------------------------------------------------------------------ views: today */
function ladderHTML() {
  const u = unlocked(); const cur = currentWeekN();
  let h = '<div class="ladder" role="list"><span></span><span class="hd">Fiction course</span><span class="hd">Vocabulary kit</span>';
  for (let n = 1; n <= 20; n++) {
    if (n === 11) h += '<span class="term">Second term: what holds across a whole book</span>';
    h += `<span class="wn">${n}</span>`;
    for (const tr of ['lit', 'kit']) {
      const w = D.weeks[tr + '-' + n]; const s = weekStats(w.id);
      const seen = s.total ? s.seen / s.total * 100 : 0, mat = s.total ? s.mature / s.total * 100 : 0;
      h += `<a role="listitem" class="lc${u[w.id] ? '' : ' locked'}${n === cur ? ' cur' : ''}" href="#${w.id}" title="${esc(weekLabel(w) + ': ' + w.title)}"><i class="fill" style="width:${seen.toFixed(1)}%"></i><i class="fill2" style="width:${mat.toFixed(1)}%"></i><span>${esc(w.title)}</span></a>`;
    }
  }
  return h + `<span class="wn"></span><a class="lc" href="#map" style="grid-column:span 2"><span>The Map: every choice on one page</span></a></div>`;
}
function streak() {
  const days = Store.doc('log').days || {}; let n = 0; let d = dayNum();
  if (!days[dayKey(d)]) d--;
  while (days[dayKey(d)] && days[dayKey(d)][0] > 0) { n++; d--; }
  return n;
}
function totalWords() { let n = 0; for (const [k, v] of Object.entries(Store.docs)) if (k.startsWith('w-') && v && v.text) n += countWords(v.text); return n; }
function vToday() {
  const q = queueCounts(); const tl = todayLog(); const steps = nextSteps(); const t = dayNum();
  const has = activeWeeks().length > 0;
  view.innerHTML = `<div class="grid2">
  <section>
    <p class="kicker">${esc(dayLabel(t))}</p>
    <h1>${has ? (q.due + q.fresh ? 'Today’s session' : 'Today’s cards are done') : 'Twenty weeks, one page, every way'}</h1>
    ${Store.note ? `<p class="note warn">${esc(Store.note)}</p>` : ''}
    ${has ? `<div class="stats"><div class="stat"><span class="n">${q.due}</span><span class="l">reviews due</span></div><div class="stat"><span class="n">${q.fresh}</span><span class="l">new cards ready</span></div><div class="stat"><span class="n">${tl[0]}</span><span class="l">answered today</span></div><div class="stat"><span class="n">${streak()}</span><span class="l">day streak</span></div></div>
    <div class="row"><a class="btn primary" href="#review">${q.due + q.fresh ? 'Start the review' : 'Review anyway'}</a><a class="btn" href="#practice">Practice</a><a class="btn" href="#studio">Write</a></div>`
    : `<p class="serif" style="font-size:20px;max-width:36em">The fiction course takes one construction choice a week; the vocabulary kit runs beside it and supplies the words. This trainer turns both into cards you recall on a spaced schedule, drills you write in a studio, and checks that tell you what to fix.</p><div class="row"><a class="btn primary" href="#lit-1">Start week 1: The Scene</a><a class="btn" href="#method">How it works</a></div>`}
    <div class="panel" style="margin-top:20px"><h3 style="margin-top:0">Next in the course</h3><ol class="steps">${steps.map(stepHTML).join('')}</ol></div>
    <div class="panel"><h3 style="margin-top:0">Every day</h3><ul class="list small">
      <li><span>Review first: retrieval while it is still a little hard is what makes it last.</span></li>
      <li><span>Then write: one page that transposes yesterday's page along one axis.</span><button type="button" class="btn small" data-write="page">Your page</button></li>
      <li><span>Use five kit words in whatever you write.</span><a class="btn small" href="#practice">Awake sentences</a></li></ul></div>
  </section>
  <section aria-label="The twenty weeks"><p class="kicker">The twenty weeks. Light fill: cards seen. Dark fill: held for three weeks or more.</p>${ladderHTML()}</section>
  </div>`;
}

/* ------------------------------------------------------------------ views: course list */
function vCourse() {
  const u = unlocked();
  const row = w => { const s = weekStats(w.id); return `<a class="wk" href="#${w.id}"><span class="n">${esc(weekLabel(w))}${u[w.id] ? '' : ' · not started'}</span><span class="ti" style="display:block">${esc(w.title)}</span><span class="bar"><i class="m" style="width:${(s.mature / Math.max(1, s.total) * 100).toFixed(1)}%"></i><i class="y" style="width:${((s.seen - s.mature - s.learning) / Math.max(1, s.total) * 100).toFixed(1)}%"></i><i class="l" style="width:${(s.learning / Math.max(1, s.total) * 100).toFixed(1)}%"></i></span><span class="small mute" style="display:block;margin-top:6px">${plural(w.cards.length, 'card')} · ${plural(w.drills.length, 'writing task')}</span></a>`; };
  const runs = D.weeks['lit-1'].blocks; const i0 = runs.findIndex(b => b.t === 'h3' && /How a week runs/.test(b.x));
  const how = []; for (let i = i0 + 1; i < runs.length && runs[i].t !== 'h2' && runs[i].t !== 'h3'; i++) if (runs[i].t === 'li') how.push(runs[i].x.replace(/^\d+\.\s*/, ''));
  let h = `<h1>The course</h1><p class="serif" style="font-size:19px;max-width:40em;margin-top:10px">Each week pairs one construction choice from the fiction course with the kit that supplies its words. A week is six sessions of about an hour.</p>
  <ol class="small" style="max-width:52em;columns:2 280px;column-gap:28px">${how.map(x => `<li style="margin-bottom:6px">${md(x)}</li>`).join('')}</ol>`;
  for (const [a, b, title] of [[1, 10, 'First term: one story, every choice once'], [11, 20, 'Second term: what holds across a whole book']]) {
    h += `<h2>${title}</h2><div class="weeks">`;
    for (let n = a; n <= b; n++) h += row(D.weeks['lit-' + n]) + row(D.weeks['kit-' + n]);
    h += '</div>';
  }
  h += `<h2>The Map</h2><div class="weeks">${row(D.weeks['lit-map'])}</div>`;
  view.innerHTML = h;
}

/* ------------------------------------------------------------------ views: a week */
function figHTML(name, w) {
  if (/scene anatomy/.test(name)) {
    const t = w.blocks.find(b => b.t === 'table' && b.rows[0][0] === 'Part');
    const rows = t ? t.rows.slice(1) : [];
    return `<figure class="fig"><div class="parts">${rows.map((r, i) => { const miss = /not stated|not yet/.test(r[2]); return `<div class="part${miss ? ' miss' : ''}"><b>${esc(r[0])}</b><span>${esc(r[1])}</span><em>${miss ? 'missing on your page' : 'on your page: ' + esc(r[2])}</em></div>${i < rows.length - 1 ? '<span class="arr" aria-hidden="true">→</span>' : ''}`; }).join('')}</div><figcaption>Scene anatomy: five parts, two missing from your page (tinted).</figcaption></figure>`;
  }
  if (/narrative speeds/.test(name)) {
    const sp = [['gap (ellipsis)', 70, 0], ['summary', 90, 18], ['scene', 45, 45], ['stretch', 12, 70], ['pause', 0, 50]];
    return `<figure class="fig"><div class="speeds"><span class="small mute">Speed</span><span class="small mute">Story time</span><span class="small mute">Page time</span>${sp.map(r => `<span class="serif">${r[0]}</span><span class="sb"><i style="width:${r[1]}%"></i></span><span class="sb pg"><i style="width:${r[2]}%"></i></span>`).join('')}</div><figcaption>Narrative speeds: story time (blue) against page time (red), five rows.</figcaption></figure>`;
  }
  if (/story shapes/.test(name)) {
    const P2 = {
      'the arc': '<path d="M8 64 L40 56 L72 44 L104 24 L118 14 L134 46 L152 52"/>',
      'the epiphany': '<path d="M8 58 L130 56 L146 12"/><circle cx="146" cy="12" r="4"/>',
      'the open ending': '<path d="M8 62 L100 30"/><path d="M100 30 L150 12" stroke-dasharray="4 5"/>',
      'the reversal': '<path d="M8 60 L134 18 L144 66"/>',
      'the journey': '<path d="M8 60 L36 60 L36 48 L64 48 L64 36 L92 36 L92 46 L120 46 L120 28 L152 28"/>',
      'the frame': '<path d="M8 62 L30 62 L30 22 L130 22 L130 62 L152 62" stroke-dasharray="0"/><path d="M30 62 L130 62" stroke-dasharray="3 5"/>',
      'the vigil': '<path d="M8 44 q8 -7 16 0 t16 0 t16 0 t16 0 t16 0 t16 0 t16 0 t16 0 t16 0"/>',
      'the braid': '<path d="M8 40 C28 12 48 12 68 40 S108 68 128 40 S148 14 152 20"/><path d="M8 40 C28 68 48 68 68 40 S108 12 128 40 S148 66 152 60" opacity=".55"/>',
      'the mosaic': '<path d="M10 30 L34 30 M44 56 L66 56 M76 22 L100 22 M108 48 L130 48 M136 34 L154 34 M24 66 L40 66 M88 64 L104 64"/>',
      'the list': '<circle cx="18" cy="40" r="5"/><circle cx="42" cy="40" r="5"/><circle cx="66" cy="40" r="5"/><circle cx="90" cy="40" r="5"/><circle cx="114" cy="22" r="7"/><circle cx="138" cy="40" r="5"/>',
      'the variations': '<path d="M8 56 Q22 24 36 56 M44 56 Q58 20 72 56 M80 56 Q94 28 108 56 M116 56 Q130 16 144 56"/>',
      'the parable': '<path d="M8 62 Q80 8 140 62"/><path d="M146 50 L146 16 M140 24 L146 16 L152 24"/>',
      'the loop': '<ellipse cx="80" cy="40" rx="56" ry="24"/><path d="M128 28 L136 40 L144 30"/>'
    };
    const drawn = ['the arc', 'the epiphany', 'the reversal', 'the journey', 'the frame', 'the braid', 'the mosaic', 'the loop'];
    const rest = ['the open ending', 'the vigil', 'the list', 'the variations', 'the parable'];
    return `<figure class="fig"><div class="shapes">${drawn.map(n => `<div><svg viewBox="0 0 160 80" role="img" aria-label="${esc(n)}"><g fill="none" stroke="var(--blue)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${P2[n]}</g><line x1="4" y1="74" x2="156" y2="74" stroke="var(--line)"/></svg><span>${esc(n)}</span></div>`).join('')}</div><figcaption>Story shapes, eight of thirteen drawn: height is tension or knowledge, left to right is the telling. Not drawn: ${esc(rest.join(', '))}.</figcaption></figure>`;
  }
  return '';
}
function tableHTML(b, wid) {
  const h = b.rows[0], rows = b.rows.slice(1); const cover = b.cover || [];
  const stack = h.length >= 3 ? ' stack' : '';
  const tid = wid + '-' + (b.id || '');
  const names = cover.map(i => plain(h[i]).replace(/^the /i, ''));
  const label = 'Cover the ' + (names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] + ' columns' : names[0] + ' column');
  const tools = cover.length ? `<div class="tbltools"><label class="switch"><input type="checkbox" data-cover="${esc(tid)}"> ${esc(label)}</label><span class="small">Covered cells open when tapped.</span></div>` : '';
  return `${tools}<div class="tbl"><table class="${stack.trim()}" id="t-${esc(tid)}"><thead><tr>${h.map(x => `<th scope="col">${md(x)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td class="${i === 0 ? 'cell0' : ''}${cover.includes(i) ? ' cv' : ''}" data-l="${esc(plain(h[i]))}"${cover.includes(i) ? ' tabindex="0"' : ''}><span class="tx">${md(c)}</span></td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function blocksHTML(w) {
  let h = '', ol = false, sec = 0;
  for (const b of w.blocks) {
    if (b.t !== 'li' && ol) { h += '</ol>'; ol = false; }
    if (b.t === 'h2') h += `<h2 id="s${++sec}">${md(b.x)}</h2>`;
    else if (b.t === 'h3') h += `<h3>${md(b.x)}</h3>`;
    else if (b.t === 'p') h += `<p>${md(b.x)}</p>`;
    else if (b.t === 'quote') h += `<blockquote>${md(b.x)}</blockquote>`;
    else if (b.t === 'li') { if (!ol) { const m = b.x.match(/^(\d+)\./); h += `<ol start="${m ? m[1] : 1}">`; ol = true; } h += `<li>${md(b.x.replace(/^\d+\.\s*/, ''))}</li>`; }
    else if (b.t === 'fig') h += figHTML(b.x, w);
    else if (b.t === 'table') h += tableHTML(b, w.id);
  }
  if (ol) h += '</ol>';
  return h;
}
/* one set of delegated listeners for every view: tables, models, map and section links */
view.addEventListener('change', e => {
  const c = e.target.closest('[data-cover]');
  if (c) { const t = document.getElementById('t-' + c.dataset.cover); if (t) { t.classList.toggle('covered', c.checked); $$('td.shown', t).forEach(td => td.classList.remove('shown')); } return; }
  const m = e.target.closest('[data-model]');
  if (m) { const M = Store.doc('models'); M.done = M.done || {}; if (m.checked) M.done[m.dataset.model] = Date.now(); else delete M.done[m.dataset.model]; Store.touch('models', 500); return; }
  const sh = e.target.closest('[data-shelf]');
  if (sh) { const M = Store.doc('map'); M.shelf = M.shelf || {}; if (sh.checked) M.shelf[sh.dataset.shelf] = Date.now(); else delete M.shelf[sh.dataset.shelf]; Store.touch('map', 500); }
});
view.addEventListener('input', e => {
  const t = e.target.closest('[data-mnote]');
  if (t) { const M = Store.doc('models'); (M.notes || (M.notes = {}))[t.dataset.mnote] = t.value; Store.touch('models', 1500); return; }
  const a = e.target.closest('[data-axis]');
  if (a) { const M = Store.doc('map'); (M.decide || (M.decide = {}))[a.dataset.axis] = a.value; Store.touch('map', 1500); }
});
view.addEventListener('click', e => {
  const td = e.target.closest('td.cv'); if (td && td.closest('table.covered')) td.classList.add('shown');
  const a = e.target.closest('[data-sec]');
  if (a) { e.preventDefault(); const t = document.getElementById(a.dataset.sec); if (t) t.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); }
});
view.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('td.cv')) { e.preventDefault(); if (e.target.closest('table.covered')) e.target.classList.add('shown'); } });
function drillsHTML(w) {
  if (!w.drills.length) return '';
  const idx = (Store.docs['w-index'] || {}).d || {};
  return `<h2 id="drills">Writing tasks this week</h2><ul class="list">${w.drills.map(d => { const i = idx[d.id] || {}; return `<li><div><span class="t">${esc(d.title || 'Drill')}</span>${d.kind === 'due' ? ' <span class="chip red">pages due</span>' : d.kind === 'awake' ? ' <span class="chip blue">awake</span>' : ''}<p class="small" style="margin:4px 0 0">${md(d.text)}</p>${d.items ? `<ol class="small">${d.items.map(x => `<li>${md(x.replace(/^Test \d+:\s*/, ''))}</li>`).join('')}</ol>` : ''}</div><div style="text-align:right;flex:none">${i.done ? '<span class="chip blue">done</span><br>' : i.n ? `<span class="chip">${plural(i.n, 'word')}</span><br>` : ''}<button type="button" class="btn small" data-write="${esc(d.id)}" style="margin-top:6px">${i.n ? 'Open' : 'Write'}</button></div></li>`; }).join('')}</ul>`;
}
function modelsHTML(w) {
  if (!w.models || !w.models.length) return '';
  const M = Store.doc('models'); const done = M.done || {}; const notes = M.notes || {};
  const title = w.id === 'lit-map' ? 'Twenty stories to take apart' : w.id === 'lit-8' ? 'Copy by hand, then imitate' : 'Models to take apart';
  return `<h2 id="models">${title}</h2><ul class="list">${w.models.map(m => `<li><div style="flex:1"><label class="switch" style="color:var(--ink);font-weight:600;font-size:16px"><input type="checkbox" data-model="${esc(m.id)}"${done[m.id] ? ' checked' : ''}> ${md(m.model)}</label>${m.shows ? `<p class="small mute" style="margin:2px 0 0 28px">${esc(m.showsLabel || 'Shows')}: ${md(m.shows)}</p>` : ''}<p class="small" style="margin:2px 0 0 28px">${md(m.todo)}</p><details style="margin:6px 0 0 28px"><summary class="small">Your notes</summary><textarea rows="3" data-mnote="${esc(m.id)}" placeholder="What you found">${esc(notes[m.id] || '')}</textarea></details></div></li>`).join('')}</ul>`;
}
function bindModels(root) {
  root.addEventListener('change', e => { const c = e.target.closest('[data-model]'); if (!c) return; const M = Store.doc('models'); (M.done || (M.done = {}))[c.dataset.model] = c.checked ? Date.now() : 0; if (!c.checked) delete M.done[c.dataset.model]; Store.touch('models', 500); });
  root.addEventListener('input', e => { const t = e.target.closest('[data-mnote]'); if (!t) return; const M = Store.doc('models'); (M.notes || (M.notes = {}))[t.dataset.mnote] = t.value; Store.touch('models', 1500); });
}
function vWeek(wid) {
  const w = D.weeks[wid]; const u = unlocked()[wid]; const s = weekStats(wid); const p = P();
  const partner = w.id === 'lit-map' ? null : D.weeks[(w.track === 'lit' ? 'kit-' : 'lit-') + w.n];
  const pre = (p.pretest || {})[wid];
  const read = (p.read || {})[wid];
  const secs = w.blocks.filter(b => b.t === 'h2').map((b, i) => `<a href="#" data-sec="s${i + 1}">${esc(plain(b.x))}</a>`).join('');
  const prev = w.n > 1 ? `${w.track}-${w.n - 1}` : null, next = w.n && w.n < 20 ? `${w.track}-${w.n + 1}` : null;
  view.innerHTML = `<div class="weekhead"><div><p class="kicker">${esc(w.id === 'lit-map' ? 'Fiction course' : trackName(w.track) + ' · week ' + w.n)}</p><h1>${esc(w.title)}</h1></div>
  <div class="row">${prev ? `<a class="btn small" href="#${prev}">Week ${w.n - 1}</a>` : ''}${partner ? `<a class="btn small" href="#${partner.id}">${partner.track === 'kit' ? 'This week’s kit' : 'This week’s fiction'}</a>` : ''}${next ? `<a class="btn small" href="#${next}">Week ${w.n + 1}</a>` : ''}</div></div>
  <div class="panel" style="margin:14px 0 6px"><ol class="steps" id="wsteps">
    <li class="${pre ? 'done' : 'now'}"><span class="dot">1</span><div style="flex:1"><b>Guess first</b><span class="small mute">${pre ? `Pretest done: ${pre.right} of ${pre.n}. The misses are what the reading will fix.` : 'Six questions before you read. Wrong guesses are fine: trying first makes the reading stick.'}</span></div><button type="button" class="btn small" id="preB">${pre ? 'Again' : 'Take it'}</button></li>
    <li class="${read ? 'done' : pre ? 'now' : ''}"><span class="dot">2</span><div style="flex:1"><b>Read with the answers covered</b><span class="small mute">Switch on a table's cover and name each item before you tap it open.</span></div><a class="btn small" href="#" data-sec="s1">Read</a></li>
    <li class="${u ? 'done' : read ? 'now' : ''}"><span class="dot">3</span><div style="flex:1"><b>${u ? 'In your reviews' : 'Add the cards to your reviews'}</b><span class="small mute">${u ? `${s.seen} of ${s.total} cards started, ${s.mature} held for three weeks or more.` : `${plural(w.cards.length, 'card')} join your daily queue, ${SET.newPerDay} new a day across the course.`}</span></div>${u ? '<a class="btn small" href="#review">Review</a>' : '<button type="button" class="btn small primary" id="unlockB">Add them</button>'}</li>
    ${w.drills.length ? `<li><span class="dot">4</span><div style="flex:1"><b>Write</b><span class="small mute">${plural(w.drills.length, 'task')} below, each with lenses and feedback in the Studio.</span></div><a class="btn small" href="#" data-sec="drills">Tasks</a></li>` : ''}
  </ol><div id="preHost"></div></div>
  <nav class="toc" aria-label="Sections">${secs}${w.drills.length ? '<a href="#" data-sec="drills">Writing tasks</a>' : ''}${w.models ? '<a href="#" data-sec="models">Models</a>' : ''}</nav>
  <article class="reader" id="reader">${blocksHTML(w)}${drillsHTML(w)}${modelsHTML(w)}
  <div class="panel" style="margin-top:28px"><div class="row" style="justify-content:space-between"><span>${read ? 'Marked as read.' : 'Finished reading?'}</span><span class="row">${read ? '' : '<button type="button" class="btn" id="readB">Mark as read</button>'}${u ? '' : '<button type="button" class="btn primary" id="unlockB2">Add its cards to my reviews</button>'}</span></div></div></article>`;
  const unlock = () => { const pp = P(); (pp.unlocked || (pp.unlocked = {}))[wid] = Date.now(); (pp.read || (pp.read = {}))[wid] = pp.read[wid] || Date.now(); if (!pp.startedOn) pp.startedOn = Date.now(); Store.touch('profile', 300); SESSION = null; vWeek(wid); };
  [$('#unlockB'), $('#unlockB2')].forEach(b => b && (b.onclick = unlock));
  const rb = $('#readB'); if (rb) rb.onclick = () => { const pp = P(); (pp.read || (pp.read = {}))[wid] = Date.now(); Store.touch('profile', 300); vWeek(wid); };
  $('#preB').onclick = () => runPretest(w);
}
function runPretest(w) {
  const host = $('#preHost');
  const pool = w.cards.filter(c => c.t === 'pick' || (c.t === 'type' && c.tag !== 'map') || c.t === 'cloze');
  const items = shuffle(pool.length ? pool : w.cards).slice(0, 6);
  let i = 0, right = 0;
  const step = () => {
    if (i >= items.length) {
      const p = P(); (p.pretest || (p.pretest = {}))[w.id] = { n: items.length, right, ts: Date.now() }; Store.touch('profile', 300);
      CUR = null; vWeek(w.id);
      const h2 = $('#preHost'); if (h2) h2.innerHTML = `<div class="note">You got ${right} of ${items.length} before reading. Now read the week; the answers you missed will stand out.</div>`;
      const st = $('#wsteps'); if (st) st.scrollIntoView({ block: 'nearest' });
      return;
    }
    host.innerHTML = `<p class="small mute" style="margin:14px 0 8px">Question ${i + 1} of ${items.length}. Guess; nothing here is graded.</p><div id="ph"></div>`;
    cardUI($('#ph', host), items[i], 'pretest', ({ outcome }) => { if (outcome === 'good') right++; i++; step(); });
  };
  step();
}

/* ------------------------------------------------------------------ views: review */
let SESSION = null;
function newSession(extra = 0) { const q = buildQueue(extra); return { queue: q.map(c => c.id), pos: 0, n: 0, ok: 0, start: Date.now(), ended: false, extra }; }
function vReview() {
  if (!activeWeeks().length) {
    view.innerHTML = `<div class="icard" style="padding-bottom:24px"><div class="head"><span>Review</span><span></span></div><div class="body"><p class="q">No cards yet.</p><p class="ctx">Open week 1, guess, read, then add its cards. They arrive here on a spaced schedule.</p><p><a class="btn primary" href="#lit-1">Open week 1</a></p></div></div>`;
    return;
  }
  if (!SESSION || SESSION.ended || SESSION.pos >= SESSION.queue.length) SESSION = newSession(SESSION && SESSION.extra || 0);
  if (!SESSION.queue.length) return reviewDone(true);
  renderReview();
}
function sessionCounts() {
  let nw = 0, lr = 0, rv = 0; const seen = new Set();
  for (let i = SESSION.pos; i < SESSION.queue.length; i++) { const id = SESSION.queue[i]; if (seen.has(id)) continue; seen.add(id); const st = stOf(id); if (!st) nw++; else if (st[6] !== 2) lr++; else rv++; }
  return { nw, lr, rv };
}
function renderReview() {
  const id = SESSION.queue[SESSION.pos];
  if (!id) return reviewDone(false);
  const card = D.cards[id]; const c = sessionCounts();
  const pct = SESSION.queue.length ? SESSION.pos / SESSION.queue.length * 100 : 0;
  view.innerHTML = `<div class="qbar"><span class="ct"><b class="n1">${c.nw}</b> new · <b class="n2">${c.lr}</b> learning · <b class="n3">${c.rv}</b> to review</span><button type="button" class="btn ghost small" id="endS">End for now</button></div><div class="track"><i style="width:${pct.toFixed(1)}%"></i></div><div id="host"></div>`;
  $('#endS').onclick = () => { SESSION.ended = true; reviewDone(false); };
  cardUI($('#host'), card, 'review', ({ g, ms }) => {
    const st = stOf(card.id); const isNew = !st; const wasReview = !!st && st[6] === 2;
    const nst = schedule(st, g); setSt(card.id, nst); logReview(isNew, wasReview, g >= 2, ms);
    SESSION.n++; if (g >= 2) SESSION.ok++;
    if (nst[6] !== 2) { const at = Math.min(SESSION.queue.length, SESSION.pos + 1 + (g === 1 ? 4 : 8)); SESSION.queue.splice(at, 0, card.id); }
    SESSION.pos++;
    renderReview();
  });
}
function reviewDone(empty) {
  CUR = null;
  const mins = SESSION ? Math.max(1, Math.round((Date.now() - SESSION.start) / 60000)) : 0;
  const tomorrow = (() => { const t = dayNum() + 1; let n = 0; for (const wid of activeWeeks()) for (const c of D.weeks[wid].cards) { const st = stOf(c.id); if (st && st[2] <= t) n++; } return n; })();
  const q = queueCounts();
  view.innerHTML = `<div class="icard" style="padding-bottom:22px"><div class="head"><span>${empty ? 'Nothing due' : 'Session ended'}</span><span>${esc(dayLabel(dayNum(), { weekday: 'short' }))}</span></div><div class="body">
  <p class="q">${empty ? 'You are clear for today.' : `You answered ${plural(SESSION.n, 'card')} in about ${plural(mins, 'minute')}.`}</p>
  ${!empty && SESSION.n ? `<p class="ctx">${Math.round(SESSION.ok / SESSION.n * 100)}% passed. Misses came back until they held; that relearning is the point.</p>` : ''}
  <p class="ctx">${plural(tomorrow, 'card')} due by tomorrow.${q.avail ? ` ${plural(q.avail, 'new card')} wait in the weeks you have opened.` : ''}</p>
  <div class="row" style="margin-top:12px">${q.due + q.fresh ? '<button type="button" class="btn primary" id="more">Keep going</button>' : ''}${q.avail ? '<button type="button" class="btn" id="extra">Learn 10 more new cards</button>' : ''}<a class="btn" href="#practice">Practice</a><a class="btn" href="#studio">Write</a></div></div></div>`;
  const m = $('#more'); if (m) m.onclick = () => { SESSION = newSession(SESSION ? SESSION.extra : 0); vReview(); };
  const x = $('#extra'); if (x) x.onclick = () => { SESSION = newSession((SESSION ? SESSION.extra : 0) + 10); vReview(); };
}

/* ------------------------------------------------------------------ views: practice */
const PRACTICE = { mode: null };
function poolWeeks() { const a = activeWeeks(); return a.length ? a : ['lit-1', 'kit-1']; }
function vPractice() {
  const ai = aiOn();
  view.innerHTML = `<h1>Practice</h1><p class="serif" style="font-size:19px;max-width:40em;margin-top:10px">Practice does not move your review schedule. It trains the two things recall alone cannot: telling similar choices apart, and putting them to work on new material.</p>
  ${activeWeeks().length ? '' : '<p class="note">You have not opened a week yet, so practice draws on week 1.</p>'}
  <div class="modes" style="margin-top:16px">
    <button type="button" class="mode" data-mode="spot"><b>Tell them apart</b><span>Twelve quick calls, mixed across weeks: which point of view, which shape, which master, which kind of light.</span></button>
    ${ai ? '<button type="button" class="mode" data-mode="fresh"><b>New examples from Claude</b><span>Fresh passages you have never seen, each built on one option of a choice. Name the option.</span></button>' : ''}
    <button type="button" class="mode" data-mode="rewrite"><b>Rewrite gym</b><span>Filtered, overstated, stock, announced: rewrite the course's weak sentences, then lines from your own page.</span></button>
    <button type="button" class="mode" data-mode="awake"><b>Awake sentences</b><span>Pick a Latin family and write sentences where the root's image wakes up inside the word.</span></button>
    <button type="button" class="mode" data-mode="rebuild"><b>Rebuild a passage</b><span>Franklin's method: read a sentence by a master, hide it, write it back, compare word by word.</span></button>
    <button type="button" class="mode" data-mode="roots"><b>Roots sprint</b><span>Prefixes, hidden prefixes, worn-down words and the forty verbs, fast.</span></button>
  </div><div id="pr" style="margin-top:22px"></div>`;
  $$('.mode').forEach(b => b.onclick = () => { PRACTICE.mode = b.dataset.mode; ({ spot: runSpot, fresh: runFresh, rewrite: runRewrite, awake: runAwake, rebuild: runRebuild, roots: runRoots })[b.dataset.mode]($('#pr')); $('#pr').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
}
function runSeries(host, items, title) {
  let i = 0, right = 0;
  const step = () => {
    if (i >= items.length) { host.innerHTML = `<div class="panel"><h3 style="margin-top:0">${esc(title)}: ${right} of ${items.length}</h3><p class="small mute">Every wrong pick is logged as a confusion; Progress lists the pairs you mix up most.</p><button type="button" class="btn primary" id="again">Another round</button></div>`; $('#again', host).onclick = () => runSeries(host, shuffle(items), title); CUR = null; return; }
    host.innerHTML = `<p class="small mute">${esc(title)} · ${i + 1} of ${items.length} · ${right} right</p><div id="sh"></div>`;
    cardUI($('#sh', host), items[i], 'drill', ({ outcome }) => { if (outcome === 'good') right++; i++; step(); });
  };
  step();
}
function runSpot(host) { const pool = poolWeeks().flatMap(w => D.weeks[w].cards.filter(c => c.t === 'pick')); runSeries(host, shuffle(pool).slice(0, 12), 'Tell them apart'); }
function runRoots(host) { const pool = poolWeeks().flatMap(w => D.weeks[w].cards.filter(c => /prefix|hidden|verb/.test(c.tag || '') && c.t === 'type')); runSeries(host, shuffle(pool.length ? pool : D.weeks['kit-1'].cards.filter(c => c.tag === 'prefix')).slice(0, 12), 'Roots sprint'); }
function optionTables() {
  const out = [];
  for (const wid of poolWeeks().filter(x => x.startsWith('lit')).concat(activeWeeks().length ? [] : ['lit-2', 'lit-3'])) {
    const w = D.weeks[wid]; let sec = '';
    for (const b of w.blocks) {
      if (b.t === 'h2' || b.t === 'h3') sec = plain(b.x);
      if (b.t === 'table' && b.cover && b.cover[0] === 0 && b.rows.length >= 4 && b.rows[0].length >= 2 && !/^(Model|Week|Axis|Master)$/.test(b.rows[0][0])) out.push({ wid, title: `${weekLabel(w)} · ${sec}`, head: b.rows[0], rows: b.rows.slice(1) });
    }
  }
  return out;
}
function runFresh(host) {
  if (!aiOn()) { host.innerHTML = '<p class="note">New examples need Claude, which this page cannot reach right now. Tell them apart uses the course\'s own examples instead.</p>'; return; }
  const tabs = optionTables();
  host.innerHTML = `<div class="panel"><label for="ft" class="small mute">Choose a set of options</label><select id="ft">${tabs.map((t, i) => `<option value="${i}">${esc(t.title)} (${t.rows.length})</option>`).join('')}</select><div class="row" style="margin-top:10px"><button type="button" class="btn primary" id="gen">Write six passages</button></div><div id="fo" class="aiout" hidden></div></div><div id="fq" style="margin-top:16px"></div>`;
  $('#gen', host).onclick = async () => {
    const t = tabs[+$('#ft', host).value]; const names = t.rows.map(r => plain(r[0]));
    const desc = t.rows.map(r => `- ${plain(r[0])}: ${r.slice(1).map((c, i) => plain(t.head[i + 1]) + ' = ' + plain(c)).join('; ')}`).join('\n');
    const out = $('#fo', host); out.hidden = false; out.textContent = 'Claude is writing six passages…'; $('#gen', host).disabled = true;
    try {
      const prompt = `You write practice items for a literary fiction course. The choice is "${t.title}". Its options, with what each does:\n${desc}\n\nWrite 6 new, original passages of literary prose, one to three sentences each, set in varied places (not a bedroom). Each passage must show exactly one option clearly. Spread the passages across different options. Never name the option or use its label words.\nReply with only a JSON array of 6 objects: [{"text": "...", "answer": "<one option name copied exactly from this list: ${names.join(' | ')}>", "why": "<one sentence pointing to the evidence in the passage>"}]`;
      const arr = await askJSON(prompt, { modelTier: 'default' });
      const good = (Array.isArray(arr) ? arr : []).filter(x => x && typeof x.text === 'string' && names.some(n => n.toLowerCase() === String(x.answer || '').toLowerCase()));
      if (!good.length) throw { code: 'invalid_json' };
      out.hidden = true;
      const cards = good.map((x, k) => ({ id: 'fresh' + k, w: t.wid, t: 'pick', q: x.text, a: names.find(n => n.toLowerCase() === String(x.answer).toLowerCase()), opts: names, ask: 'Which option is this?', more: String(x.why || ''), sec: t.title.split(' · ').slice(1).join(' · ') }));
      runSeries($('#fq', host), cards, 'New examples');
    } catch (e) { out.textContent = aiError(e) || 'Stopped.'; }
    finally { $('#gen', host).disabled = false; }
  };
}
function splitSents(text) { return (String(text).replace(/\s+/g, ' ').match(/[^.!?…]+[.!?…]+["'”’)]*|[^.!?…]+$/g) || []).map(s => s.trim()).filter(s => countWords(s) > 0); }
function sentencesOf(text) { return (String(text).replace(/\s+/g, ' ').match(/[^.!?…]+[.!?…]+["'”’)]*|[^.!?…]+$/g) || []).map(s => s.trim()).filter(s => countWords(s) >= 4); }
function runRewrite(host) {
  const pool = poolWeeks().filter(x => x.startsWith('lit')).flatMap(w => D.weeks[w].cards.filter(c => c.t === 'rewrite'));
  const all = D.lit.weeks.flatMap(w => w.cards.filter(c => c.t === 'rewrite'));
  const own = sentencesOf(docText('page'));
  host.innerHTML = `<div class="row"><button type="button" class="btn primary" id="rc">The course's sentences</button><button type="button" class="btn" id="ro"${own.length ? '' : ' disabled'}>Sentences from your page</button></div>${own.length ? '' : '<p class="small mute">Paste your page in the Studio to rewrite your own sentences.</p>'}<div id="rh" style="margin-top:14px"></div>`;
  $('#rc', host).onclick = () => runSeries($('#rh', host), shuffle(pool.length ? pool : all).slice(0, 8), 'Rewrite gym');
  $('#ro', host).onclick = () => {
    const moves = all.reduce((m, c) => { if (!m.some(x => x.ask === c.ask)) m.push(c); return m; }, []);
    const items = shuffle(own).slice(0, 6).map((s, k) => { const mv = pick(moves); return { id: 'own' + k, w: mv.w, t: 'rewrite', q: s, a: 'There is no course answer for your own sentence. Compare with the principle, or ask Claude.', ask: mv.ask, principle: mv.principle, sec: 'Your page' }; });
    runSeries($('#rh', host), items, 'Your page, rewritten');
  };
}
function runAwake(host) {
  const fams = poolWeeks().filter(x => x.startsWith('kit')).flatMap(w => (D.weeks[w].families || []).map(f => Object.assign({ wid: w }, f)));
  const list = fams.length ? fams : D.weeks['kit-1'].families.map(f => Object.assign({ wid: 'kit-1' }, f));
  const doc = Store.doc('w-awake'); doc.items = doc.items || [];
  host.innerHTML = `<div class="panel"><label for="af" class="small mute">A Latin family</label><select id="af">${list.map((f, i) => `<option value="${i}">${esc(f.latin + ', ' + f.stem + ': ' + f.meaning)}</option>`).join('')}</select><div id="ab" style="margin-top:12px"></div></div><h3>Your awake sentences</h3><ul class="list" id="al"></ul>`;
  const drawList = () => { $('#al', host).innerHTML = doc.items.slice().reverse().slice(0, 30).map(x => `<li><div><b>${esc(x.word)}</b> <span class="small mute">${esc(x.root)}</span><p class="serif" style="font-size:18px;margin:2px 0 0">${esc(x.text)}</p></div></li>`).join('') || '<li class="small mute">None yet.</li>'; };
  const drawFam = () => {
    const f = list[+$('#af', host).value]; let word = null;
    host.querySelector('#ab').innerHTML = `${f.awake ? `<p class="serif" style="font-size:19px;margin:0 0 6px">${md(f.awake)}</p><p class="small mute">The course's awake sentence. Now yours: pick a word.</p>` : ''}<div class="lenses" id="aw">${f.words.map((x, i) => `<button type="button" data-i="${i}">${esc(x.replace(/\s*\(.*$/, ''))}</button>`).join('')}</div><p class="small" id="ar"></p><textarea id="at" rows="3" placeholder="A sentence where the image inside the word is awake"></textarea><div class="row" style="margin-top:8px"><button type="button" class="btn primary" id="as" disabled>Save</button>${aiOn() ? '<button type="button" class="btn" id="ac" disabled>Ask Claude if it is awake</button>' : ''}</div><div class="aiout" id="ao" hidden></div>`;
    $('#aw', host).onclick = e => { const b = e.target.closest('button'); if (!b) return; $$('#aw button', host).forEach(x => x.setAttribute('aria-pressed', x === b ? 'true' : 'false')); word = f.words[+b.dataset.i]; $('#ar', host).innerHTML = `Literally: <i>${esc((word.match(/\((.*)\)$/) || [, ''])[1])}</i>`; $('#as', host).disabled = false; const c = $('#ac', host); if (c) c.disabled = false; $('#at', host).focus(); };
    $('#as', host).onclick = () => { const t = $('#at', host).value.trim(); if (!t || !word) return; doc.items.push({ word: word.replace(/\s*\(.*$/, ''), root: f.latin + ': ' + f.meaning, text: t, ts: Date.now() }); doc.text = (doc.text ? doc.text.replace(/\s+$/, '') + '\n' : '') + `${word.replace(/\s*\(.*$/, '')}: ${t}`; Store.touch('w-awake', 500); indexDoc('awake', doc.text); $('#at', host).value = ''; drawList(); };
    const c = $('#ac', host); if (c) c.onclick = () => { const t = $('#at', host).value.trim(); if (!t || !word) return; askClaude(`A writer is practicing "awake" sentences: a sentence where a Latin-derived word's literal root image comes alive, so the word means its abstract sense and its physical picture at once. Example from the course: ${plain(f.awake)}\nThe word: ${word.replace(/\s*\(.*$/, '')}, from ${f.latin} (${f.meaning}); literal reading: ${(word.match(/\((.*)\)$/) || [, ''])[1]}.\nTheir sentence: ${t}\n\nIn two short sentences of plain text: is the root image awake, half awake, or asleep, and what one change would wake it fully?`, $('#ao', host), c, { modelTier: 'quick' }); };
  };
  $('#af', host).onchange = drawFam; drawFam(); drawList();
}
function rebuildPool() {
  const out = [];
  for (const wid of poolWeeks()) for (const c of D.weeks[wid].cards) {
    if (c.t === 'cloze') out.push({ text: plain(c.q).replace('[[blank]]', c.a), src: c.src });
    else if (c.t === 'pick' && c.tag === 'master') out.push({ text: plain(c.q), src: 'Pastiche of ' + c.a + ' (the course)' });
    else if (c.t === 'pick' && plain(c.q).length > 70) out.push({ text: plain(c.q), src: weekLabel(D.weeks[wid]) + ' · ' + (c.sec || '') });
  }
  return out.length ? out : D.kit.weeks[0].cards.filter(c => c.t === 'cloze').map(c => ({ text: plain(c.q).replace('[[blank]]', c.a), src: c.src }));
}
function wordDiff(a, b) {
  const A = a.split(/\s+/).filter(Boolean), B = b.split(/\s+/).filter(Boolean);
  const n = (x) => x.toLowerCase().replace(/[^a-z0-9']/g, '');
  const m = A.length, k = B.length; const L = Array.from({ length: m + 1 }, () => new Uint16Array(k + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = k - 1; j >= 0; j--) L[i][j] = n(A[i]) === n(B[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  let i = 0, j = 0; const out = [];
  while (i < m || j < k) {
    if (i < m && j < k && n(A[i]) === n(B[j])) { out.push(`<span class="k">${esc(B[j])}</span>`); i++; j++; }
    else if (j < k && (i >= m || L[i][j + 1] >= L[i + 1][j])) { out.push(`<span class="x">${esc(B[j])}</span>`); j++; }
    else { out.push(`<span class="m">${esc(A[i])}</span>`); i++; }
  }
  return { html: out.join(' '), score: m ? L[0][0] / m : 0 };
}
function runRebuild(host) {
  const pool = rebuildPool(); const item = pick(pool);
  host.innerHTML = `<div class="panel"><p class="small mute">Read it twice, slowly. Notice where each clause turns. Then hide it.</p><blockquote class="serif" id="rp" style="font-size:20px;margin:10px 0">${esc(item.text)}</blockquote><p class="small mute" id="rs">${md(item.src || '')}</p><div class="row"><button type="button" class="btn primary" id="hide">Hide it and write it back</button><button type="button" class="btn ghost" id="oth">Another passage</button></div><div id="rw" hidden><textarea id="rt" rows="4" placeholder="Write it back as closely as you can"></textarea><div class="row" style="margin-top:8px"><button type="button" class="btn primary" id="cmp">Compare</button></div></div><div id="rr"></div></div>`;
  $('#oth', host).onclick = () => runRebuild(host);
  $('#hide', host).onclick = () => { $('#rp', host).hidden = true; $('#hide', host).hidden = true; $('#rw', host).hidden = false; $('#rt', host).focus(); };
  $('#cmp', host).onclick = () => {
    const r = wordDiff(item.text, $('#rt', host).value);
    $('#rp', host).hidden = false;
    $('#rr', host).innerHTML = `<p class="verdict ${r.score > 0.85 ? 'good' : r.score > 0.6 ? 'close' : 'bad'}" style="margin-top:12px">${Math.round(r.score * 100)}% of the original's words, in order.</p><p class="diff serif" style="font-size:18px;line-height:1.7">${r.html}</p><p class="small mute">Blue: kept. Red: the original's words you lost. Struck through: words you added. Where your version differs, decide which is better and why; that judgment is the exercise.</p>`;
  };
}

/* ------------------------------------------------------------------ studio */
const STUDIO = { cur: 'page', lens: null };
function allDocs() {
  const out = [{ id: 'page', title: 'Your page', text: 'The page you gave the course. Every week rewrites it; keep the first version somewhere too.', group: 'Start here' },
    { id: 'awake', title: 'Awake sentences', text: 'Your sentences that wake the image inside a kit word. Add more from Practice.', group: 'Start here' },
    { id: 'commonplace', title: 'Commonplace book', text: 'Sentences you wish you had written, copied by hand, with one line on how each is built.', group: 'Start here' }];
  for (const wid of D.order) { const w = D.weeks[wid]; for (const d of w.drills) out.push({ id: d.id, title: d.title || 'Drill', text: d.text, items: d.items, group: weekLabel(w) + ': ' + w.title, wid, kind: d.kind }); }
  return out;
}
function indexDoc(id, text) { const I = Store.doc('w-index'); const d = (I.d || (I.d = {})); d[id] = Object.assign({}, d[id] || {}, { n: countWords(text), u: Date.now() }); Store.touch('w-index', 2000); }
const LENSES = [['materials', 'Materials'], ['filter', 'Filter verbs'], ['surprise', 'Surprise adverbs'], ['pain', 'Pain words'], ['stock', 'Stock feelings'], ['tags', 'Speech tags'], ['ly', '-ly words'], ['repeats', 'Repeats'], ['kit', 'Kit words'], ['rhythm', 'Sentence lengths'], ['endings', 'Endings'], ['score', 'Punctuation score']];
const RX = {
  filter: /\b(saw|see|sees|seeing|seen|heard|hear|hears|hearing|felt|feel|feels|feeling|noticed?|notices|noticing|watched|watch|watches|watching|wondered|wonder|wonders|wondering|reali[sz]ed?|reali[sz]es|thought|think|thinks|looked|looks?|looking|seemed|seems?|knew|know|knows|smelled|smells?|tasted|tastes?|observed|sensed|decided|considered)\b/gi,
  surprise: /\b(suddenly|strangely|somehow|inexplicably|impossibly|oddly|weirdly|mysteriously|unbelievably|for some reason)\b/gi,
  pain: /\b(pain|pains|painful|hurt|hurts|hurting|ache|aches|ached|aching|sore|throb|throbs|throbbed|throbbing)\b/gi,
  stock: /\b(tears?|teary|sigh(?:s|ed|ing)?|heart (?:pounded|pounding|pounds|raced|racing|sank|skipped|leapt|leaped)|clench(?:ed|ing|es)?|lump in (?:her|his|my|their) throat|stomach (?:dropped|churned|knotted|lurched)|shiver(?:ed)? down|gasp(?:ed)?|butterflies|blood ran cold|jaw dropped)\b/gi,
  tags: /\b(said|says|asked|replied|whispered|shouted|muttered|murmured|exclaimed|hissed|snapped|cried|answered|added|insisted|sighed|laughed|growled|yelled|screamed|demanded|pleaded|begged|admitted|retorted|stammered|breathed|sneered|barked|chirped|spat)\b/gi,
  ly: /\b(?!(?:only|early|family|reply|really|likely|lonely|lovely|ugly|holy|belly|bully|jelly|silly|fly|ally|rely|apply|supply|july|italy|daily|elderly|friendly|ugly|curly|rely|imply|comply)\b)[a-z]{3,}ly\b/gi
};
const WEAK_END = new Set('it this that there them him her me us you of to a an the and but or so as at in on for with by from is was were be been about up out off then too'.split(' '));
function lensView(text, lens, doc) {
  const paras = String(text).split(/\n/);
  const markRx = (re, clsFn) => paras.map(p => { let o = '', last = 0; p.replace(re, (m, ...a) => { const i = a[a.length - 2]; o += esc(p.slice(last, i)) + `<mark${clsFn ? ` class="${clsFn(m)}"` : ''}>${esc(m)}</mark>`; last = i + m.length; return m; }); return o + esc(p.slice(last)); }).join('\n');
  const count = re => (String(text).match(re) || []).length;
  if (RX[lens] && lens !== 'tags') { const n = count(RX[lens]); const msg = { filter: 'Filter verbs report the act of perceiving. Keep one where the perceiving is the event; cut the rest.', surprise: 'Put the wonder in the fact, and keep it out of the sentence.', pain: 'Week 14 drill: write the migraine with none of these.', stock: 'Cut every tear, sigh and pounding heart; give the feeling one place in the body and one verb.', ly: 'One place, one verb, no adverb. Check each -ly word for a stronger verb.' }[lens]; return { html: markRx(RX[lens]), stat: `${plural(n, 'mark')}. ${msg}` }; }
  if (lens === 'tags') { const all = String(text).match(RX.tags) || []; const said = all.filter(x => /^(said|says)$/i.test(x)).length; return { html: markRx(RX.tags, m => /^(said|says)$/i.test(m) ? 'b' : ''), stat: `${said} "said", ${all.length - said} other tags (red). "Said" is invisible; any other verb is a stage direction, one a page at most.` }; }
  if (lens === 'repeats') {
    const freq = {}; for (const wd of String(text).toLowerCase().match(/[a-z']{4,}/g) || []) if (!WEAK_END.has(wd) && !STOP.has(wd)) freq[wd] = (freq[wd] || 0) + 1;
    const rep = Object.entries(freq).filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]);
    const set = new Set(rep.map(r => r[0]));
    return { html: markRx(/[A-Za-z']{4,}/g, m => set.has(m.toLowerCase()) ? '' : 'none').replace(/<mark class="none">([^<]*)<\/mark>/g, '$1'), stat: rep.length ? 'Three times or more: ' + rep.slice(0, 12).map(([w, n]) => `${w} ×${n}`).join(', ') + '. A motif on purpose, or an echo by accident?' : 'No word comes back three times.' };
  }
  if (lens === 'kit') {
    const K = kitWordSet(); const used = new Set();
    const isKit = w => { const l = w.toLowerCase(); const c = [l, l.replace(/(s|es|ed|ing|ly)$/, ''), l.replace(/(ed|ing)$/, 'e'), l.replace(/ies$/, 'y'), l.replace(/ied$/, 'y')]; return c.some(x => x.length > 3 && K.has(x)); };
    const html = markRx(/[A-Za-z]{4,}/g, m => { if (isKit(m)) { used.add(m.toLowerCase()); return 'b'; } return 'none'; }).replace(/<mark class="none">([^<]*)<\/mark>/g, '$1');
    return { html, stat: `${plural(used.size, 'kit word')} on the page${used.size ? ': ' + [...used].slice(0, 20).join(', ') : ''}. The kit asks for five a day.` };
  }
  const sents = splitSents(text);
  if (lens === 'rhythm') {
    const lens2 = sents.map(countWords); const mx = Math.max(1, ...lens2);
    const flag = lens2.map((n, i) => i >= 2 && Math.abs(n - lens2[i - 1]) <= 2 && Math.abs(n - lens2[i - 2]) <= 2);
    return { html: `<div class="rows">${lens2.map((n, i) => `<div class="r"><span>${i + 1}</span><span class="b${flag[i] ? ' short' : ''}" style="width:${(n / mx * 100).toFixed(1)}%"></span><span>${n}</span></div>`).join('')}</div>`, stat: `${plural(sents.length, 'sentence')}, ${lens2.length ? Math.round(lens2.reduce((a, b) => a + b, 0) / lens2.length) : 0} words on average. Red: a third sentence of about the same length in a row. Never three alike in a row.`, raw: true };
  }
  if (lens === 'endings') {
    const rows = sents.map(s => { const ws = s.match(/[A-Za-z']+/g) || ['']; const last = ws[ws.length - 1]; const weak = WEAK_END.has(last.toLowerCase()); return `<li>${esc(s.slice(0, Math.max(0, s.lastIndexOf(last))))}<mark class="${weak ? '' : 'b'}">${esc(last)}</mark>${esc(s.slice(s.lastIndexOf(last) + last.length))}</li>`; });
    const weakN = sents.filter(s => { const ws = s.match(/[A-Za-z']+/g) || ['']; return WEAK_END.has(ws[ws.length - 1].toLowerCase()); }).length;
    return { html: `<ol style="margin:0;padding-left:1.4em">${rows.join('')}</ol>`, stat: `${weakN} of ${sents.length} sentences end on a small word (red). End on the word that matters most; end on a stress to close, on an unstressed syllable to leave it open.`, raw: true };
  }
  if (lens === 'score') {
    const marks = { ',': 0, ';': 0, ':': 0, '—': 0, '(': 0, '.': 0, '?': 0, '!': 0 };
    for (const ch of String(text).replace(/--/g, '—').replace(/ - /g, ' — ')) if (ch in marks) marks[ch]++;
    const score = paras.map(p => esc(p.replace(/--/g, '—').replace(/[A-Za-z0-9À-ɏ'’]+/g, w => '·'.repeat(Math.min(3, Math.ceil(w.length / 3)))))).join('\n');
    return { html: score, stat: `Commas ${marks[',']} · semicolons ${marks[';']} · colons ${marks[':']} · dashes ${marks['—']} · brackets ${marks['(']} · full stops ${marks['.']} · questions ${marks['?']}. Words become dots so you can see the score: a comma is a breath, a semicolon a held breath, a colon a door, a dash a break in the voice.` };
  }
  if (lens === 'materials') {
    const L = doc.labels || {};
    const html = paras.map(p => (p.match(/[^.!?…]+[.!?…]+["'”’)]*\s*|[^.!?…]+$/g) || []).map(s => { const k = s.trim(); const lab = L[k] || ''; return `<span class="sent${lab ? ' m' + lab : ''}" data-s="${esc(k)}" title="${lab ? esc(lab) : 'unlabelled'}">${esc(s)}</span>`; }).join('')).join('\n');
    const tally = { A: 0, S: 0, T: 0, D: 0, Te: 0 }; let tot = 0;
    for (const s of sents) { const l = L[s]; if (l) { tally[l] += countWords(s); } tot += countWords(s); }
    const bar = Object.entries(tally).map(([k, v]) => `<span class="m${k}" style="display:inline-block;padding:0 6px;border-radius:4px;margin-right:4px">${k} ${tot ? Math.round(v / tot * 100) : 0}%</span>`).join('');
    return { html, stat: `Tap a sentence to cycle its material: A action, S speech, T thought, D description, Te telling. Share by words: ${bar}`, materials: true };
  }
  return { html: esc(text), stat: '' };
}
function vStudio() {
  const docs = allDocs(); const idx = (Store.docs['w-index'] || {}).d || {};
  if (!docs.some(d => d.id === STUDIO.cur)) STUDIO.cur = 'page';
  const cur = docs.find(d => d.id === STUDIO.cur);
  const curGroup = cur.group; const groups = [];
  for (const d of docs) { let g = groups.find(x => x.name === d.group); if (!g) groups.push(g = { name: d.group, items: [], wid: d.wid }); g.items.push(d); }
  const u = unlocked();
  const list = groups.map(g => {
    const open = g.name === curGroup || g.name === 'Start here' || (g.wid && u[g.wid] && currentWeekN() === D.weeks[g.wid].n);
    if (g.name === 'Start here') return g.items.map(d => `<button type="button" class="top" data-doc="${d.id}" aria-current="${d.id === STUDIO.cur}">${esc(d.title)}${idx[d.id] && idx[d.id].n ? ` <span class="small mute">${plural(idx[d.id].n, 'word')}</span>` : ''}</button>`).join('');
    return `<details${open ? ' open' : ''}><summary>${esc(g.name)}</summary>${g.items.map(d => `<button type="button" data-doc="${d.id}" aria-current="${d.id === STUDIO.cur}">${esc(d.title)}${idx[d.id] && idx[d.id].done ? ' <span class="chip blue">done</span>' : idx[d.id] && idx[d.id].n ? ` <span class="small mute">${plural(idx[d.id].n, 'word')}</span>` : ''}</button>`).join('')}</details>`;
  }).join('');
  const doc = Store.doc('w-' + cur.id);
  const w = cur.wid ? D.weeks[cur.wid] : null;
  view.innerHTML = `<div class="studio"><aside class="doclist" aria-label="Your documents">${list}</aside>
  <section class="editor">
    <p class="kicker">${esc(w ? weekLabel(w) + ' · ' + w.title : 'Studio')}</p><h1 style="font-size:34px">${esc(cur.title)}</h1>
    <p class="serif" style="font-size:18px;max-width:44em;margin-top:8px">${md(cur.text)}</p>
    ${cur.items ? `<ol class="small">${cur.items.map(x => `<li>${md(x.replace(/^Test \d+:\s*/, ''))}</li>`).join('')}</ol>` : ''}
    ${cur.id === 'page' && !doc.text ? '<p class="note">Paste the page you gave the course here. It stays private to you, and every drill starts from it.</p>' : ''}
    <textarea id="ed" aria-label="${esc(cur.title)}" placeholder="${cur.id === 'page' ? 'Paste your page' : 'Write here'}">${esc(doc.text || '')}</textarea>
    <div class="row" style="justify-content:space-between;margin-top:8px"><span class="small mute" id="wc"></span><span class="row">
      ${TTS ? '<button type="button" class="btn small" id="say">Read it aloud</button>' : ''}
      ${aiOn() && cur.id !== 'page' && cur.id !== 'awake' && cur.id !== 'commonplace' ? '<button type="button" class="btn small" id="fb">Ask Claude for feedback</button>' : aiOn() && cur.id === 'page' ? '<button type="button" class="btn small" id="fb">Ask Claude to read it</button>' : ''}
      <button type="button" class="btn small" id="cp">Copy</button>
      ${cur.wid ? `<button type="button" class="btn small${idx[cur.id] && idx[cur.id].done ? '' : ' primary'}" id="dn">${idx[cur.id] && idx[cur.id].done ? 'Done ✓' : 'Mark done'}</button>` : ''}</span></div>
    <div class="aiout" id="ai" hidden></div>
    <h3>Lenses</h3><div class="lenses" role="group" aria-label="Lenses">${LENSES.map(([k, l]) => `<button type="button" data-lens="${k}" aria-pressed="${STUDIO.lens === k}">${l}</button>`).join('')}</div>
    <p class="small mute" id="lstat">Each lens marks one thing the course teaches you to check. Choose one.</p><div id="lens"></div>
  </section></div>`;
  const ed = $('#ed');
  const upd = () => { const n = countWords(ed.value); $('#wc').textContent = `${plural(n, 'word')} · ${plural(splitSents(ed.value).length, 'sentence')}`; };
  const drawLens = () => {
    const box = $('#lens'); if (!STUDIO.lens) { box.innerHTML = ''; return; }
    const r = lensView(ed.value, STUDIO.lens, doc);
    $('#lstat').innerHTML = r.stat;
    box.innerHTML = `<div class="lensview"${r.raw ? ' style="white-space:normal"' : ''}>${r.html}</div>`;
    if (r.materials) box.onclick = e => { const s = e.target.closest('.sent'); if (!s) return; const order = ['', 'A', 'S', 'T', 'D', 'Te']; const L = doc.labels || (doc.labels = {}); const k = s.dataset.s; L[k] = order[(order.indexOf(L[k] || '') + 1) % order.length]; if (!L[k]) delete L[k]; Store.touch('w-' + cur.id, 800); drawLens(); };
    else box.onclick = null;
  };
  upd(); drawLens();
  let lensT = null;
  ed.addEventListener('input', () => { doc.text = ed.value; doc.u = Date.now(); Store.touch('w-' + cur.id, 1500); indexDoc(cur.id, ed.value); upd(); clearTimeout(lensT); lensT = setTimeout(drawLens, 400); });
  $$('[data-doc]').forEach(b => b.onclick = () => { STUDIO.cur = b.dataset.doc; vStudio(); });
  $$('[data-lens]').forEach(b => b.onclick = () => { STUDIO.lens = STUDIO.lens === b.dataset.lens ? null : b.dataset.lens; $$('[data-lens]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.lens === STUDIO.lens))); if (!STUDIO.lens) $('#lstat').textContent = 'Each lens marks one thing the course teaches you to check. Choose one.'; drawLens(); });
  $('#cp').onclick = async () => { try { await navigator.clipboard.writeText(ed.value); $('#cp').textContent = 'Copied'; } catch (e) { ed.select(); $('#cp').textContent = 'Select and copy'; } };
  const dn = $('#dn'); if (dn) dn.onclick = () => { const I = Store.doc('w-index'); const d = (I.d || (I.d = {})); const was = d[cur.id] && d[cur.id].done; d[cur.id] = Object.assign({}, d[cur.id] || {}, { done: was ? 0 : Date.now(), n: countWords(ed.value) }); Store.touch('w-index', 300); vStudio(); };
  const say = $('#say'); if (say) say.onclick = async () => {
    if (!TTS) return;
    if (TTS.active && TTS.active()) { TTS.stop().catch(() => {}); return; }
    const text = ed.value.trim(); if (!text) return;
    const lines = []; for (const p of text.split(/\n+/)) { let rest = p.trim(); while (rest.length > 1800) { const cut = rest.lastIndexOf('. ', 1800); const at = cut > 200 ? cut + 1 : 1800; lines.push(rest.slice(0, at)); rest = rest.slice(at).trim(); } if (rest) lines.push(rest); }
    say.textContent = 'Stop reading';
    try { await TTS.speak(lines.slice(0, 100).map(t => ({ text: t })), { voice: SET.voice, rate: SET.rate }); }
    catch (e) {
      const c = e && e.code;
      if (c === 'not_granted' || c === 'unavailable') { TTS = null; say.remove(); }
      else if (c === 'rate_limited') { const o = $('#ai'); o.hidden = false; o.textContent = 'Reading aloud is resting for a moment. Try again shortly.'; }
    }
    finally { if (document.body.contains(say)) say.textContent = 'Read it aloud'; }
  };
  const fb = $('#fb'); if (fb) fb.onclick = () => {
    const text = ed.value.trim(); if (!text) { const o = $('#ai'); o.hidden = false; o.textContent = 'Write something first.'; return; }
    let notes = '';
    if (w) { const ps = w.blocks.filter(b => b.t === 'p').slice(0, 1).map(b => plain(b.x)); const joint = w.blocks.findIndex(b => b.t === 'h2' && /joint/i.test(b.x)); if (joint >= 0) { const jp = w.blocks.slice(joint + 1, joint + 4).filter(b => b.t === 'p').map(b => plain(b.x)); ps.push(plain(w.blocks[joint].x) + ': ' + jp.join(' ')); } notes = ps.join('\n').slice(0, 2500); }
    const page = docText('page').slice(0, 1500);
    const prompt = cur.id === 'page'
      ? `You are a demanding, kind teacher of literary fiction. A student has pasted the single page that a twenty-week course will rewrite every way. Read it closely.\n\nTHE PAGE:\n"""\n${text.slice(0, 12000)}\n"""\n\nReply in plain text, no markdown, under 220 words: first, the five materials (action, speech, thought, description, telling) as rough proportions; then the point of view, tense and distance; then the one most alive sentence, quoted, and why; then the one thing a reader most needs that the page lacks.`
      : `You are a demanding, kind teacher in a twenty-week literary fiction course, giving feedback on one exercise.\n\nTHIS WEEK: ${w ? weekLabel(w) + ': ' + w.title : ''}\nCOURSE NOTES:\n${notes}\n\nTHE EXERCISE: ${plain(cur.text)}${cur.items ? '\n' + cur.items.map(plain).join('\n') : ''}\n\n${page ? `THE STUDENT'S ORIGINAL PAGE (context only):\n${page}\n\n` : ''}THE STUDENT'S DRAFT:\n"""\n${text.slice(0, 14000)}\n"""\n\nReply in plain text, no markdown headings or bold, under 230 words, in four short paragraphs:\n1. Does it do the exercise? Name exactly what was asked (counts, lengths, constraints) and whether the draft does it.\n2. What works: one specific thing, with a short quote.\n3. The one fix that matters most, tied to this week's choice, quoting the sentence it concerns.\n4. Try this: that sentence rewritten to show the fix.`;
    askClaude(prompt, $('#ai'), fb, { modelTier: 'default' });
  };
}

/* ------------------------------------------------------------------ map */
function vMap() {
  const m = D.weeks['lit-map']; const M = Store.doc('map'); M.decide = M.decide || {};
  const axes = m.blocks.find(b => b.t === 'table' && b.rows[0][1] === 'The options');
  const yours = m.blocks.find(b => b.t === 'table' && b.rows[0][1] === 'Your page now');
  const forms = m.blocks.find(b => b.t === 'table' && b.rows[0][0] === 'Form');
  const books = m.blocks.find(b => b.t === 'table' && b.rows[0][0] === 'Book');
  const yp = {}; if (yours) for (const r of yours.rows.slice(1)) yp[r[0]] = r[1];
  const masters = [];
  for (let n = 11; n <= 20; n++) { const w = D.weeks['lit-' + n]; let name = ''; for (const b of w.blocks) { if (b.t === 'h2') { const mm = b.x.match(/The master: (\w+)/); if (mm) name = mm[1]; } if (b.t === 'table' && /^Axis \| (His|Her) habit$/.test(b.rows[0].join(' | '))) masters.push({ name, n, rows: Object.fromEntries(b.rows.slice(1).map(r => [r[0], r[1]])) }); } }
  const axesM = []; for (const ms of masters) for (const k of Object.keys(ms.rows)) if (!axesM.includes(k)) axesM.push(k);
  const S = M.shelf || {};
  view.innerHTML = `<h1>The Map: every choice on one page</h1><p class="serif" style="font-size:19px;max-width:42em;margin-top:10px">${md(m.blocks[0].x)}</p>
  <h2>The axes, and where your page sits</h2><p class="small mute">The course's reading of your page is in the third column. The last column is yours: write the choice you are making now.</p>
  <div class="tbl"><table class="stack"><thead><tr><th>Axis</th><th>The options</th><th>Your page now</th><th>Your decision</th><th>Week</th></tr></thead><tbody>${axes.rows.slice(1).map(r => `<tr><td class="cell0" data-l="Axis">${md(r[0])}</td><td data-l="The options">${md(r[1])}</td><td data-l="Your page now">${md(yp[r[0]] || '')}</td><td data-l="Your decision"><input type="text" data-axis="${esc(r[0])}" value="${esc(M.decide[r[0]] || '')}" placeholder="Decide" aria-label="Your decision on ${esc(plain(r[0]))}"></td><td data-l="Week"><a href="#lit-${esc(r[2].replace(/\D.*$/, ''))}">${esc(r[2])}</a></td></tr>`).join('')}</tbody></table></div>
  <h2>Nine masters side by side</h2><p class="small mute">Each master's card from weeks 11 to 20, axis by axis. Scroll sideways on a narrow screen.</p>
  <div class="tbl"><table class="matrix"><thead><tr><th>Axis</th>${masters.map(x => `<th><a href="#lit-${x.n}">${esc(x.name)}</a><br><span class="small">week ${x.n}</span></th>`).join('')}</tr></thead><tbody>${axesM.map(a => `<tr><td class="cell0">${esc(a)}</td>${masters.map(x => `<td>${md(x.rows[a] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
  <h2>Forms by length</h2>${forms ? tableHTML(forms, 'lit-map') : ''}
  <h2>The shelf</h2><h3>Nine books on the craft</h3><ul class="list">${books.rows.slice(1).map(r => { const id = 'b-' + plain(r[0]).slice(0, 30); return `<li><label class="switch" style="color:var(--ink);font-size:16px"><input type="checkbox" data-shelf="${esc(id)}"${S[id] ? ' checked' : ''}> <span>${md(r[0])}<br><span class="small mute">${md(r[1])}</span></span></label></li>`; }).join('')}</ul>
  ${modelsHTML(m)}`;
}

/* ------------------------------------------------------------------ progress */
function vProgress() {
  const today = dayNum(); const days = Store.doc('log').days || {};
  let seen = 0, mature = 0, learning = 0, total = 0;
  const rows = D.order.map(wid => { const s = weekStats(wid); total += s.total; seen += s.seen; mature += s.mature; learning += s.learning; return [wid, s]; });
  const last30 = Array.from({ length: 30 }, (_, i) => today - 29 + i).map(d => days[dayKey(d)] || [0, 0, 0, 0, 0]);
  const mx = Math.max(1, ...last30.map(d => d[0]));
  const rev = last30.reduce((a, d) => a + d[4], 0), pass = last30.reduce((a, d) => a + d[1], 0);
  const fc = Array.from({ length: 14 }, () => 0);
  for (const wid of D.order) for (const c of D.weeks[wid].cards) { const st = stOf(c.id); if (st) { const k = Math.max(0, st[2] - today); if (k < 14) fc[k]++; } }
  const fmx = Math.max(1, ...fc);
  const conf = Object.entries(P().conf || {}).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const mins = Math.round(Object.values(days).reduce((a, d) => a + (d[3] || 0), 0) / 60000);
  const idx = (Store.docs['w-index'] || {}).d || {}; const doneN = Object.values(idx).filter(x => x.done).length;
  view.innerHTML = `<h1>Progress</h1>
  <div class="stats"><div class="stat"><span class="n">${seen}</span><span class="l">of ${total} cards started</span></div><div class="stat"><span class="n">${mature}</span><span class="l">held three weeks or more</span></div><div class="stat"><span class="n">${rev ? Math.round(pass / rev * 100) + '%' : '–'}</span><span class="l">recalled on review, 30 days (target ${Math.round(SET.retention * 100)}%)</span></div><div class="stat"><span class="n">${mins}</span><span class="l">minutes reviewing</span></div><div class="stat"><span class="n">${totalWords()}</span><span class="l">words written</span></div><div class="stat"><span class="n">${doneN}</span><span class="l">writing tasks done</span></div></div>
  <div class="grid2"><section><h2>Answers a day, last 30 days</h2><div class="vbars" aria-label="Answers per day">${last30.map((d, i) => `<i class="${i === 29 ? 'today' : ''}" style="height:${(d[0] / mx * 100).toFixed(1)}%" title="${esc(dayKey(today - 29 + i))}: ${d[0]}"></i>`).join('')}</div><div class="axis"><span>${esc(dayLabel(today - 29, { weekday: undefined, month: 'short' }))}</span><span>today</span></div></section>
  <section><h2>Due in the next 14 days</h2><div class="vbars">${fc.map((n, i) => `<i class="${i === 0 ? 'today' : ''}" style="height:${(n / fmx * 100).toFixed(1)}%" title="${n}"></i>`).join('')}</div><div class="axis"><span>today ${fc[0]}</span><span>in 13 days ${fc[13]}</span></div></section></div>
  <h2>Week by week</h2><p class="small mute">Dark: held three weeks or more. Light: started. Red: still being learned.</p>
  <div class="chart">${rows.map(([wid, s]) => `<div class="r"><span class="lab"><a href="#${wid}">${esc(weekLabel(D.weeks[wid]).replace('Fiction week', 'Fiction').replace('Kit week', 'Kit'))}</a></span><span class="bar" style="height:10px"><i class="m" style="width:${(s.mature / Math.max(1, s.total) * 100).toFixed(1)}%"></i><i class="y" style="width:${((s.seen - s.mature - s.learning) / Math.max(1, s.total) * 100).toFixed(1)}%"></i><i class="l" style="width:${(s.learning / Math.max(1, s.total) * 100).toFixed(1)}%"></i></span><span class="v">${s.seen}/${s.total}</span></div>`).join('')}</div>
  <h2>What you mix up</h2>${conf.length ? `<ul class="list">${conf.map(([k, n]) => { const [a, b] = k.split(' | '); return `<li><span><b>${md(a)}</b> taken for <b>${md(b)}</b></span><span class="chip red">${n}×</span></li>`; }).join('')}</ul><p class="small mute">Contrast the pair: reread both rows in their table side by side, then run Tell them apart.</p>` : '<p class="small mute">No confusions logged yet. Tell them apart, in Practice, records every wrong pick.</p>'}`;
}

/* ------------------------------------------------------------------ method */
function vMethod() {
  view.innerHTML = `<article class="reader"><h1>How this trainer teaches</h1>
  <p>Both books are built for producing, not recognizing: the kit says cover the right-hand column and say the word; the course says cover the first column and name each option. This trainer keeps that rule and adds the parts of learning science with the strongest evidence.</p>
  <h2>1. Recall, don't reread</h2><p>Every table row becomes a card that asks you to produce the answer: the word from its literal reading, the option from its description, the missing word in a sentence by Hardy or Conrad. Pulling an answer out of memory strengthens it far more than reading it again (Roediger and Karpicke, 2006). Typing the answer, rather than recognizing it, adds the generation effect (Slamecka and Graf, 1978).</p>
  <h2>2. Space it, on a schedule fitted to forgetting</h2><p>Reviews are scheduled by FSRS, the open-source spaced repetition model that Anki also offers; this page runs FSRS-6 with its default parameters. It estimates each card's memory stability and difficulty and brings the card back when your chance of recall falls to your target, ${Math.round(SET.retention * 100)}% by default. Spaced practice beats massed practice across hundreds of studies (Cepeda and others, 2006).</p>
  <h2>3. Relearn to criterion</h2><p>A card you miss comes back in the same session until you get it, then again on later days. Retrieving to a criterion across several sessions, successive relearning, gives durable memory at modest cost (Rawson and Dunlosky, 2011).</p>
  <h2>4. Mix the weeks</h2><p>Reviews interleave weeks, tables and card kinds. Mixing similar categories teaches the differences between them, which is what choosing a point of view or a light word demands (Kornell and Bjork, 2008; Brunmair and Richter, 2019). Tell them apart trains exactly that, and logs your confusions.</p>
  <h2>5. Guess before you read</h2><p>Each week opens with six questions you cannot yet answer. Trying first, and failing, improves learning of what you then read (Richland, Kornell and Kao, 2009). And the wrong answers you were surest of are the ones feedback corrects best (Butterfield and Metcalfe, 2001).</p>
  <h2>6. Wake the image</h2><p>The kit's method is elaboration: decode a word into its root picture, then write a sentence where the picture is awake. Linking a word to its parts and to an image gives it more routes back into memory (Dunlosky and others, 2013, review the evidence for elaboration).</p>
  <h2>7. Practise the real task, with feedback</h2><p>Recall is not writing. Each week's drills go to the Studio, where lenses mark what the course teaches you to check: filter verbs, stock feelings, speech tags, sentence lengths, endings. Claude gives specific feedback on request. Deliberate practice is effortful work on a defined weakness with immediate feedback (Ericsson, Krampe and Tesch-Römer, 1993). Rebuild a passage is Franklin's own exercise from his Autobiography: read a model, hide it, write it back, compare.</p>
  <h2>8. Transfer</h2><p>Practice the way you will use it (Morris, Bransford and Franks, 1977): fresh examples you have never seen, and rewrites of sentences from your own page. Same material, every way, is the course's own method; the trainer only shortens the loop.</p>
  <h2>A day</h2><ol><li>Review first, while answers are still a little hard to reach. That difficulty is desirable (Bjork, 1994).</li><li>Then the week's step: guess, read with the columns covered, add the cards.</li><li>Then write: the next drill, with one lens and, if you like, feedback.</li><li>Five kit words in whatever you write.</li></ol>
  <h2>Sources</h2><ul class="small"><li>Roediger, H. L., and Karpicke, J. D. (2006). Test-enhanced learning. Psychological Science 17(3).</li><li>Slamecka, N. J., and Graf, P. (1978). The generation effect. Journal of Experimental Psychology: Human Learning and Memory 4(6).</li><li>Cepeda, N. J., Pashler, H., Vul, E., Wixted, J. T., and Rohrer, D. (2006). Distributed practice in verbal recall tasks. Psychological Bulletin 132(3).</li><li>Rawson, K. A., and Dunlosky, J. (2011). Optimizing schedules of retrieval practice for durable and efficient learning. Journal of Experimental Psychology: General 140(3).</li><li>Kornell, N., and Bjork, R. A. (2008). Learning concepts and categories: is spacing the "enemy of induction"? Psychological Science 19(6).</li><li>Brunmair, M., and Richter, T. (2019). Similarity matters: a meta-analysis of interleaved learning and its moderators. Psychological Bulletin 145(11).</li><li>Richland, L. E., Kornell, N., and Kao, L. S. (2009). The pretesting effect. Journal of Experimental Psychology: Applied 15(3).</li><li>Butterfield, B., and Metcalfe, J. (2001). Errors committed with high confidence are hypercorrected. Journal of Experimental Psychology: Learning, Memory, and Cognition 27(6).</li><li>Dunlosky, J., Rawson, K. A., Marsh, E. J., Nathan, M. J., and Willingham, D. T. (2013). Improving students' learning with effective learning techniques. Psychological Science in the Public Interest 14(1).</li><li>Ericsson, K. A., Krampe, R. T., and Tesch-Römer, C. (1993). The role of deliberate practice in the acquisition of expert performance. Psychological Review 100(3).</li><li>Morris, C. D., Bransford, J. D., and Franks, J. J. (1977). Levels of processing versus transfer appropriate processing. Journal of Verbal Learning and Verbal Behavior 16(5).</li><li>Bjork, R. A. (1994). Memory and metamemory considerations in the training of human beings. In Metcalfe and Shimamura (eds.), Metacognition.</li><li>FSRS-6: the open-spaced-repetition project's fsrs-rs, default parameters. <a href="https://github.com/open-spaced-repetition/fsrs-rs">github.com/open-spaced-repetition/fsrs-rs</a></li></ul></article>`;
}

/* ------------------------------------------------------------------ setup */
function vSetup() {
  const opt = (v, cur, label) => `<option value="${v}"${String(v) === String(cur) ? ' selected' : ''}>${label}</option>`;
  view.innerHTML = `<h1>Setup and backup</h1>
  <p class="note${Store.note ? ' warn' : ''}">${Store.mode === 'db' ? 'Your progress and writing are saved privately to your Claude account: nobody else who opens this page can read them, the page owner included.' : 'Your progress and writing are saved in this browser only.'} ${esc(Store.note || '')}</p>
  <div class="grid2"><section class="panel"><h3 style="margin-top:0">Reviews</h3>
    <p><label for="s-ret">Target recall</label><select id="s-ret">${[0.8, 0.85, 0.88, 0.9, 0.92, 0.95].map(v => opt(v, SET.retention, Math.round(v * 100) + '%' + (v === 0.9 ? ' (recommended)' : v > 0.92 ? ' (many more reviews)' : ''))).join('')}</select></p>
    <p><label for="s-new">New cards a day</label><input type="number" id="s-new" min="0" max="200" value="${SET.newPerDay}"><span class="small mute">At 25 a day the whole course enters your reviews in about sixteen weeks, which keeps pace with a week a week. Daily reviews then settle at a few times the number of new cards.</span></p>
    <p><label for="s-max">Most reviews in a day</label><input type="number" id="s-max" min="20" max="2000" value="${SET.maxReviews}"></p>
    <p><label for="s-tr">Tracks</label><select id="s-tr">${opt('both', SET.tracks, 'Both books')}${opt('lit', SET.tracks, 'Fiction course only')}${opt('kit', SET.tracks, 'Vocabulary kit only')}</select></p>
    <p><label for="s-ds">A new day starts at</label><select id="s-ds">${[0, 2, 3, 4, 5, 6].map(h => opt(h, SET.dayStart, h + ':00')).join('')}</select></p>
    <p><label for="s-ty">Answers</label><select id="s-ty">${opt('1', SET.typing ? '1' : '0', 'Type them (stronger)')}${opt('0', SET.typing ? '1' : '0', 'Think them, then reveal')}</select></p></section>
  <section class="panel"><h3 style="margin-top:0">Voice and Claude</h3>
    <p><label for="s-vo">Reading voice</label><select id="s-vo">${['buttery', 'airy', 'glassy', 'rounded'].map(v => opt(v, SET.voice, v)).join('')}</select></p>
    <p><label for="s-ra">Reading pace</label><select id="s-ra">${[0.8, 0.9, 1, 1.1, 1.25].map(v => opt(v, SET.rate, v + '×')).join('')}</select></p>
    <p><label class="switch" style="color:var(--ink)"><input type="checkbox" id="s-ai"${SET.ai ? ' checked' : ''}> Offer Claude's feedback and fresh examples (uses your own Claude usage; your text is sent only when you press a Claude button)</label></p>
    <h3>Backup</h3><div class="row"><button type="button" class="btn" id="bk">Download a backup</button><button type="button" class="btn" id="wr">Download my writing</button></div>
    <p class="small mute" style="margin-top:8px">Restore replaces your progress with the file's.</p><input type="file" id="rs" accept=".json,application/json" aria-label="Restore from a backup file"><div id="rsn"></div>
    <h3>Start over</h3><button type="button" class="btn" id="rz">Erase all progress and writing</button><div id="rzn"></div></section></div>`;
  const bind = (id, k, f) => { $(id).onchange = e => saveSetting(k, f(e.target)); };
  bind('#s-ret', 'retention', e => +e.value); bind('#s-new', 'newPerDay', e => Math.max(0, Math.min(200, Math.round(+e.value || 0)))); bind('#s-max', 'maxReviews', e => Math.max(20, Math.min(2000, Math.round(+e.value || 250))));
  bind('#s-tr', 'tracks', e => e.value); bind('#s-ds', 'dayStart', e => +e.value); bind('#s-ty', 'typing', e => e.value === '1'); bind('#s-vo', 'voice', e => e.value); bind('#s-ra', 'rate', e => +e.value); bind('#s-ai', 'ai', e => e.checked);
  const save = async (filename, data, btn) => {
    if (DL) { try { await DL.save({ filename, data }); btn.textContent = 'Saved'; return; } catch (e) { if (e && e.code === 'declined') return; } }
    try { await navigator.clipboard.writeText(data); btn.textContent = 'Copied to clipboard instead'; } catch (e) { btn.textContent = 'Could not save here'; }
  };
  $('#bk').onclick = e => save(`fiction-trainer-backup-${dayKey(dayNum())}.json`, JSON.stringify({ app: 'fiction-course-trainer', v: 1, saved: new Date().toString(), docs: Store.docs }), e.currentTarget);
  $('#wr').onclick = e => { const parts = []; for (const d of allDocs()) { const t = docText(d.id); if (t.trim()) parts.push(`# ${d.title}${d.group && d.group !== 'Start here' ? ' (' + d.group + ')' : ''}\n\n${t.trim()}\n`); } save(`my-writing-${dayKey(dayNum())}.md`, parts.join('\n') || '# Nothing written yet\n', e.currentTarget); };
  $('#rs').onchange = async e => {
    const f = e.target.files && e.target.files[0]; if (!f) return; const note = $('#rsn');
    try { const j = JSON.parse(await f.text()); if (!j || !j.docs || typeof j.docs !== 'object') throw new Error('bad'); note.innerHTML = `<p class="note">This backup has ${Object.keys(j.docs).length} parts. <button type="button" class="btn small" id="rsgo">Replace my progress with it</button></p>`; $('#rsgo').onclick = () => { for (const k of Object.keys(j.docs)) { if (!/^[A-Za-z0-9._~:@+-]{1,180}$/.test(k)) continue; Store.docs[k] = j.docs[k]; Store.touch(k, 200 + Math.random() * 1500); } loadSettings(); SESSION = null; note.innerHTML = '<p class="note">Restored.</p>'; }; }
    catch (err) { note.innerHTML = '<p class="note warn">That file is not a backup from this trainer.</p>'; }
  };
  $('#rz').onclick = () => { $('#rzn').innerHTML = '<p class="note warn">This erases every card, note and draft. <button type="button" class="btn small" id="rzgo">Erase everything</button></p>'; $('#rzgo').onclick = () => { for (const k of Object.keys(Store.docs)) { Store.docs[k] = {}; Store.touch(k, 100 + Math.random() * 1500); } loadSettings(); SESSION = null; go('today'); }; };
}

/* ------------------------------------------------------------------ boot */
async function boot() {
  let bytes = 0; const prog = $('#loadProg');
  const onBytes = n => { bytes += n; if (prog) prog.textContent = `Loading the two books: ${Math.round(bytes / 1024)} KB`; };
  try {
    const [lit, kit] = await Promise.all([loadJSON('data/lit.json', onBytes), loadJSON('data/kit.json', onBytes), Store.init()]);
    D.lit = lit; D.kit = kit; indexData(); loadSettings();
  } catch (e) {
    view.innerHTML = `<div class="loading"><div><p class="serif" style="font-size:22px">The course could not load.</p><p class="small">Reload the page to try again.</p></div></div>`; return;
  }
  setSave(Store.mode === 'db' ? 'Saving to your account' : 'Saving in this browser');
  window.addEventListener('hashchange', route);
  route();
  Promise.all([use('sample'), use('tts'), use('downloads')]).then(([s, t, d]) => {
    AI = s || null; TTS = t || null; DL = d || null;
    if (TTS && TTS.onState) { try { TTS.onState(({ state }) => { const b = $('#say'); if (b) b.textContent = state === 'idle' ? 'Read it aloud' : 'Stop reading'; }); } catch (e) { /* ignore */ } }
    if ((AI || TTS) && /^(practice|studio|setup)$/.test(ROUTE)) route();
  });
}
boot();
}
