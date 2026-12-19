import { chromium } from 'playwright';

const errors = [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('pageerror', e => errors.push('pageerror: ' + e.message));

const shot = (n) => page.screenshot({ path: `test/e2e/shot-${n}.png` });

await page.goto('http://localhost:4173/');
await page.waitForFunction(() => document.querySelector('#statusline').textContent.startsWith('Ready'));
console.log('PASS app init');

// --- ZIP via URL (covers CORS-style fetch path + zip listing) ---
await page.fill('#urlinput', 'http://localhost:4173/fixture.zip');
await page.click('#urlform button');
await page.waitForFunction(() => document.querySelectorAll('#filelist .fentry').length >= 3);
const names = await page.$$eval('#filelist .fentry .name', els => els.map(e => e.textContent));
console.log('PASS zip listing:', names.join(', '));

// --- BSP inside zip ---
await page.click('#filelist .fentry:has-text("mymap.bsp")');
await page.waitForFunction(() => document.querySelectorAll('.covrow').length > 50);
await page.waitForTimeout(1200);
await shot('bsp');
const covInfo = await page.$$eval('.covrow', rows => rows.slice(0, 3).map(r => r.textContent.replace(/\s+/g, ' ').trim()));
console.log('PASS bsp coverage rows:', JSON.stringify(covInfo));
const hud = await page.textContent('.glhud');
console.log('PASS bsp hud:', hud);
// isolate a texture
await page.click('.covrow');
await page.click('#bsp-iso');
await page.waitForTimeout(400);
await shot('bsp-iso');
await page.click('#bsp-iso'); // off
// wireframe
await page.check('#bsp-wire');
await page.waitForTimeout(400);
await shot('bsp-wire');

// --- MDL inside zip ---
await page.click('#filelist .fentry:has-text("armor.mdl")');
await page.waitForFunction(() => document.querySelector('#mdl-skin') !== null);
await page.waitForTimeout(1000);
await shot('mdl');
const frames = await page.$$eval('#mdl-frame option', o => o.length);
console.log('PASS mdl viewer, frame options:', frames);
const hudM = await page.textContent('.glhud');
console.log('PASS mdl hud:', hudM);

// --- audio file in zip ---
await page.click('#filelist .fentry:has-text("test.wav")');
await page.waitForFunction(() => document.querySelector('#viewer audio') !== null);
console.log('PASS audio player rendered');
await page.waitForTimeout(400);

// --- text file ---
await page.click('#filelist .fentry:has-text("readme.txt")');
await page.waitForFunction(() => document.querySelector('.txtviewer') !== null);
const txt = await page.textContent('.txtviewer');
console.log('PASS text viewer:', JSON.stringify(txt.slice(0, 30)));

// --- PAK from disk (file input path) ---
await page.setInputFiles('#fileinput', '/workspace/qviewer/testdata/pak0.pak');
await page.waitForFunction(() => document.querySelectorAll('#filelist .fentry').length > 300);
console.log('PASS pak listing:', (await page.$$eval('#filelist .fentry', e => e.length)), 'entries');
await page.click('#filelist .fentry:has-text("e1m1.bsp")');
await page.waitForFunction(() => document.querySelectorAll('.covrow').length > 50);
await page.waitForTimeout(1200);
await shot('bsp-e1m1');
// wad: gfx.wad inside pak
await page.click('#filelist .fentry:has-text("gfx.wad")');
await page.waitForFunction(() => document.querySelectorAll('#filelist .fentry').length > 100);
const wadEntries = await page.$$eval('#filelist .fentry', els => els.map(e => e.textContent));
console.log('PASS wad listing sample:', wadEntries.slice(0, 3).join(' | '));
// click a plausible texture entry in the wad
await page.click('#filelist .fentry >> nth=0');
await page.waitForTimeout(500);
await shot('wad-entry');
// go back to pak via crumbs
const crumbs = await page.$$('#crumbs .crumb');
await crumbs[crumbs.length - 2].click();
await page.waitForFunction(() => document.querySelectorAll('#filelist .fentry').length > 300);
console.log('PASS breadcrumb navigation');

// --- single bsp loaded directly as top-level file (root archive path) ---
await page.setInputFiles('#fileinput', '/workspace/qviewer/test/e2e/mymap.bsp');
await page.waitForFunction(() => document.querySelector('.covrow') !== null);
await page.waitForTimeout(1000);
console.log('PASS single-file bsp load');
await shot('bsp-single');

// --- BSP2 map from disk (Arcane Dimensions) ---
await page.setInputFiles('#fileinput', '/workspace/qviewer/testdata/ad_candles.bsp');
await page.waitForFunction(() => document.querySelectorAll('.covrow').length > 100);
await page.waitForTimeout(1500);
const fmt = await page.textContent('.viewer-sub');
console.log('PASS bsp2 load:', fmt.slice(0, 60));
await page.selectOption('#bsp-filter', 'linear');
await page.waitForTimeout(300);
await page.selectOption('#bsp-filter', 'mipmap');
await page.waitForTimeout(300);
await page.screenshot({ path: 'test/e2e/shot-bsp2.png' });
console.log('PASS bsp2 filter switching');

// --- 2PSB (big-endian BSP2) from disk ---
await page.setInputFiles('#fileinput', '/workspace/qviewer/testdata/ad_candles_2psb.bsp');
await page.waitForFunction(() => document.querySelector('#viewer .covrow') !== null);
await page.waitForTimeout(1500);
const fmt2 = await page.textContent('.viewer-sub');
console.log('PASS 2psb load:', fmt2.slice(0, 60));
await page.screenshot({ path: 'test/e2e/shot-2psb.png' });

await browser.close();
if (errors.length) {
  console.log('ERRORS:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('ALL E2E PASS');
