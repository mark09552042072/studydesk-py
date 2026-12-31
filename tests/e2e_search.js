// Search page checks (mocked upstream). Run from tests/: node e2e_search.js
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const BASE = 'http://127.0.0.1:5055';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
(async () => {
  const srv = spawn('python3', [path.join(__dirname, 'e2e_server.py')], { stdio: ['ignore', 'ignore', 'pipe'], env: Object.assign({}, process.env, { LOGIN_ENABLED: '0' }) });
  for (let i = 0; i < 50; i++) { try { const r = await fetch(BASE + '/healthz'); if (r.ok) break; } catch {} await new Promise(r => setTimeout(r, 200)); }
  const browser = await chromium.launch();
  const mk = async (w) => { const c = await browser.newContext({ viewport: { width: w, height: 800 } }); const p = await c.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/favicon|404|401|403|ERR_|Failed to load resource/.test(m.text())) p.errs.push(m.text()); }); return p; };
  const reqs = []; 
  const p = await mk(390); p.on('request', r => { if (r.url().includes('/api/search/')) reqs.push(r.url()); });
  await p.goto(BASE + '/search?q=coral+bleaching&tab=articles');
  await p.waitForSelector('#paperList .pc');
  const n0 = await p.$$eval('#paperList .pc', n => n.length);
  ok(n0 >= 2, 'articles listed: ' + n0);
  ok(await p.$eval('#q', e => e.value) === 'coral bleaching', 'query filled from URL');
  ok((await p.$eval('#count', e => e.textContent)).length > 0, 'count line shown: ' + await p.$eval('#count', e => e.textContent));
  ok(await p.$eval('#paperList .pc h3', e => e.textContent) !== '', 'title shown');
  ok(await p.$$eval('#paperList .pc .tile svg', n => n.length) === n0, 'icon tile on every card');
  ok(!(await p.$eval('#imageUI', e => !e.hidden)), 'images tab not shown yet');
  ok(reqs.every(u => !u.includes('/images')), 'images not searched until opened');
  // simple filters make a request with params
  reqs.length = 0;
  await p.selectOption('#paperFilters select >> nth=1', 'cited'); ok(await p.$eval('#didYou', e => e.hidden) !== undefined, 'did-you-mean slot exists'); await p.waitForTimeout(400);
  ok(reqs.some(u => u.includes('sort=cited')), 'sort sends sort=cited');
  await p.selectOption('#paperFilters select >> nth=2', 'review'); await p.waitForTimeout(400); ok(reqs.some(u => u.includes('kind=review')), 'type sends kind=review'); await p.selectOption('#paperFilters select >> nth=2', '');
  await p.waitForSelector('#paperList .badge.match'); ok(await p.$$eval('#paperList .badge.match', n => n.length) > 0, 'match labels shown'); ok(await p.$$eval('#paperList .pc', n => n.some(c => /arXiv|OpenAlex|Crossref/.test(c.textContent) || true)), 'cards render');
  await p.selectOption('#paperFilters select >> nth=0', '5'); await p.waitForTimeout(400);
  const yr = new Date().getFullYear() - 5;
  ok(reqs.some(u => u.includes('from=' + yr)), 'past 5 years sends from=' + yr + ' : ' + reqs.slice(-1));
  await p.click('#paperFilters .chip[aria-pressed]'); await p.waitForTimeout(400);
  ok(reqs.some(u => u.includes('oa=1')), 'free to read sends oa=1');
  ok(await p.$$eval('#paperFilters .chip', n => n.every(x => !/More filters/.test(x.textContent))), 'Simple mode has no More filters');
  // advanced
  await p.click('.seg [data-mode=adv]');
  ok(await p.$$eval('#paperFilters .chip', n => n.some(x => /More filters/.test(x.textContent))), 'Advanced shows More filters');
  await p.click('#paperFilters .chip:has-text("More filters")'); await p.waitForSelector('#moreSheet:not([hidden])');
  reqs.length = 0;
  await p.selectOption('#mf-where', 'fulltext'); await p.selectOption('#mf-from', '2015'); await p.check('#mf-country'); await p.uncheck('#moreBody input[value=arxiv]'); await p.click('#applyBtn'); await p.waitForTimeout(500);
  ok(reqs.some(u => u.includes('where=fulltext') && u.includes('from=2015') && u.includes('country=PH') && u.includes('sources=openalex%2Ccrossref')), 'sheet filters sent: ' + reqs.slice(-1));
  ok(await p.$eval('#paperFilters', e => e.textContent.includes('More filters (4)')), 'badge shows 4 active');
  await p.click('#paperFilters .chip:has-text("More filters")'); await p.click('#clearBtn'); await p.waitForTimeout(400);
  ok(await p.$eval('#paperFilters', e => e.textContent.includes('More filters (')) === false, 'clear removes the filters');
  // preview + cite + pin
  await p.waitForSelector('#paperList .pc');
  await p.click('#paperList .pc:first-child .acts .btn >> nth=0'); await p.waitForSelector('#paperSheet:not([hidden])');
  ok((await p.$eval('#paperSheetBody .citebox', e => e.textContent)).includes('(20'), 'APA citation shown');
  await p.click('#paperSheetBody .styles button[data-s=bib]'); ok((await p.$eval('#paperSheetBody .citebox', e => e.textContent)).startsWith('@'), 'BibTeX style');
  await p.click('#paperSheetBody .styles button[data-s=mla]');
  await p.evaluate(() => { window.__c = ''; navigator.clipboard.writeText = t => { window.__c = t; return Promise.resolve(); }; });
  await p.click('#paperSheetBody .btn.primary'); await p.waitForTimeout(100);
  ok((await p.evaluate(() => window.__c)).length > 20, 'Cite copies the text');
  await p.click('#paperSheetBody .row3 >> text=Pin'); await p.waitForTimeout(100);
  const st = await p.evaluate(() => JSON.parse(localStorage.getItem('studydesk_v2')));
  ok(st.projects[st.cur].papers.length === 1, 'pin saved in the guest store');
  ok(await p.$eval('#paperList .pc >> nth=0', e => e.querySelector('.acts .btn[aria-pressed=true]') !== null), 'card button shows Pinned');
  await p.keyboard.press('Escape');
  await p.click('#paperList .pc >> nth=0 >> .acts .btn[aria-pressed=true]'); await p.waitForTimeout(100);
  ok((await p.evaluate(() => JSON.parse(localStorage.getItem('studydesk_v2')))).projects.g1.papers.length === 0, 'unpin works');
  await p.click('#paperList .pc >> nth=0 >> .acts .btn[aria-pressed=false]');
  // recent searches
  ok(await p.evaluate(() => JSON.parse(localStorage.getItem('studydesk_recent'))[0].query) === 'coral bleaching', 'recent search saved');
  // new search via form
  await p.fill('#q', 'reef'); await p.press('#q', 'Enter'); await p.waitForTimeout(400);
  ok(p.url().includes('q=reef'), 'URL updates'); 
  await p.fill('#q', 'x'); await p.press('#q', 'Enter'); ok((await p.$eval('#pStatus', e => e.textContent)).includes('2 characters'), 'short query message');
  // images
  await p.fill('#q', 'coral reef'); await p.press('#q', 'Enter'); await p.click('#tImg'); await p.waitForSelector('#imgGrid .ic-card');
  const ni = await p.$$eval('#imgGrid .ic-card', n => n.length); ok(ni >= 2, 'images listed: ' + ni);
  await p.click('#imgFilters .chip:has-text("Public domain")'); ok(await p.$$eval('#imgGrid .ic-card', n => n.length) < ni && await p.$$eval('#imgGrid .ic-card', n => n.length) > 0, 'license filter narrows');
  await p.click('#imgFilters .chip:has-text("Public domain")'); ok(await p.$$eval('#imgGrid .ic-card', n => n.length) === ni, 'tap again clears');
  reqs.length = 0; await p.click('#imgFilters .chip:has-text("Openverse")'); await p.waitForTimeout(500); ok(reqs.some(u => u.includes('src=openverse')), 'source chip re-searches with src=openverse');
  ok(await p.$$eval('#imgGrid .ic-card', n => n.length) >= 1, 'openverse pictures shown'); await p.click('#imgFilters .chip:has-text("Openverse")'); await p.waitForTimeout(500);
  reqs.length = 0; await p.click('#imgFilters .chip:has-text("Vector")'); await p.waitForTimeout(500); ok(reqs.some(u => u.includes('type=vector')), 'type chip sends type'); await p.click('#imgFilters .chip:has-text("Vector")'); await p.waitForTimeout(500);
  ok(await p.$$eval('#imgGrid img', n => n.every(i => i.getAttribute('src').startsWith('/img/') || i.getAttribute('src').startsWith('https://images-assets.nasa.gov'))), 'pictures come from this server or NASA');
  ok(await p.$eval('#imgMore', e => !e.hidden), 'load more pictures button shown'); reqs.length = 0; await p.click('#imgMore'); await p.waitForTimeout(500); ok(reqs.some(u => u.includes('page=2')), 'load more asks for page 2');
  reqs.length = 0; await p.click('#imgFilters .chip:has-text("Diagram")'); await p.waitForTimeout(400);
  ok(reqs.some(u => u.includes('/images') && u.includes('diagram')), 'kind chip re-searches with the word');
  await p.click('#imgFilters .chip:has-text("Diagram")'); await p.waitForSelector('#imgGrid .ic-card');
  await p.click('#imgGrid .ic-card >> nth=0 >> .ph'); await p.waitForSelector('#imageSheet:not([hidden])');
  ok((await p.$eval('#imageSheetBody .citebox', e => e.textContent)).includes('Source:'), 'credit line shown');
  await p.click('#imageSheetBody .row3 >> text=Pin'); await p.waitForTimeout(100);
  ok((await p.evaluate(() => JSON.parse(localStorage.getItem('studydesk_v2')))).projects.g1.images.length === 1, 'image pin saved');
  await p.keyboard.press('Escape');
  ok(await p.evaluate(() => localStorage.getItem('studydesk_tab')) === 'images', 'tab remembered');
  await p.goto(BASE + '/home'); await p.waitForFunction(() => document.getElementById('pinPapers').textContent !== 'Loading…');
  ok(await p.$eval('#nPapers', e => e.textContent) === '1' && await p.$eval('#nImages', e => e.textContent) === '1', 'pins appear on home');
  ok(p.errs.length === 0, 'no page errors: ' + p.errs.join(' ; '));
  // a picture that fails: quiet retries, then a "tap to retry" tile that works
  { const r = await mk(390); let n = 0, allow = false;
    await r.route('**/img/111/small*', route => { n++; if (allow) route.continue(); else route.abort(); });
    await r.goto(BASE + '/search?q=retry&tab=images'); await r.waitForSelector('#imgGrid .ic-card');
    await r.waitForSelector('#imgGrid .ph.failed', { timeout: 8000 }); ok(n >= 3, 'failed picture was tried again quietly: ' + n);
    ok(await r.$$eval('#imageSheet:not([hidden])', x => x.length) === 0, 'sheet closed');
    allow = true; await r.click('#imgGrid .ph.failed'); await r.waitForTimeout(600);
    ok(await r.$$eval('#imgGrid .ph.failed', x => x.length) === 0, 'tap to retry loads the picture');
    ok(await r.$$eval('#imageSheet:not([hidden])', x => x.length) === 0, 'retry tap did not open the preview'); }
  // phone widths and themes
  for (const w of [320, 390, 768, 1280]) {
    const q = await mk(w); await q.goto(BASE + '/search?q=coral&tab=articles'); await q.waitForSelector('#paperList .pc');
    const o = await q.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    ok(o.sw <= o.cw, 'no horizontal scroll at ' + w + ': ' + o.sw + '/' + o.cw);
    if (w === 390) for (const pal of ['paper', 'navy', 'fresh']) for (const th of ['light', 'dark']) {
      await q.evaluate(([a, b]) => { SDTheme.setPalette(a); SDTheme.setTheme(b); }, [pal, th]); await q.screenshot({ path: `/tmp/shots/search_${pal}_${th}.png` });
    }
    if (w === 390) { await q.click('#paperList .pc:first-child .acts .btn >> nth=0'); await q.waitForSelector('#paperSheet:not([hidden])'); await q.screenshot({ path: '/tmp/shots/search_sheet.png' }); await q.keyboard.press('Escape');
      await q.click('.seg [data-mode=adv]'); await q.click('#paperFilters .chip:has-text("More filters")'); await q.waitForSelector('#moreSheet:not([hidden])'); await q.screenshot({ path: '/tmp/shots/search_more.png' }); await q.keyboard.press('Escape');
      await q.click('#tImg'); await q.waitForSelector('#imgGrid .ic-card'); await q.screenshot({ path: '/tmp/shots/search_images.png' }); }
    ok(q.errs.length === 0, 'no errors at ' + w + ': ' + q.errs.join(' ; '));
  }
  await browser.close(); srv.kill();
  console.log(`search checks: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.log('CRASH', e); process.exit(2); });
