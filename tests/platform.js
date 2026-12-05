// Runs the trainer against a mocked claude.use (db, user, sample, tts, downloads).
// Serve the repo root first:  python3 -m http.server 8765    then    node tests/platform.js
const { chromium } = require('playwright');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const URL = process.env.URL || 'http://127.0.0.1:8765/';
const OUT = process.env.OUT || path.join(require('os').tmpdir(), 'fct-shots-platform');
require('fs').mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errors = [];

const MOCK = () => {
  const delay = ms => new Promise(r => setTimeout(r, ms));
  const store = JSON.parse(localStorage.getItem('mockdb') || '{}');
  const save = () => localStorage.setItem('mockdb', JSON.stringify(store));
  window.__writes = 0;
  const db = {
    collection: path => ({
      limit: () => ({ get: async () => { await delay(50); return { docs: Object.keys(store).filter(k => k.startsWith(path + '/')).map(k => Object.freeze({ id: k.slice(path.length + 1), exists: true, data: () => Object.freeze(JSON.parse(JSON.stringify(store[k]))) })) }; } }),
      doc: id => ({ set: async d => { if (typeof d !== 'object' || Array.isArray(d)) throw { code: 'invalid_argument' }; await delay(40); window.__writes++; store[path + '/' + id] = d; save(); } })
    })
  };
  const sample = async (input, opts = {}) => {
    await delay(80);
    const text = 'Mock feedback. It does the exercise. One fix: cut the filter in the second sentence.';
    if (opts.onText) { opts.onText({ text: text.slice(0, 20), delta: '' }); await delay(30); opts.onText({ text, delta: '' }); }
    window.__lastPrompt = String(input);
    return { text, truncated: false };
  };
  sample.json = async input => {
    await delay(80);
    const m = String(input).match(/copied exactly from this list: ([^>]+)>/);
    const names = m ? m[1].split(' | ').map(s => s.trim()) : ['x'];
    return names.slice(0, 6).map((n, i) => ({ text: 'A passage number ' + (i + 1) + ' that shows ' + n.length + ' letters.', answer: n, why: 'Because it shows it.' }));
  };
  const tts = { speak: async () => { await delay(50); return { playedMs: 50 }; }, stop: async () => {}, active: () => false, onState: () => () => {} };
  const downloads = { save: async ({ filename, data }) => { window.__saved = { filename, n: String(data).length }; } };
  window.claude = { use: async name => { await delay(20); return { db, user: { id: async () => 'mockuser1' }, sample, tts, downloads }[name] || null; } };
};

async function answerCard(page, i) {
  const kind = await page.evaluate(() => {
    const b = document.querySelector('#cb'); if (!b) return null;
    if (document.querySelector('#pool')) return 'order';
    if (b.querySelector('.opts .opt[data-i]')) return 'pick';
    if (b.querySelector('form#f')) return b.querySelector('#blank') ? 'cloze' : 'type';
    if (b.querySelector('#chk')) return 'list';
    if (b.querySelector('#show')) return /Compare with the course/.test(b.querySelector('#show').textContent) ? 'rewrite' : 'self';
    return 'other';
  });
  if (kind === 'pick') { const n = await page.$$eval('#cb .opt', o => o.length); await page.click(`#cb .opt >> nth=${i % n}`); }
  else if (kind === 'order') { const n = await page.$$eval('#pool .opt', o => o.length); for (let k = 0; k < n; k++) await page.click('#pool .opt:not([disabled]) >> nth=0'); await page.click('#chk'); }
  else if (kind === 'type' || kind === 'cloze') { await page.fill('#ans', i % 2 ? 'zzzz' : ''); if (i % 2) await page.click('#f button[type=submit]'); else await page.click('#skip'); }
  else if (kind === 'list') { await page.fill('#ans', 'a\nb'); await page.click('#chk'); }
  else if (kind === 'self' || kind === 'rewrite') { await page.fill('#ans', 'The dog barked twice.'); await page.click('#show'); if (await page.$('#aib')) { await page.click('#aib'); await sleep(250); } }
  await sleep(40);
  return kind;
}

(async () => {
  const browser = await chromium.launch();
  for (const vp of [{ width: 1280, height: 900, tag: 'd' }, { width: 390, height: 844, tag: 'm' }]) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, isMobile: vp.tag === 'm', hasTouch: vp.tag === 'm' });
    await ctx.addInitScript(MOCK);
    const page = await ctx.newPage();
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${vp.tag} console.${m.type()}] ${m.text()}`); });
    page.on('pageerror', e => errors.push(`[${vp.tag} pageerror] ${e.message}\n${e.stack}`));
    await page.goto(URL);
    // seed the mock store: three weeks open, 200 new a day
    await page.evaluate(() => { localStorage.setItem('mockdb', JSON.stringify({ 'data/users/mockuser1/profile': { settings: { newPerDay: 200 }, unlocked: { 'lit-2': 1, 'kit-10': 1, 'kit-3': 1, 'lit-11': 1 } } })); });
    await page.reload();
    await page.waitForSelector('#view h1', { timeout: 15000 });
    await sleep(400);
    const save1 = await page.textContent('#saveState');
    if (!/account/.test(save1)) errors.push(`[${vp.tag}] expected account storage, got: ${save1}`);
    await page.goto(URL + '#review'); await sleep(300);
    const kinds = {};
    for (let i = 0; i < 90; i++) {
      if (!(await page.$('#host #cb'))) break;
      const k = await answerCard(page, i);
      kinds[k] = (kinds[k] || 0) + 1;
      if (kinds[k] === 1) await page.screenshot({ path: `${OUT}/${vp.tag}-r-${k}.png` });
      if (!(await page.$('.grades button.sug'))) { errors.push(`[${vp.tag}] no grades for ${k}`); break; }
      await page.keyboard.press('3'); await sleep(30);
    }
    console.log(vp.tag, 'review kinds', JSON.stringify(kinds));
    await sleep(2500);
    const writes = await page.evaluate(() => window.__writes);
    console.log(vp.tag, 'db writes', writes, 'save state:', await page.textContent('#saveState'));
    // studio with Claude + voice
    await page.goto(URL + '#studio'); await sleep(400);
    await page.fill('#ed', 'I saw the dog. I heard it bark. She whispered that it was late.');
    await sleep(200);
    const hasFb = await page.$('#fb'), hasSay = await page.$('#say');
    if (!hasFb) errors.push(`[${vp.tag}] no Claude feedback button in studio`);
    if (!hasSay) errors.push(`[${vp.tag}] no read-aloud button in studio`);
    if (hasFb) { await page.click('#fb'); await sleep(400); const t = await page.textContent('#ai'); if (!/Mock feedback/.test(t)) errors.push(`[${vp.tag}] feedback not shown: ${t}`); }
    if (hasSay) { await page.click('#say'); await sleep(200); }
    await page.screenshot({ path: `${OUT}/${vp.tag}-studio.png` });
    // practice: fresh examples with mocked Claude
    await page.goto(URL + '#practice'); await sleep(300);
    if (!(await page.$('[data-mode=fresh]'))) errors.push(`[${vp.tag}] fresh mode hidden despite Claude`);
    else {
      await page.click('[data-mode=fresh]'); await sleep(200);
      await page.click('#gen'); await sleep(500);
      if (!(await page.$('#fq #cb'))) errors.push(`[${vp.tag}] fresh examples did not start: ` + (await page.textContent('#fo')));
      else { await answerCard(page, 0); await page.screenshot({ path: `${OUT}/${vp.tag}-fresh.png` }); }
    }
    // rebuild compare result
    await page.click('[data-mode=rebuild]'); await sleep(200);
    await page.click('#hide'); await page.fill('#rt', 'They stooped in a curve down into the glow'); await page.click('#cmp'); await sleep(100);
    const hideVisible = await page.isVisible('#hide');
    if (hideVisible) errors.push(`[${vp.tag}] hide button still visible after compare`);
    await page.screenshot({ path: `${OUT}/${vp.tag}-rebuild.png`, fullPage: true });
    // setup: download backup through the downloads capability
    await page.goto(URL + '#setup'); await sleep(300);
    await page.click('#bk'); await sleep(200);
    const saved = await page.evaluate(() => window.__saved);
    if (!saved || !/backup/.test(saved.filename)) errors.push(`[${vp.tag}] backup not saved: ${JSON.stringify(saved)}`);
    // week page with pretest and covers
    await page.goto(URL + '#lit-1'); await sleep(300);
    await page.click('#preB');
    for (let i = 0; i < 6; i++) { await page.waitForSelector('#ph #cb'); await answerCard(page, i); await page.click('#nx'); await sleep(40); }
    await sleep(200);
    await page.screenshot({ path: `${OUT}/${vp.tag}-lit1-after-pretest.png` });
    await page.evaluate(() => document.querySelector('figure.fig').scrollIntoView());
    await page.screenshot({ path: `${OUT}/${vp.tag}-lit1-fig.png` });
    await page.goto(URL + '#lit-9'); await sleep(300);
    await page.evaluate(() => document.querySelector('figure.fig').scrollIntoView());
    await page.screenshot({ path: `${OUT}/${vp.tag}-lit9-fig.png` });
    await page.goto(URL + '#kit-10'); await sleep(300);
    await page.check('[data-cover] >> nth=0'); await sleep(100);
    await page.evaluate(() => document.querySelector('table.covered').scrollIntoView({ block: 'center' }));
    await page.click('table.covered td.cv >> nth=1'); await sleep(100);
    await page.screenshot({ path: `${OUT}/${vp.tag}-kit10-covered.png` });
    await page.goto(URL + '#today'); await sleep(300);
    await page.screenshot({ path: `${OUT}/${vp.tag}-today.png` });
    await page.goto(URL + '#progress'); await sleep(300);
    await page.screenshot({ path: `${OUT}/${vp.tag}-progress.png` });
    await ctx.close();
  }
  console.log('ERRORS:\n' + (errors.join('\n') || 'none'));
  await browser.close();
})().catch(e => { console.error('FATAL', e); console.log('ERRORS so far:\n' + errors.join('\n')); process.exit(1); });
