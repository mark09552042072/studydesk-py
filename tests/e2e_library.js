// My Library checks (mocked upstream). Run from tests/: node e2e_library.js
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const BASE = 'http://127.0.0.1:5055';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
(async () => {
  const srv = spawn('python3', [path.join(__dirname, 'e2e_server.py')], { stdio: 'ignore', env: Object.assign({}, process.env, { LOGIN_ENABLED: '0' }) });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + '/healthz')).ok) break; } catch {} await new Promise(r => setTimeout(r, 200)); }
  const browser = await chromium.launch();
  const mk = async (w) => { const c = await browser.newContext({ viewport: { width: w, height: 800 } }); const p = await c.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/favicon|404|ERR_|Failed to load resource/.test(m.text())) p.errs.push(m.text()); }); return p; };
  const p = await mk(390);
  await p.goto(BASE + '/library');
  ok(await p.$eval('.pagetitle', e => e.textContent) === 'My Library', 'title');
  ok(await p.$eval('.bnav a[aria-current=page]', e => e.textContent.includes('My Library')), 'bottom bar marks My Library');
  ok((await p.$eval('#paperList', e => e.textContent)).includes('No pinned papers'), 'empty papers message');
  // pin from search
  await p.goto(BASE + '/search?q=coral+bleaching'); await p.waitForSelector('#paperList .pc');
  await p.click('#paperList .pc:first-child .acts .btn >> nth=1'); await p.waitForTimeout(100);
  await p.click('#tImg'); await p.waitForSelector('#imgGrid .ic-card'); await p.click('#imgGrid .ic-card >> nth=0 >> .btn'); await p.waitForTimeout(100);
  await p.goto(BASE + '/library');
  ok(await p.$eval('#nP', e => e.textContent) === '1' && await p.$eval('#nI', e => e.textContent) === '1', 'counts show 1 and 1');
  ok(await p.$$eval('#paperList .pc', n => n.length) === 1, 'pinned paper listed');
  await p.click('#paperList .pc .acts .btn >> nth=1'); await p.waitForSelector('#paperSheet:not([hidden])');
  ok((await p.$eval('#paperSheetBody .citebox', e => e.textContent)).includes('(20'), 'cite text shown');
  await p.click('#paperSheetBody .styles button[data-s=bib]'); ok((await p.$eval('#paperSheetBody .citebox', e => e.textContent)).startsWith('@'), 'BibTeX style');
  await p.evaluate(() => { window.__c = ''; navigator.clipboard.writeText = t => { window.__c = t; return Promise.resolve(); }; });
  await p.click('#paperSheetBody .btn.primary'); await p.waitForTimeout(100); ok((await p.evaluate(() => window.__c)).startsWith('@'), 'Cite copies');
  await p.keyboard.press('Escape');
  await p.click('#lImages'); ok(await p.$$eval('#imgGrid .ic-card', n => n.length) === 1, 'pinned image listed');
  await p.click('#imgGrid .ph'); await p.waitForSelector('#imageSheet:not([hidden])'); ok((await p.$eval('#imageSheetBody .citebox', e => e.textContent)).includes('Source:'), 'credit line'); await p.keyboard.press('Escape');
  await p.click('#imgGrid .ic-card .btn'); await p.waitForTimeout(100);
  ok(await p.$eval('#nI', e => e.textContent) === '0', 'remove image');
  await p.click('#lPapers'); await p.click('#paperList .pc .acts .btn >> nth=2'); await p.waitForTimeout(100);
  ok(await p.$eval('#nP', e => e.textContent) === '0' && (await p.evaluate(() => JSON.parse(localStorage.getItem('studydesk_v2')).projects.g1.papers.length)) === 0, 'remove paper updates storage');
  // projects
  await p.click('#lProjects'); ok(await p.$$eval('#projList .proj', n => n.length) === 1, 'one project');
  await p.click('#newProj'); await p.fill('#nameIn', 'Biology report'); await p.press('#nameIn', 'Enter'); await p.waitForTimeout(100);
  ok(await p.$$eval('#projList .proj', n => n.length) === 2 && (await p.$eval('#projLine', e => e.textContent)) === 'Project: Biology report', 'new project made and in use');
  await p.click('#projList .proj >> nth=0 >> .btn >> nth=0'); await p.waitForTimeout(100);
  ok((await p.$eval('#projLine', e => e.textContent)) === 'Project: My first project', 'switch project');
  await p.click('#projList .proj >> nth=1 >> .btn >> nth=1'); await p.fill('#nameIn', 'Chem'); await p.press('#nameIn', 'Enter'); await p.waitForTimeout(100);
  ok((await p.$eval('#projList', e => e.textContent)).includes('Chem'), 'rename');
  p.on('dialog', d => d.accept());
  await p.click('#projList .proj >> nth=1 >> .btn >> nth=2'); await p.waitForTimeout(100); ok(await p.$$eval('#projList .proj', n => n.length) === 1, 'delete project');
  await p.click('#projList .proj .btn >> nth=2'); ok(await p.$eval('#lStatus', e => !e.hidden), 'cannot delete the last project');
  ok(p.errs.length === 0, 'no errors: ' + p.errs.join(';'));
  for (const w of [320, 390, 768, 1280]) {
    const q = await mk(w); await q.goto(BASE + '/library'); const o = await q.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
    ok(o.s <= o.c, 'no sideways scroll at ' + w); ok(q.errs.length === 0, 'no errors at ' + w);
  }
  await browser.close(); srv.kill();
  console.log(`library checks: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.log('CRASH', e); process.exit(2); });
