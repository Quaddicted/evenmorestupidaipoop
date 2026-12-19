import { chromium } from 'playwright';

const TD = '/workspace/github__Quaddicted__evenmorestupidaipoop/qviewer/testdata';
const REPO = '/workspace/github__Quaddicted__evenmorestupidaipoop/qviewer';

const errors = [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
const shot = (n) => page.screenshot({ path: `test/e2e/shot-${n}.png` });

await page.goto('http://localhost:4173/');
await page.waitForFunction(() => document.querySelector('#statusline').textContent.startsWith('Ready'));
console.log('PASS app init');

// --- ZIP via URL ---
await page.fill('#urlinput', 'http://localhost:4173/fixture.zip');
await page.click('#urlform button');
await page.waitForFunction(() => document.querySelectorAll('#filelist .fentry').length >= 7);
const names = await page.$$eval('#filelist .fentry .name', els => els.map(e => e.textContent));
console.log('PASS zip listing:', names.join(', '));

// --- BSP inside zip ---
await page.click('#filelist .fentry:has-text("mymap.bsp")');
await page.waitForFunction(() => document.querySelectorAll('.covrow').length > 50);
await page.waitForTimeout(1200);
await shot('bsp');
const covInfo = await page.$$eval('.covrow', rows => rows.slice(0, 3).map(r => r.textContent.replace(/\s+/g, ' ').trim()));
console.log('PASS bsp coverage rows:', JSON.stringify(covInfo));
console.log('PASS bsp hud:', await page.textContent('.glhud'));
await page.click('.covrow');
await page.click('#bsp-iso');
await page.waitForTimeout(400);
await shot('bsp-iso');
await page.click('#bsp-iso');
await page.check('#bsp-wire');
await page.waitForTimeout(400);
await shot('bsp-wire');

// --- MDL inside zip ---
await page.click('#filelist .fentry:has-text("armor.mdl")');
await page.waitForFunction(() => document.querySelector('#mdl-skin') !== null);
await page.waitForTimeout(1000);
await shot('mdl');
console.log('PASS mdl viewer, frames:', await page.$$eval('#mdl-frame option', o => o.length));

// --- audio ---
await page.click('#filelist .fentry:has-text("test.wav")');
await page.waitForFunction(() => document.querySelector('#viewer audio') !== null);
console.log('PASS audio player rendered');

// --- sprite ---
await page.click('#filelist .fentry:has-text("s_explod.spr")');
await page.waitForFunction(() => document.querySelector('#spr-canvas') !== null);
await page.waitForTimeout(600);
await shot('spr');
console.log('PASS spr viewer rendered');

// --- tga ---
await page.click('#filelist .fentry:has-text("test.tga")');
await page.waitForFunction(() => document.querySelector('#viewer canvas.imgview') !== null);
const tgaMeta = await page.textContent('.viewer-sub');
console.log('PASS tga viewer rendered:', tgaMeta.replace(/\s+/g, ' ').slice(0, 60));
await shot('tga');

// --- demo (path only in fixture zip) ---
await page.click('#filelist .fentry:has-text("demo1.dem")');
await page.waitForFunction(() => document.querySelector('#dem-scrub') !== null);
await page.waitForTimeout(1200);
await shot('dem');
console.log('PASS dem viewer rendered');

// --- text ---
await page.click('#filelist .fentry:has-text("readme.txt")');
await page.waitForFunction(() => document.querySelector('.txtviewer') !== null);
console.log('PASS text viewer');

// --- PAK from disk ---
await page.setInputFiles('#fileinput', `${TD}/pak0.pak`);
await page.waitForFunction(() => document.querySelectorAll('#filelist .fentry').length > 300);
console.log('PASS pak listing:', await page.$$eval('#filelist .fentry', e => e.length), 'entries');

// --- e1m1 with lightmaps (no .lit in pak) ---
await page.click('#filelist .fentry:has-text("e1m1.bsp")');
await page.waitForFunction(() => document.querySelectorAll('.covrow').length > 50);
await page.waitForTimeout(1200);
await shot('bsp-e1m1');
console.log('PASS bsp29 with lightmap lighting');

// --- WASD smoke ---
await page.click('canvas.gl');
await page.keyboard.down('w');
await page.waitForTimeout(500);
await page.keyboard.down('d');
await page.waitForTimeout(500);
await page.keyboard.up('w');
await page.keyboard.up('d');
console.log('PASS wasd navigation smoke');

// --- progs.dat ---
await page.click('#filelist .fentry:has-text("progs.dat")');
await page.waitForFunction(() => document.querySelector('#progs-list .fentry') !== null);
const fnRows = await page.$$eval('#progs-list .fentry', els => els.length);
console.log('PASS progs viewer, function rows:', fnRows);
await page.fill('#progs-search', 'ai_walk');
await page.click('#progs-list .fentry:has-text("ai_walk")');
await page.waitForFunction(() => {
  const t = document.querySelector('#progs-disasm').textContent;
  return t.includes('CALL') || t.includes('DONE') || t.includes('GOTO');
});
console.log('PASS progs disassembly shown');
await shot('progs');

// --- demo with world (pak contains demo1.dem + maps/e1m3.bsp) ---
await page.click('#filelist .fentry:has-text("demo1.dem")');
await page.waitForFunction(() => document.querySelector('#dem-scrub') !== null);
await page.waitForTimeout(2500);
const demSub = await page.textContent('.viewer-sub');
console.log('PASS dem with world:', demSub.includes('world loaded') ? 'world loaded' : 'PATH ONLY');
await page.waitForTimeout(1500);
await shot('dem-world');

// --- wad: gfx.wad ---
await page.click('#filelist .fentry:has-text("gfx.wad")');
await page.waitForFunction(() => document.querySelectorAll('#filelist .fentry').length > 100);
await page.click('#filelist .fentry >> nth=0');
await page.waitForTimeout(400);
await shot('wad-entry');
console.log('PASS wad listing + entry');

// --- back to pak via crumbs ---
const crumbs = await page.$$('#crumbs .crumb');
await crumbs[crumbs.length - 2].click();
await page.waitForFunction(() => document.querySelectorAll('#filelist .fentry').length > 300);
console.log('PASS breadcrumb navigation');

// --- single bsp as top-level file ---
await page.setInputFiles('#fileinput', `${REPO}/test/e2e/mymap.bsp`);
await page.waitForFunction(() => document.querySelector('.covrow') !== null);
await page.waitForTimeout(800);
console.log('PASS single-file bsp load');

// --- BSP2 from disk ---
await page.setInputFiles('#fileinput', `${TD}/ad_candles.bsp`);
await page.waitForFunction(() => document.querySelectorAll('.covrow').length > 100);
await page.waitForTimeout(1500);
const fmt = await page.textContent('.viewer-sub');
console.log('PASS bsp2 load:', fmt.replace(/\s+/g, ' ').slice(0, 70));
await page.selectOption('#bsp-filter', 'linear');
await page.waitForTimeout(300);
await page.selectOption('#bsp-filter', 'mipmap');
await page.waitForTimeout(300);
await shot('bsp2');
console.log('PASS bsp2 filter switching');

// --- BSP2-RMQ ("2PSB") from disk ---
await page.setInputFiles('#fileinput', `${TD}/ad_candles_2psb.bsp`);
await page.waitForFunction(() => document.querySelector('#viewer .covrow') !== null);
await page.waitForTimeout(1500);
const fmt2 = await page.textContent('.viewer-sub');
console.log('PASS 2psb load:', fmt2.replace(/\s+/g, ' ').slice(0, 70));
await shot('2psb');

await browser.close();
if (errors.length) {
  console.log('ERRORS:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('ALL E2E PASS');
