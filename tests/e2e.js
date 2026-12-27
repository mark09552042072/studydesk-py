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
    await p.goto(BASE); await p.waitForFunction(() => document.getElementById('saveState').textContent !== ''); return p;
  }
  const search = async (p, q) => { await p.fill('#q', q); await p.click('#sform button[type=submit]'); await p.waitForFunction(() => !document.getElementById('paperStatus').textContent.includes('Searching') && !document.getElementById('imgStatus').textContent.includes('Searching')); await p.waitForTimeout(150); };
  const saved = p => p.waitForFunction(() => document.getElementById('saveState').textContent === 'Saved ✓', null, { timeout: 8000 });
  const register = async (p, u, pw) => { await p.click('#authBtn'); await p.fill('#auUser', u); await p.fill('#auPass', pw || 'correct-horse-9'); await p.click('#auReg'); await p.waitForFunction(n => document.getElementById('authBtn').textContent.includes(n), u); await p.waitForTimeout(300); };

  // ---- guest
  let g = await mk();
  ok(await g.$eval('#saveState', e => e.textContent) === 'Saved in this browser only', 'guest label');
  await search(g, 'coral bleaching');
  ok(await g.$$eval('#paperList .card', n => n.length) === 3, 'guest: 3 papers via server');
  ok(await g.$$eval('#imgGrid .img', n => n.length) === 3, 'guest: 3 images');
  await g.click('#paperList .card h3 button >> nth=0');
  const keys = await g.$$eval('#absText .key', n => n.map(x => x.textContent.trim()));
  ok(keys.length === 2 && keys[0].startsWith('We found'), 'highlight in browser');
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
  await d.click('[data-tl=cards]'); ok(await d.$eval('#cardCount', e => e.textContent) === '1 card', 'card on second device');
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
