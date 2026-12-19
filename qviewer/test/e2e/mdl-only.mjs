import { chromium } from 'playwright';
const errors = [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.on('pageerror', e => errors.push(e.message));
await page.goto('http://localhost:4173/');
await page.waitForFunction(() => document.querySelector('#statusline').textContent.startsWith('Ready'));
await page.fill('#urlinput', 'http://localhost:4173/fixture.zip');
await page.click('#urlform button');
await page.waitForFunction(() => document.querySelectorAll('#filelist .fentry').length >= 3);
await page.click('#filelist .fentry:has-text("armor.mdl")');
await page.waitForFunction(() => document.querySelector('#mdl-skin') !== null);
await page.waitForTimeout(1000);
await page.screenshot({ path: 'test/e2e/shot-mdl2.png' });
// also test an animated multi-frame mdl from the pak: soldier
await page.setInputFiles('#fileinput', '/workspace/qviewer/testdata/pak0.pak');
await page.waitForFunction(() => document.querySelectorAll('#filelist .fentry').length > 300);
await page.click('#filelist .fentry:has-text("soldier.mdl")');
await page.waitForFunction(() => document.querySelector('#mdl-skin') !== null);
const frames = await page.$$eval('#mdl-frame option', o => o.length);
console.log('soldier frames:', frames);
await page.waitForTimeout(1500);
await page.screenshot({ path: 'test/e2e/shot-mdl-soldier.png' });
await browser.close();
if (errors.length) { console.log('ERRORS:', errors); process.exit(1); }
console.log('MDL SHOT DONE');
