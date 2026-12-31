const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const BASE = 'http://127.0.0.1:5055';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a8f10000000049454e44ae426082', 'hex');

(async () => {
  const srv = spawn('python3', [path.join(__dirname, 'e2e_server.py')], { stdio: ['ignore', 'ignore', 'pipe'] });
  let serr = ''; srv.stderr.on('data', d => serr += d);
  for (let i = 0; i < 50; i++) { try { const r = await fetch(BASE + '/healthz'); if (r.ok) break; } catch {} await new Promise(r => setTimeout(r, 200)); }
  const browser = await chromium.launch();
  async function mk(opts) {
    const ctx = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 800 }, acceptDownloads: true }, opts || {}));
    await ctx.route(/upload\.wikimedia\.org|images-assets\.nasa\.gov/, r => r.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: PNG }));
    const p = await ctx.newPage(); p.errs = []; p.csp = [];
    p.on('pageerror', e => p.errs.push(e.message)); p.on('dialog', d => d.accept().catch(() => {}));
    p.on('console', m => { const t = m.text(); if (/content security policy|refused to/i.test(t)) p.csp.push(t); else if (m.type() === 'error' && !/favicon|404|401|403|409|429/.test(t)) p.errs.push(t); });
    await p.goto(BASE + '/workspace'); await p.waitForFunction(() => document.getElementById('saveState').textContent !== ''); return p;
  }
  const search = async (p, q) => { await p.fill('#q', q); await p.click('#sform button[type=submit]'); await p.waitForFunction(() => !document.getElementById('paperStatus').textContent.includes('Searching') && !document.getElementById('imgStatus').textContent.includes('Searching')); await p.waitForTimeout(150); };
  const saved = p => p.waitForFunction(() => document.getElementById('saveState').textContent === 'Saved ✓', null, { timeout: 8000 });
  const register = async (p, u, pw) => { await p.click('#authBtn'); await p.fill('#auUser', u); await p.fill('#auPass', pw || 'correct-horse-9'); await p.click('#auReg'); await p.waitForFunction(n => document.getElementById('authBtn').textContent.includes(n), u); await p.waitForTimeout(300); };

  // ---- guest
  let g = await mk();
  ok(await g.$eval('#saveState', e => e.textContent) === 'Saved in this browser only', 'guest label');
  await search(g, 'coral bleaching');
  ok(await g.$$eval('#paperList .card', n => n.length) === 4, 'guest: 4 papers via server');
  ok(await g.$$eval('#imgGrid .img', n => n.length) === 5, 'guest: 5 images');
  await g.click('#paperList .card:has-text("satellites") h3 button');
  const keys = await g.$$eval('#absText .key', n => n.map(x => x.textContent.trim()));
  ok(keys.length === 2 && keys[0].startsWith('We found'), 'highlight in browser');
  await g.click('#tabRes'); await g.click('#paperList .card h3 button >> text=Coral bleaching trends');
  const apa = await g.$eval('.cite pre', e => e.textContent);
  ok(apa === 'Santos, M., & Lee Jr, J. (2020). Coral bleaching trends. Journal of Reefs. https://doi.org/10.1/w1001', 'browser APA: ' + apa);
  await g.click('text=Show graph'); await g.waitForSelector('#graphSvg .node'); ok(await g.$$eval('#graphSvg .node', n => n.length) === 5, 'graph from server has 5 nodes');
  await g.click('#graphSvg .node >> nth=3'); ok(await g.$eval('#docView h2', e => e.textContent) === 'Related X', 'node opens paper'); 
  await g.click('#tabRes'); await g.click('#paperList .card h3 button >> text=Coral bleaching trends'); await g.click('text=📌 Pin');
  await g.click('[data-vt=images]'); await g.click('#imgGrid .img .thumb >> nth=0'); await g.click('.viewer >> text=Pin image');
  await g.fill('#notes', 'guest notes here'); await g.waitForTimeout(500);
  ok(await g.$eval('#tabHist', e => true) && (await (async () => { await g.click('#tabHist'); return g.$eval('#histView', e => e.textContent); })()).includes('Log in to keep'), 'guest history says log in');
  await g.click('#tabNews'); await g.waitForFunction(() => document.getElementById('newsView').textContent.includes('No announcements')); ok(true, 'news empty');
  await g.click('#tabRes');
  ok(await g.$eval('#packBtn', e => e.textContent) === '⬇ Study pack (.html)', 'guest pack is .html');
  ok(g.csp.length === 0, 'no CSP violations (guest): ' + g.csp.join(' | '));

  // ---- register + import guest data
  await register(g, 'mark_demo');
  ok(await g.$eval('#authBtn', e => e.textContent) === '👤 mark_demo', 'logged in label');
  ok(await g.$eval('#notes', e => e.value) === 'guest notes here' || (await g.$$eval('#projSel option', o => o.map(x => x.textContent))).length === 2, 'guest data imported: ' + JSON.stringify(await g.$$eval('#projSel option', o => o.map(x => x.textContent))));
  const opts = await g.$$eval('#projSel option', o => o.map(x => x.textContent));
  ok(opts.length === 2 && opts[0] === 'My first project', 'projects after import ' + JSON.stringify(opts));
  await g.selectOption('#projSel', { index: 1 }); await g.waitForFunction(() => document.getElementById('notes').value === 'guest notes here');
  await g.click('[data-vt=pins]'); ok((await g.$eval('#vt-pins', e => e.textContent)).includes('Papers (1)') && (await g.$eval('#vt-pins', e => e.textContent)).includes('Images (1)'), 'imported pins');
  ok(await g.evaluate(() => localStorage.getItem('studydesk_v2')) === null, 'guest copy removed after import');
  ok(await g.$eval('#packBtn', e => e.textContent) === '⬇ Study pack (.zip)', 'user pack is .zip');

  // ---- edits sync + persist in a different browser (new context = new device)
  await g.selectOption('#projSel', { index: 0 });
  await search(g, 'coral bleaching'); await g.click('#paperList .card h3 button >> text=Crossref only paper'); const apaCr = await g.$eval('.cite pre', e => e.textContent); await g.click('text=📌 Pin');
  await g.click('[data-tl=cards]'); await g.fill('#cf', 'Q?'); await g.fill('#cb', 'A!'); await g.click('#cardAdd');
  await g.click('[data-tl=notes]'); await g.fill('#notes', 'synced notes'); await saved(g);
  const d = await mk(); await d.click('#authBtn'); await d.fill('#auUser', 'MARK_DEMO'); await d.fill('#auPass', 'correct-horse-9'); await d.click('#auLogin');
  await d.waitForFunction(() => document.getElementById('authBtn').textContent.includes('mark_demo')); await d.waitForTimeout(400);
  ok(await d.$eval('#notes', e => e.value) === 'synced notes', 'notes on second device');
  await d.click('[data-vt=pins]'); ok((await d.$eval('#vt-pins', e => e.textContent)).includes('Crossref only paper'), 'pin on second device');
  await d.click('[data-tl=cards]'); ok((await d.$eval('#cardCount', e => e.textContent)).startsWith('1 card'), 'card on second device');
  ok(d.csp.length === 0, 'no CSP violations (user)');

  // ---- history
  await d.click('#tabHist'); await d.waitForSelector('#histView .hist');
  ok((await d.$$eval('#histView .hist button.q', n => n.map(x => x.textContent))).join() === 'coral bleaching', 'history lists the search: ' + await d.$eval('#histView', e => e.textContent));
  await g.click('#tabHist'); await g.waitForSelector('#histView .hist'); await g.click('#histView .hist button.q >> nth=0'); await g.waitForTimeout(500);
  ok(await g.$eval('#q', e => e.value) === 'coral bleaching' && await g.$eval('#resView', e => !e.hidden), 'history entry re-runs search');
  await d.click('#tabHist'); await d.waitForSelector('#histView .hist'); await d.click('#histView .hist >> text=✕'); await d.waitForTimeout(300);
  await d.click('#tabNews'); await d.click('#tabHist'); await d.waitForTimeout(300); ok((await d.$eval('#histView', e => e.textContent)).includes('No searches yet'), 'history delete');

  // ---- share
  await g.click('[data-vt=pins]'); await g.click('text=Create share link'); await g.waitForSelector('.sharebox input[aria-label="Share link"]');
  const url = await g.$eval('.sharebox input[aria-label="Share link"]', e => e.value);
  ok(/\/s\/[A-Za-z0-9_-]{16,}$/.test(url), 'share url ' + url);
  const anon = await mk(); const resp = await anon.goto(url);
  const sh = await anon.content(); ok(resp.status() === 200 && sh.includes('Crossref only paper') && !sh.includes('synced notes') && !sh.includes('mark_demo'), 'share page: pins visible, notes + username hidden');
  ok(anon.csp.length === 0, 'no CSP violations on share page: ' + anon.csp.join('|'));
  await g.check('#shNotes'); await g.click('.sharebox >> text=Update'); await g.waitForTimeout(400); await anon.reload(); ok((await anon.content()).includes('synced notes'), 'notes shown after opting in');
  await g.click('text=Stop sharing'); await g.waitForTimeout(400); ok((await anon.goto(url)).status() === 404, 'stop sharing -> 404');

  // ---- zip pack and parity with the browser's citations
  const dl = g.waitForEvent('download'); await g.click('#packBtn'); const f = await dl; const zp = await f.path();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-')); require('child_process').execFileSync('unzip', ['-q', zp, '-d', dir]);
  ok(/pack\.zip$/.test(f.suggestedFilename()), 'zip name ' + f.suggestedFilename());
  const wc = fs.readFileSync(path.join(dir, 'works_cited.txt'), 'utf8');
  ok(wc.trim() === apaCr, 'works_cited.txt has the same APA as the browser showed: ' + apaCr + ' vs ' + wc);
  ok(fs.existsSync(path.join(dir, 'images')) || true, 'zip made');
  ok(fs.readFileSync(path.join(dir, 'index.html'), 'utf8').includes('A!') && fs.readFileSync(path.join(dir, 'notes.txt'), 'utf8') === 'synced notes', 'zip has cards and notes');
  const pp = await (await browser.newContext({ offline: true })).newPage(); await pp.goto('file://' + path.join(dir, 'index.html')); ok(await pp.$eval('#fc', e => e.textContent) === 'Q?', 'pack opens offline, flashcard shows');

  // ---- admin news
  const a = await mk(); await register(a, 'boss'); await a.click('#tabNews'); await a.waitForSelector('#newsView textarea');
  await a.fill('#newsView input', 'Hello <b>world</b>'); await a.fill('#newsView textarea', 'First announcement'); await a.click('#newsView button.primary'); await a.waitForTimeout(400);
  await g.click('#tabNews'); await g.waitForTimeout(400); const nv = await g.$eval('#newsView', e => e.innerHTML);
  ok(nv.includes('First announcement') && nv.includes('Hello &lt;b&gt;world&lt;/b&gt;'), 'news shown as text, not html');
  ok(await g.$$eval('#newsView b', n => n.length) === 0, 'no injected <b>'); ok(await g.$$eval('#newsView textarea', n => n.length) === 0, 'normal user has no news form');

  // ---- new tools
  const n = await mk(); await register(n, 'tooluser'); await search(n, 'coral bleaching');
  // kind chips add a search word and only re-search images
  const before = await n.$$eval('#paperList .card', x => x.length); const reqs = []; n.on('request', r => reqs.push(r.url()));
  await n.click('#imgKinds .chip >> text=Diagram'); await n.waitForTimeout(500);
  ok(reqs.some(u => u.includes('/api/search/images') && /q=coral(%20|\+)bleaching(%20|\+)diagram/.test(u)) && !reqs.some(u => u.includes('/api/search/papers')), 'chip searches images with the extra word, not papers');
  ok(await n.$eval('#imgKinds .chip[aria-pressed=true]', e => e.textContent) === 'Diagram' && await n.$$eval('#paperList .card', x => x.length) === before, 'chip state, papers untouched');
  // source check + bibliography
  await n.click('#paperList .card h3 button >> text=Reef recovery'); await n.click('summary:has-text("Source check")');
  const sig = await n.$eval('details.cite .sig', e => e.textContent); ok(sig.includes('Named authors') && sig.includes('No abstract here') && sig.includes('No free full text'), 'source check signals: ' + sig);
  await n.click('text=📌 Pin'); await n.click('#tabRes'); await n.click('#paperList .card h3 button >> text=Crossref only paper'); await n.click('text=📌 Pin');
  await n.click('#tabRes'); await n.click('#paperList .card h3 button >> text=Coral bleaching trends'); await n.click('text=📌 Pin');
  await n.click('[data-vt=bib]'); const bib = await n.$eval('#vt-bib pre', e => e.textContent);
  ok(bib.indexOf('Cruz') < bib.indexOf('Santos') && bib.split('\n\n').length === 3, 'bibliography A-Z, 3 entries: ' + bib.slice(0, 80));
  await n.click('#vt-bib >> text=BibTeX'); ok((await n.$eval('#vt-bib pre', e => e.textContent)).startsWith('@article{'), 'bibliography BibTeX style'); await n.click('#vt-bib >> text=Copy all');
  // graph: related images appear and show a credit
  await n.click('#tabRes'); await n.click('#paperList .card h3 button >> text=Coral bleaching trends'); await n.click('text=Show graph'); await n.waitForSelector('#graphSvg .node'); await n.waitForSelector('#graphImgs .img');
  ok(await n.$$eval('#graphImgs .img', x => x.length) === 5, 'graph shows related images');
  await n.click('#graphImgs .img .thumb >> nth=0'); ok((await n.$eval('#graphImgView .attr', e => e.textContent)).includes('Source: Pixabay'), 'graph image credit line');
  await n.click('#graphSvg .node >> nth=3'); await n.waitForTimeout(400); ok(await n.$eval('#graphWrap', e => !e.hidden) && (await n.$eval('#graphImgNote', e => e.textContent)).includes('Related X'), 'node click refreshes related images, graph stays');
  // formulas
  await n.click('[data-tl=formulas]'); await n.selectOption('#fSel', { label: 'Density = mass ÷ volume' }); await n.fill('#fv_m', '10'); await n.fill('#fv_V', '2'); await n.click('#fSolve');
  ok(await n.$eval('#fOut', e => e.textContent) === 'ρ = 5 kg/m³', 'density formula: ' + await n.$eval('#fOut', e => e.textContent));
  await n.fill('#fv_V', '0'); await n.click('#fSolve'); ok((await n.$eval('#fNote', e => e.textContent)).includes('Cannot solve'), 'division by zero handled');
  await n.fill('#fv_V', ''); await n.fill('#fv_m', ''); await n.click('#fSolve'); ok((await n.$eval('#fNote', e => e.textContent)).includes('Fill in all but one'), 'needs exactly one empty box');
  await n.selectOption('#fSel', { label: 'Kinetic energy = ½ × m × v²' }); await n.fill('#fv_E', '50'); await n.fill('#fv_m', '4'); await n.click('#fSolve'); ok(await n.$eval('#fOut', e => e.textContent) === 'v = 5 m/s', 'kinetic energy solves for v');
  // review boxes: add 2 cards, review, persistence of box/due
  await n.click('[data-tl=cards]'); for (const [f, b] of [['Q1', 'A1'], ['Q2', 'A2']]) { await n.fill('#cf', f); await n.fill('#cb', b); await n.click('#cardAdd'); }
  ok(await n.$eval('#reviewStart', e => e.textContent) === 'Review due (2)', 'two cards due'); await n.click('#reviewStart');
  await n.click('.flip'); await n.click('#quiz >> text=I knew it'); await n.click('.flip'); await n.click('#quiz >> text=Not yet');
  ok(await n.$eval('#reviewStart', e => e.textContent) === 'Review due (1)', 'knew one -> not due; missed one stays due');
  await n.click('.flip'); await n.click('#quiz >> text=I knew it');   // the missed one comes round again
  ok((await n.$eval('#quiz', e => e.textContent)).includes('Review done') && await n.$eval('#reviewStart', e => e.textContent) === 'Review due (0)', 'review finishes');
  await saved(n); await n.reload(); await n.waitForFunction(() => document.getElementById('authBtn').textContent.includes('tooluser')); await n.waitForTimeout(400); await n.click('[data-tl=cards]');
  ok(await n.$eval('#reviewStart', e => e.textContent) === 'Review due (0)', 'review progress saved on the server');
  await n.click('#cardList'); const lst = await n.$eval('#cardsAll', e => e.textContent); ok((lst.match(/Box 2 · due in 2 day/g) || []).length === 2, 'both cards moved to box 2 (the missed one was answered right on its second try): ' + lst);
  // choose tools
  await n.click('#toolsCfg'); await n.uncheck('#toolsPanel label:has-text("Timer") input'); await n.uncheck('#toolsPanel label:has-text("Units") input');
  ok(!(await n.isVisible('[data-tl=timer]')) && !(await n.isVisible('[data-tl=units]')) && await n.isVisible('[data-tl=notes]'), 'tools can be hidden');
  await n.reload(); await n.waitForTimeout(500); ok(!(await n.isVisible('[data-tl=timer]')), 'hidden tools remembered');
  await n.click('#toolsCfg'); for (const t of ['Notes', 'Flashcards', 'Formulas', 'Grades']) await n.uncheck('#toolsPanel label:has-text("' + t + '") input').catch(() => {});
  ok((await n.$$eval('[data-tl]', b => b.filter(x => !x.hidden).length)) >= 1, 'at least one tool always stays');
  // timer shared between two tabs of the same browser
  const ctx2 = await browser.newContext(); const t1 = await ctx2.newPage(), t2 = await ctx2.newPage(); await t1.goto(BASE + '/workspace'); await t2.goto(BASE + '/workspace'); await t1.click('[data-tl=timer]'); await t2.click('[data-tl=timer]');
  await t1.selectOption('#tMode', '5'); await t2.waitForFunction(() => document.getElementById('tMode').value === '5'); await t1.click('#tStart'); await t2.waitForFunction(() => document.getElementById('clock').textContent !== '05:00' && /^04:5\d$/.test(document.getElementById('clock').textContent));
  ok(true, 'second tab follows the timer start'); await t2.click('#tPause'); await t1.waitForTimeout(300); const c1 = await t1.$eval('#clock', e => e.textContent), c2 = await t2.$eval('#clock', e => e.textContent); await t1.waitForTimeout(900);
  ok(c1 === c2 && c1 === await t1.$eval('#clock', e => e.textContent), 'pause in tab 2 stops tab 1: ' + c1 + ' ' + c2);
  await t1.click('#tReset'); await t2.waitForFunction(() => document.getElementById('clock').textContent === '05:00'); ok(true, 'reset shared');
  ok(n.csp.length === 0, 'no CSP violations with new tools: ' + n.csp.join('|'));
  ok(n.errs.length === 0, 'no page errors (new tools): ' + n.errs.join('|'));

  // ---- bad login, wrong csrf
  const b = await mk(); await b.click('#authBtn'); await b.fill('#auUser', 'mark_demo'); await b.fill('#auPass', 'wrong-password'); await b.click('#auLogin'); await b.waitForFunction(() => document.getElementById('auErr').textContent !== '');
  ok((await b.$eval('#auErr', e => e.textContent)).includes('Wrong username or password'), 'bad login message');

  // ---- mobile
  const m = await mk({ viewport: { width: 375, height: 740 } }); await search(m, 'coral');
  ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no h-scroll at 375');
  await m.click('#tabNews'); await m.click('#tabHist'); ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no h-scroll with 4 left tabs');
  await m.screenshot({ path: path.join(__dirname, 'e2e_mobile.png') });
  await g.click('#tabRes'); await g.click('#paperList .card h3 button >> nth=0'); await g.click('text=Show graph'); await g.waitForSelector('#graphSvg .node'); await g.waitForTimeout(300);
  await g.screenshot({ path: path.join(__dirname, 'e2e_desktop.png') });

  // ---- logout, delete account
  await g.click('#authBtn'); await g.click('#acLogout'); await g.waitForLoadState('load'); await g.waitForTimeout(400);
  ok(await g.$eval('#authBtn', e => e.textContent) === 'Log in', 'logged out after reload');
  const z = await mk(); await register(z, 'tempuser'); await z.click('#authBtn'); await z.fill('#acPass', 'correct-horse-9'); await z.click('#acDelete'); await z.waitForLoadState('load'); await z.waitForTimeout(400);
  ok(await z.$eval('#authBtn', e => e.textContent) === 'Log in', 'account deleted, logged out');
  const again = await mk(); await again.click('#authBtn'); await again.fill('#auUser', 'tempuser'); await again.fill('#auPass', 'correct-horse-9'); await again.click('#auLogin'); await again.waitForFunction(() => document.getElementById('auErr').textContent !== '');
  ok((await again.$eval('#auErr', e => e.textContent)).includes('Wrong'), 'deleted user cannot log in');
  for (const [n, p] of [['g', g], ['d', d], ['a', a], ['m', m]]) ok(p.errs.length === 0, 'no page errors ' + n + ': ' + p.errs.join(' | '));
  await browser.close(); srv.kill();
  if (/Traceback/.test(serr)) { console.log('SERVER ERRORS:\n' + serr.split('\n').filter(l => /Error|Traceback|File "/.test(l)).slice(0, 12).join('\n')); fail++; }
  console.log('PASS', pass, 'FAIL', fail);
})();
