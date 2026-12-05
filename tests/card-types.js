// Leaves only order, cloze and list cards new, to exercise those card types.
// Serve the repo root first:  python3 -m http.server 8765    then    node tests/card-types.js
const { chromium } = require('playwright');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const URL = process.env.URL || 'http://127.0.0.1:8765/';
const OUT = process.env.OUT || path.join(require('os').tmpdir(), 'fct-shots-cards');
require('fs').mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errors = [];
const kit = require(path.join(ROOT, 'data', 'kit.json')), lit = require(path.join(ROOT, 'data', 'lit.json'));

(async () => {
  const browser = await chromium.launch();
  for (const vp of [{ width: 1280, height: 900, tag: 'd' }, { width: 390, height: 844, tag: 'm' }]) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, isMobile: vp.tag === 'm', hasTouch: vp.tag === 'm' });
    const page = await ctx.newPage();
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${vp.tag} console.${m.type()}] ${m.text()}`); });
    page.on('pageerror', e => errors.push(`[${vp.tag} pageerror] ${e.message}\n${e.stack}`));
    await page.goto(URL);
    const today = Math.floor(Date.now() / 864e5);
    const seed = {};
    for (const w of [...kit.weeks.filter(w => w.id === 'kit-10' || w.id === 'kit-3'), ...lit.weeks.filter(w => w.id === 'lit-1')]) {
      const c = {};
      for (const card of w.cards) if (!['order', 'cloze', 'list'].includes(card.t)) c[card.id] = [20, 5, today + 30, Date.now() - 864e5, 1, 0, 2];
      seed['fct.c-' + w.id] = JSON.stringify({ c });
    }
    seed['fct.profile'] = JSON.stringify({ settings: { newPerDay: 100 }, unlocked: { 'kit-10': 1, 'lit-1': 1, 'kit-3': 1 } });
    await page.evaluate(s => { localStorage.clear(); for (const k in s) localStorage.setItem(k, s[k]); }, seed);
    await page.goto(URL + '#review'); await page.reload(); await page.waitForSelector('#host #cb', { timeout: 10000 });
    const kinds = {};
    for (let i = 0; i < 30; i++) {
      if (!(await page.$('#host #cb'))) break;
      const kind = await page.evaluate(() => document.querySelector('#pool') ? 'order' : document.querySelector('#blank') ? 'cloze' : document.querySelector('#chk') ? 'list' : 'other');
      kinds[kind] = (kinds[kind] || 0) + 1;
      if (kind === 'order') {
        if (kinds.order === 1) await page.screenshot({ path: `${OUT}/${vp.tag}-order-before.png` });
        const n = await page.$$eval('#pool .opt', o => o.length);
        for (let k = 0; k < n; k++) await page.click('#pool .opt:not([disabled]) >> nth=0');
        await page.click('#chk');
      } else if (kind === 'cloze') {
        if (kinds.cloze === 1) { await page.click('#hintB'); await page.screenshot({ path: `${OUT}/${vp.tag}-cloze-before.png` }); }
        await page.fill('#ans', 'zzz'); await page.click('#f button[type=submit]');
      } else if (kind === 'list') {
        await page.fill('#ans', 'gleam, glint\nglitter'); await page.click('#chk');
      } else { await page.keyboard.press('Enter'); }
      await sleep(60);
      if (kinds[kind] === 1) await page.screenshot({ path: `${OUT}/${vp.tag}-${kind}-after.png`, fullPage: vp.tag === 'm' });
      if (!(await page.$('.grades'))) { errors.push(`[${vp.tag}] no grades on ${kind}`); break; }
      await page.keyboard.press('3'); await sleep(40);
    }
    console.log(vp.tag, JSON.stringify(kinds));
    await ctx.close();
  }
  console.log('ERRORS:\n' + (errors.join('\n') || 'none'));
  await browser.close();
})().catch(e => { console.error('FATAL', e); console.log(errors.join('\n')); process.exit(1); });
