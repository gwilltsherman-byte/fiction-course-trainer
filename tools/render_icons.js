// Draws the app's PNG icons from tools/icon.svg (full bleed) and favicon.svg (rounded).
// usage, from the repository folder: node tools/render_icons.js   (needs Playwright)
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const square = fs.readFileSync(path.join(__dirname, 'icon.svg'), 'utf8');
const rounded = fs.readFileSync(path.join(root, 'favicon.svg'), 'utf8');
const outputs = [
  ['apple-touch-icon.png', 180, square],
  ['icon-192.png', 192, square],
  ['icon-512.png', 512, square],
  ['icon-maskable-512.png', 512, square],
  ['favicon-32.png', 32, rounded],
];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const [name, size, svg] of outputs) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<!doctype html><body style="margin:0">${svg.replace('<svg ', `<svg width="${size}" height="${size}" style="display:block" `)}</body>`);
    await page.screenshot({ path: path.join(root, name), omitBackground: true });
    console.log(name, size);
  }
  await browser.close();
})();
