// End-to-end smoke test of every view at laptop and phone sizes. Serve the repository folder first:
//   python3 -m http.server 8765 --bind 127.0.0.1    then    node tests/smoke.js
const { chromium } = require('playwright');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const URL = process.env.URL || 'http://127.0.0.1:8765/';
const OUT = process.env.OUT || path.join(require('os').tmpdir(), 'fct-shots');
const fs = require('fs');
fs.mkdirSync(OUT, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
const errors = [];
const QA = new Map();
const plainT = x => String(x).replace(/\*\*([^*]+?)\*\*/g, '$1').replace(/\*([^*]+?)\*/g, '$1');
for (const f of ['lit', 'kit']) for (const w of require(path.join(ROOT, 'data', f + '.json')).weeks) for (const c of w.cards) if (c.t === 'type') QA.set(plainT(c.q).replace(/\n/g, '').trim(), plainT(c.a));

async function answerCard(page, i) {
  // Works for any card type: answer, reveal, then grade.
  const kind = await page.evaluate(() => {
    const b = document.querySelector('#cb');
    if (!b) return null;
    if (b.querySelector('.opts .opt[data-i]') && !document.querySelector('#pool')) return 'pick';
    if (document.querySelector('#pool')) return 'order';
    if (b.querySelector('form#f')) return 'type';
    if (b.querySelector('#chk')) return 'list';
    if (b.querySelector('#show')) return 'self';
    return 'other';
  });
  if (kind === 'pick') {
    const n = await page.$$eval('#cb .opt', o => o.length);
    await page.click(`#cb .opt >> nth=${i % n}`);
  } else if (kind === 'order') {
    const n = await page.$$eval('#pool .opt', o => o.length);
    for (let k = 0; k < n; k++) await page.click('#pool .opt:not([disabled]) >> nth=0');
    await page.click('#chk');
  } else if (kind === 'type') {
    if (await page.$('#ans')) {
      // answer right half of the time, from the card data
      const qtext = await page.$eval('#cb .q', e => e.textContent.trim());
      const right = QA.get(qtext);
      if (i % 3 === 2) { await page.click('#skip'); }
      else {
        await page.fill('#ans', i % 3 === 0 && right ? right : 'zzzz');
        await page.click('#f button[type=submit]');
        if (i % 3 === 0 && right) { const v = await page.$eval('#cb .verdict', e => e.className); if (!/good/.test(v)) errors.push('right answer not accepted: ' + qtext + ' => ' + right + ' (' + v + ')'); }
      }
    } else await page.click('#skip');
  } else if (kind === 'list') {
    await page.fill('#ans', 'scene, summary, action\nspeech');
    await page.click('#chk');
  } else if (kind === 'self') {
    await page.fill('#ans', 'a guess');
    await page.click('#show');
  } else return kind;
  await sleep(60);
  return kind;
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[console.${m.type()}] ${m.text()}`); });
  page.on('pageerror', e => errors.push(`[pageerror] ${e.message}\n${e.stack}`));
  page.on('requestfailed', r => errors.push(`[requestfailed] ${r.url()} ${r.failure() && r.failure().errorText}`));
  page.on('request', r => { const u = new globalThis.URL(r.url()); if (/^https?:$/.test(u.protocol) && u.origin !== new globalThis.URL(URL).origin) errors.push(`[other site] ${r.url()}`); });

  await page.goto(URL);
  await page.waitForSelector('#view h1', { timeout: 15000 });
  await page.screenshot({ path: `${OUT}/01-today-empty.png`, fullPage: false });

  // Course list
  await page.goto(URL + '#course'); await sleep(300);
  await page.screenshot({ path: `${OUT}/02-course.png` });

  // Week 1: pretest, then unlock
  await page.goto(URL + '#lit-1'); await sleep(300);
  await page.click('#preB');
  for (let i = 0; i < 6; i++) {
    await page.waitForSelector('#ph #cb');
    const k = await answerCard(page, i);
    await page.waitForSelector('#nx', { timeout: 3000 });
    await page.click('#nx');
    await sleep(50);
  }
  await page.screenshot({ path: `${OUT}/03-lit1-top.png` });
  // cover a table and open a cell
  const cov = await page.$('[data-cover]');
  if (cov) { await cov.check(); await sleep(100); const td = await page.$('table.covered td.cv'); if (td) await td.click(); }
  await page.evaluate(() => document.querySelector('figure.fig') && document.querySelector('figure.fig').scrollIntoView());
  await page.screenshot({ path: `${OUT}/04-lit1-fig.png` });
  await page.click('#unlockB');
  await sleep(200);
  await page.goto(URL + '#kit-1'); await sleep(300);
  await page.click('#unlockB'); await sleep(200);
  for (const w of ['lit-3', 'lit-9', 'lit-2', 'kit-2']) { await page.goto(URL + '#' + w); await sleep(250); await page.click('#unlockB'); await sleep(150); }
  await page.goto(URL + '#lit-9'); await sleep(300);
  await page.evaluate(() => document.querySelector('figure.fig').scrollIntoView());
  await page.screenshot({ path: `${OUT}/05-lit9-shapes.png` });
  await page.goto(URL + '#lit-3'); await sleep(300);
  await page.evaluate(() => document.querySelector('figure.fig').scrollIntoView());
  await page.screenshot({ path: `${OUT}/06-lit3-speeds.png` });

  // Review session
  await page.goto(URL + '#today'); await sleep(300);
  await page.screenshot({ path: `${OUT}/07-today.png` });
  await page.goto(URL + '#setup'); await sleep(200);
  await page.fill('#s-new', '200'); await page.dispatchEvent('#s-new', 'change'); await sleep(100);
  await page.goto(URL + '#review'); await sleep(300);
  const kinds = {};
  for (let i = 0; i < 60; i++) {
    const has = await page.$('#host #cb');
    if (!has) break;
    const k = await answerCard(page, i);
    kinds[k] = (kinds[k] || 0) + 1;
    if (!kinds['shot_' + k]) { kinds['shot_' + k] = 1; await page.screenshot({ path: `${OUT}/r-${k}.png` }); }
    const g = await page.$('.grades button.sug');
    if (!g) { errors.push('no grade buttons for ' + k); break; }
    if (i % 4 === 3) await page.keyboard.press('Enter'); else await page.keyboard.press('3');
    await sleep(40);
  }
  console.log('review kinds', JSON.stringify(kinds));
  await page.click('#endS').catch(() => {});
  await sleep(200);
  await page.screenshot({ path: `${OUT}/08-review-end.png` });

  // Practice modes
  await page.goto(URL + '#practice'); await sleep(300);
  await page.screenshot({ path: `${OUT}/09-practice.png` });
  for (const mode of ['spot', 'roots', 'rewrite', 'awake', 'rebuild']) {
    await page.click(`[data-mode=${mode}]`); await sleep(250);
    if (mode === 'spot' || mode === 'roots') { for (let i = 0; i < 3; i++) { await answerCard(page, i); await page.click('#nx'); await sleep(50); } }
    if (mode === 'rewrite') { await page.click('#rc'); await sleep(100); await answerCard(page, 0); }
    if (mode === 'awake') { await page.click('#aw button >> nth=0'); await page.fill('#at', 'He retracted the hook like a net.'); await page.click('#as'); }
    if (mode === 'rebuild') { await page.click('#hide'); await page.fill('#rt', 'some words the light'); await page.click('#cmp'); }
    await page.screenshot({ path: `${OUT}/p-${mode}.png` });
  }

  // Studio
  await page.goto(URL + '#studio'); await sleep(300);
  await page.fill('#ed', 'I saw the dog. Suddenly the pain came back, and my heart pounded. "Go," she whispered. I felt the light glint on the glass and the pillow was quiet.\nThe bus was late again, slowly, the way it always was. I said nothing. I said nothing. I said nothing at all to her.');
  await sleep(300);
  for (const l of ['materials', 'filter', 'surprise', 'pain', 'stock', 'tags', 'ly', 'repeats', 'kit', 'rhythm', 'endings', 'score']) {
    await page.click(`[data-lens=${l}]`); await sleep(120);
    if (l === 'materials') { await page.click('.sent >> nth=0'); await page.click('.sent >> nth=1'); await page.click('.sent >> nth=1'); await sleep(100); }
    if (['materials', 'kit', 'rhythm', 'score'].includes(l)) await page.screenshot({ path: `${OUT}/s-${l}.png`, fullPage: true });
  }
  await page.$eval('[data-doc="lit-1-d1"]', b => { b.closest('details').open = true; });
  await page.click('[data-doc="lit-1-d1"]').catch(e => errors.push('doc click ' + e.message));
  await sleep(200);
  await page.click('#dn'); await sleep(200);
  await page.screenshot({ path: `${OUT}/10-studio-drill.png` });

  for (const r of ['map', 'progress', 'method', 'setup', 'lit-map', 'kit-10', 'lit-20', 'lit-8']) {
    await page.goto(URL + '#' + r); await sleep(350);
    await page.screenshot({ path: `${OUT}/v-${r}.png` });
    const ov = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (ov > 1) errors.push(`overflow ${ov}px on #${r} at 1280`);
  }
  // setup: change a setting
  await page.goto(URL + '#setup'); await sleep(200);
  await page.selectOption('#s-ret', '0.85');

  // reload to check persistence
  await page.reload(); await page.waitForSelector('#view h1');
  const persisted = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('fct.')).sort());
  console.log('persisted docs', persisted.join(', '));
  await page.goto(URL + '#today'); await sleep(300);
  await page.screenshot({ path: `${OUT}/11-today-after.png` });

  // Phone
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
  const mp = await m.newPage();
  mp.on('pageerror', e => errors.push(`[mobile pageerror] ${e.message}`));
  // copy storage
  const ls = await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)]))));
  await mp.goto(URL); await mp.evaluate(s => { const o = JSON.parse(s); for (const k in o) localStorage.setItem(k, o[k]); }, ls);
  for (const r of ['today', 'review', 'lit-1', 'kit-1', 'lit-9', 'studio', 'practice', 'map', 'progress', 'setup', 'course']) {
    await mp.goto(URL + '#' + r); await mp.reload(); await mp.waitForSelector('#view h1, #view .icard, #view .qbar', { timeout: 10000 }).catch(() => {}); await sleep(300);
    await mp.screenshot({ path: `${OUT}/m-${r}.png` });
    const ov = await mp.evaluate(() => { const bad = []; const W = innerWidth; const clipped = el => { for (let p = el.parentElement; p; p = p.parentElement) { if (/hidden|clip/.test(getComputedStyle(p).overflowX) && p.getBoundingClientRect().right <= W + 1) return true; } return false; }; for (const el of document.querySelectorAll('body *')) { const r = el.getBoundingClientRect(); if (r.width && r.right > W + 1 && !el.closest('.tbl') && !el.closest('.toc') && getComputedStyle(el).position !== 'fixed' && !clipped(el)) bad.push(el.tagName + '.' + el.className + ' ' + Math.round(r.right)); } return { sw: document.documentElement.scrollWidth - W, bad: bad.slice(0, 5) }; });
    if (ov.sw > 1 || ov.bad.length) errors.push(`mobile overflow #${r}: ${JSON.stringify(ov)}`);
  }
  // mobile: more sheet
  await mp.goto(URL + '#today'); await sleep(300);
  await mp.click('#moreBtn'); await sleep(100);
  await mp.screenshot({ path: `${OUT}/m-sheet.png` });

  console.log('ERRORS:\n' + (errors.join('\n') || 'none'));
  await browser.close();
})().catch(e => { console.error('FATAL', e); console.log('ERRORS so far:\n' + errors.join('\n')); process.exit(1); });
