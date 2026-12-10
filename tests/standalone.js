// Checks what makes this a standalone website: saving on the device, backup files (downloads, and the
// share sheet on iPhone), restoring, reading aloud, the feedback request, the manifest and icons,
// offline use, and that nothing is requested from another site.
// Serve the repository folder first:
//   python3 -m http.server 8765 --bind 127.0.0.1    then    node tests/standalone.js
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const URL_ = process.env.URL || 'http://127.0.0.1:8765/';
const OUT = process.env.OUT || path.join(require('os').tmpdir(), 'fct-shots-standalone');
fs.mkdirSync(OUT, { recursive: true });
const ORIGIN = new URL(URL_).origin;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errors = [];
const check = (ok, msg) => { if (!ok) errors.push(msg); };
let offline = false;

// A stand-in for the browser's speech, so the test can hear what would be read aloud.
function fakeSpeech() {
  window.__spoken = [];
  let speaking = false, queued = 0;
  const voices = [{ name: 'Test Voice', lang: 'en-GB' }, { name: 'Voix', lang: 'fr-FR' }];
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; this.rate = 1; this.voice = null; this.lang = ''; } };
  const synth = {
    get speaking() { return speaking; }, get pending() { return queued > 0; },
    getVoices: () => voices,
    speak(u) { window.__spoken.push({ text: u.text, rate: u.rate, voice: u.voice && u.voice.name }); queued++; speaking = true; setTimeout(() => { queued = Math.max(0, queued - 1); if (!queued) speaking = false; if (u.onend) u.onend({}); }, 40); },
    cancel() { queued = 0; speaking = false; },
    addEventListener() {}, removeEventListener() {}
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
}

function watch(page, tag) {
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${tag} console.${m.type()}] ${m.text()}`); });
  page.on('pageerror', e => errors.push(`[${tag} pageerror] ${e.message}`));
  page.on('requestfailed', r => { if (!offline) errors.push(`[${tag} requestfailed] ${r.url()} ${r.failure() && r.failure().errorText}`); });
  page.on('request', r => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && u.origin !== ORIGIN) errors.push(`[${tag} other site] ${r.url()}`); });
}
const h1 = page => page.$eval('#view h1', e => e.textContent.trim());

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.addInitScript(fakeSpeech);
  const page = await ctx.newPage();
  watch(page, 'laptop');

  // First visit, then open week 1 and add its cards.
  await page.goto(URL_);
  await page.waitForSelector('#view h1', { timeout: 15000 });
  check(/Twenty weeks/.test(await h1(page)), 'first visit should show the welcome');
  await page.goto(URL_ + '#lit-1'); await sleep(300);
  await page.click('#unlockB'); await sleep(800);
  check((await page.textContent('#saveState')).trim() === 'Saved on this device', 'save state after a change: ' + await page.textContent('#saveState'));
  const keys = await page.evaluate(() => Object.keys(localStorage).sort());
  check(keys.includes('fct.profile'), 'profile saved in localStorage: ' + keys.join(', '));
  await page.reload(); await page.waitForSelector('#view h1');
  await page.goto(URL_ + '#today'); await sleep(300);
  check(/Today’s session/.test(await h1(page)), 'after reload, week 1 should still be open: ' + await h1(page));

  // Reading voice: only English voices are offered; pick one.
  await page.goto(URL_ + '#setup'); await sleep(300);
  const voiceOpts = await page.$$eval('#s-vo option', o => o.map(x => x.value));
  check(JSON.stringify(voiceOpts) === JSON.stringify(['', 'Test Voice']), 'voice options: ' + JSON.stringify(voiceOpts));
  await page.selectOption('#s-vo', 'Test Voice'); await page.selectOption('#s-ra', '1.1'); await sleep(200);
  check(!(await page.content()).includes('Claude account'), 'setup should not mention a Claude account');
  await page.screenshot({ path: `${OUT}/setup-laptop.png` });

  // Studio: read the page aloud, then copy a feedback request.
  await page.goto(URL_ + '#studio'); await sleep(300);
  const pageText = 'The kettle clicked off. She did not move.\nOutside, the bus went past without stopping, and the window shook in its frame.';
  await page.fill('#ed', pageText); await sleep(300);
  await page.click('#say');
  check((await page.textContent('#say')).trim() === 'Stop reading', 'read-aloud button should offer to stop');
  await sleep(400);
  check((await page.textContent('#say')).trim() === 'Read it aloud', 'read-aloud button should reset when done');
  const spoken = await page.evaluate(() => window.__spoken);
  check(spoken.length === 2 && spoken[0].voice === 'Test Voice' && spoken[0].rate === 1.1 && /kettle/.test(spoken[0].text), 'spoken: ' + JSON.stringify(spoken));
  await page.click('#fb'); await sleep(200);
  let clip = await page.evaluate(() => navigator.clipboard.readText());
  check(/THE PAGE:/.test(clip) && clip.includes('The kettle clicked off.'), 'page feedback request copied');
  check(/Paste it into Claude/.test(await page.textContent('#ai')), 'copy confirmation shown');
  await page.$eval('[data-doc="lit-1-d1"]', b => { b.closest('details').open = true; });
  await page.click('[data-doc="lit-1-d1"]'); await sleep(200);
  await page.fill('#ed', 'A scene in five sentences. He came in. She looked up.'); await sleep(200);
  await page.click('#fb'); await sleep(200);
  clip = await page.evaluate(() => navigator.clipboard.readText());
  check(/THE STUDENT'S DRAFT:/.test(clip) && /THE EXERCISE:/.test(clip), 'drill feedback request copied');
  await page.screenshot({ path: `${OUT}/studio-laptop.png` });

  // Backups download as files.
  await page.goto(URL_ + '#setup'); await sleep(300);
  const [bk] = await Promise.all([page.waitForEvent('download'), page.click('#bk')]);
  const bkName = bk.suggestedFilename(), bkPath = path.join(OUT, bkName); await bk.saveAs(bkPath);
  check(/^fiction-trainer-backup-\d{4}-\d{2}-\d{2}\.json$/.test(bkName), 'backup name ' + bkName);
  const backup = JSON.parse(fs.readFileSync(bkPath, 'utf8'));
  check(backup.app === 'fiction-course-trainer' && backup.docs.profile && backup.docs['w-page'], 'backup holds progress and writing');
  const [wr] = await Promise.all([page.waitForEvent('download'), page.click('#wr')]);
  const wrPath = path.join(OUT, wr.suggestedFilename()); await wr.saveAs(wrPath);
  const writing = fs.readFileSync(wrPath, 'utf8');
  check(/^my-writing-.*\.md$/.test(wr.suggestedFilename()) && writing.includes('The kettle clicked off.') && writing.includes('He came in.'), 'writing download');

  // Erase, then restore the backup.
  await page.click('#rz'); await page.click('#rzgo'); await sleep(2000);
  await page.reload(); await page.waitForSelector('#view h1');
  await page.goto(URL_ + '#today'); await sleep(300);
  check(/Twenty weeks/.test(await h1(page)), 'after erasing, the welcome should return: ' + await h1(page));
  await page.goto(URL_ + '#setup'); await sleep(300);
  await page.setInputFiles('#rs', bkPath); await page.waitForSelector('#rsgo');
  await page.click('#rsgo'); await sleep(2000);
  check(/Restored/.test(await page.textContent('#rsn')), 'restore confirmation');
  await page.reload(); await page.waitForSelector('#view h1');
  await page.goto(URL_ + '#today'); await sleep(300);
  check(/Today’s session/.test(await h1(page)), 'after restoring, week 1 should be open again: ' + await h1(page));

  // Manifest and icons.
  const man = await (await page.request.get(URL_ + 'manifest.webmanifest')).json();
  check(man.start_url === './' && man.scope === './' && man.display === 'standalone', 'manifest basics');
  for (const src of man.icons.map(i => i.src).concat(['apple-touch-icon.png', 'favicon-32.png', 'favicon.svg'])) {
    const r = await page.request.get(URL_ + src);
    check(r.ok() && /image\//.test(r.headers()['content-type'] || ''), `icon ${src}: ${r.status()} ${r.headers()['content-type']}`);
  }

  // Offline: once the service worker has saved the app, it opens with no network.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  let cached = false;
  for (let i = 0; i < 50 && !cached; i++) { cached = await page.evaluate(async () => { const c = await caches.open('fct-v1'); return !!(await c.match('data/kit.json')) && !!(await c.match('app.js')); }); if (!cached) await sleep(200); }
  check(cached, 'service worker cached the app');
  const cacheNames = await page.evaluate(() => caches.keys());
  check(cacheNames.every(n => n.startsWith('fct-')), 'caches: ' + cacheNames.join(', '));
  offline = true; await ctx.setOffline(true);
  await page.goto(URL_ + '#review'); await page.reload();
  await page.waitForSelector('#view h1, #host #cb', { timeout: 15000 }).catch(() => errors.push('offline: the app did not open'));
  const offlineFaces = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter(f => f.style === 'normal' && /^U\+0-FF/i.test(f.unicodeRange)).map(f => f.family + ' ' + f.status); });
  check(offlineFaces.length === 2 && offlineFaces.every(f => / loaded$/.test(f)), 'offline fonts: ' + offlineFaces.join(', '));
  await page.screenshot({ path: `${OUT}/offline-review.png` });
  await ctx.setOffline(false); offline = false;

  // iPhone: backups go through the share sheet.
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  await m.addInitScript(fakeSpeech);
  await m.addInitScript(() => { navigator.canShare = () => true; navigator.share = async d => { window.__shared = (window.__shared || []).concat(d.files.map(f => f.name + ' ' + f.type)); }; });
  const mp = await m.newPage(); watch(mp, 'phone');
  await mp.goto(URL_ + '#setup'); await mp.waitForSelector('#bk');
  await mp.click('#bk'); await sleep(200);
  const shared = await mp.evaluate(() => window.__shared || []);
  check(shared.length === 1 && /^fiction-trainer-backup-.*\.json application\/json$/.test(shared[0]), 'iPhone share: ' + JSON.stringify(shared));
  check((await mp.textContent('#bk')).trim() === 'Saved', 'iPhone backup button says Saved');
  await mp.screenshot({ path: `${OUT}/setup-phone.png`, fullPage: true });

  console.log('checked', URL_);
  console.log('ERRORS:\n' + (errors.join('\n') || 'none'));
  await browser.close();
  process.exit(errors.length ? 1 : 0);
})().catch(e => { console.error('FATAL', e); console.log('ERRORS so far:\n' + errors.join('\n')); process.exit(1); });
