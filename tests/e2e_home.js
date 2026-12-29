// Browser checks for the home page only. Needs e2e_server.py running on port 5055.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const BASE = 'http://127.0.0.1:5055';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a8f10000000049454e44ae426082', 'hex');
const SHOT = process.env.SHOTS || '';

(async () => {
  const srv = spawn('python3', [path.join(__dirname, 'e2e_server.py')], { stdio: ['ignore', 'ignore', 'pipe'] });
  for (let i = 0; i < 50; i++) { try { const r = await fetch(BASE + '/healthz'); if (r.ok) break; } catch {} await new Promise(r => setTimeout(r, 200)); }
  const browser = await chromium.launch();
  async function mk(opts, pre) {
    const ctx = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 800 } }, opts || {}));
    await ctx.route(/upload\.wikimedia\.org|images-assets\.nasa\.gov/, r => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
    if (pre) await ctx.addInitScript(pre);
    const p = await ctx.newPage(); p.errs = []; p.csp = [];
    p.on('pageerror', e => p.errs.push(e.message));
    p.on('console', m => { const t = m.text(); if (/content security policy|refused to/i.test(t)) p.csp.push(t); else if (m.type() === 'error' && !/favicon|404|401|403|409|429/.test(t)) p.errs.push(t); });
    return p;
  }
  const load = async p => { await p.goto(BASE + '/home'); await p.waitForFunction(() => document.getElementById('recent').textContent !== 'Loading…'); };

  // ---- guest, empty
  let g = await mk(); await load(g);
  ok(await g.$eval('h1', e => e.textContent) === 'What are you researching today?', 'title');
  ok(await g.$eval('.tool:first-child h3', e => e.textContent) === 'Search', 'search is the first tool');
  ok(await g.$$eval('.tool', n => n.length) === 8, '8 tool cards');
  ok(await g.$eval('#gwrap', e => !e.hidden), 'guest notice shown');
  ok(await g.$eval('#loginBtn', e => !e.hidden) && await g.$eval('#meWrap', e => e.hidden), 'login button, no avatar');
  ok((await g.$eval('#recent', e => e.textContent)).includes('No searches yet'), 'empty recent');
  ok((await g.$eval('#pinPapers', e => e.textContent)).includes('Nothing pinned yet'), 'empty papers');
  ok((await g.$eval('#pinImages', e => e.textContent)).includes('No images pinned yet'), 'empty images');
  ok(await g.$eval('#nPapers', e => e.textContent) === '0', 'stats zero');
  await g.click('#gclose'); ok(await g.$eval('#gwrap', e => e.hidden), 'notice closes');
  await g.reload(); await g.waitForFunction(() => document.getElementById('recent').textContent !== 'Loading…');
  ok(await g.$eval('#gwrap', e => e.hidden), 'notice stays closed');

  // themes: 3 palettes x light/dark, persisted, no flash on reload
  const bg = () => g.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const seen = new Set();
  for (const pal of ['paper', 'navy', 'fresh']) {
    await g.click('#palBtn'); await g.click(`#palMenu [data-palette=${pal}]`);
    for (const th of ['light', 'dark']) {
      if (await g.evaluate(() => document.documentElement.dataset.theme) !== th) await g.click('#modeBtn');
      ok(await g.evaluate(() => document.documentElement.dataset.palette) === pal, 'palette ' + pal);
      seen.add(await bg());
    }
    await g.keyboard.press('Escape');
  }
  ok(seen.size === 6, 'six different backgrounds: ' + [...seen].join(' | '));
  await g.click('#palBtn'); await g.click('#palMenu [data-palette=navy]'); await g.keyboard.press('Escape');
  if (await g.evaluate(() => document.documentElement.dataset.theme) !== 'dark') await g.click('#modeBtn');
  await g.reload();
  ok(await g.evaluate(() => document.documentElement.dataset.palette + '/' + document.documentElement.dataset.theme) === 'navy/dark', 'theme remembered after reload');
  ok(await g.$eval('#palMenu [data-palette=navy]', e => e.getAttribute('aria-pressed')) === 'true', 'palette button shows selected');

  // mode switch + tabs remembered
  await g.click('.only-wide [data-mode=adv]'); ok(await g.evaluate(() => localStorage.getItem('studydesk_mode')) === 'adv', 'advanced saved');
  await g.click('#tImg'); ok((await g.$eval('#q', e => e.placeholder)).includes('images'), 'placeholder changes for images');

  // search goes to the search page with the tab
  await g.fill('#q', 'solar system'); await g.press('#q', 'Enter');
  await g.waitForURL(u => u.pathname === '/' || u.pathname === '/search');
  ok(g.url() === BASE + '/', 'placeholder search page opens the workspace (session 2 replaces it)');
  let link = await (async () => { await load(g); return g.$eval('.chip', e => e.getAttribute('href')); })();
  ok(link === '/search?q=coral%20bleaching', 'example chip link ' + link);
  await load(g); await g.fill('#q', ''); await g.press('#q', 'Enter'); ok(g.url().endsWith('/home'), 'empty search does nothing');
  ok(g.errs.length === 0 && g.csp.length === 0, 'no errors / CSP violations (guest): ' + g.errs.concat(g.csp).join(' ; '));

  // ---- guest with pins and local recent searches
  const seed = () => {
    if (location.pathname !== '/home' || localStorage.getItem('seeded')) return;
    localStorage.setItem('seeded', '1');
    const papers = ['Alpha paper', 'Beta paper', 'Gamma paper', 'Delta paper'].map((t, i) => ({ title: t, year: String(2018 + i), authors: [], url: i === 3 ? 'https://example.org/d' : '' }));
    const images = [1, 2, 3, 4, 5].map(i => ({ title: 'Image ' + i, thumb: 'https://upload.wikimedia.org/x' + i + '.png', page: 'https://commons.wikimedia.org/wiki/File:x' + i, lc: i === 1 ? 'PD' : 'BY' }));
    localStorage.setItem('studydesk_v2', JSON.stringify({ cur: 'g1', projects: { g1: { name: 'Reef', papers, images, cards: [], notes: '', share: null } }, goal: '' }));
    localStorage.setItem('studydesk_recent', JSON.stringify([{ query: 'coral', at: Math.floor(Date.now() / 1000) - 7200 }, { query: 'Coral', at: 1 }, { query: 'reef <b>x</b>', at: Math.floor(Date.now() / 1000) - 90000 }]));
  };
  let g2 = await mk(null, seed); await load(g2);
  ok(await g2.$$eval('#pinPapers .row', n => n.length) === 3, '3 newest papers shown');
  ok(await g2.$eval('#pinPapers .row .t', e => e.textContent) === 'Delta paper', 'newest first');
  ok(await g2.$eval('#pinPapers .row', e => e.getAttribute('target')) === '_blank', 'source link opens in new tab');
  ok(await g2.$$eval('#pinImages .thumb', n => n.length) === 4, '4 newest images shown');
  ok(await g2.$$eval('#pinImages .thumb img', n => n.every(i => i.getAttribute('src').startsWith('https://upload.wikimedia.org'))), 'image sources ok');
  ok(await g2.$eval('#nPapers', e => e.textContent) === '4' && await g2.$eval('#nImages', e => e.textContent) === '5', 'stats count all pins');
  ok((await g2.$eval('#statNote', e => e.textContent)).includes('“Reef”'), 'project name in note');
  ok(await g2.$$eval('#recent .row', n => n.length) === 2, 'repeated searches collapse');
  ok((await g2.$$eval('#recent .t', n => n.map(x => x.textContent))).includes('reef <b>x</b>') && await g2.$$eval('#recent b', n => n.length) === 0, 'search text shown as text, not HTML');
  ok((await g2.$eval('#recent .d', e => e.textContent)).includes('hr'), 'time ago');
  ok(g2.errs.length === 0 && g2.csp.length === 0, 'no errors / CSP violations (pins): ' + g2.errs.concat(g2.csp).join(' ; '));
  if (SHOT) { await g2.screenshot({ path: SHOT + '/home_desktop.png', fullPage: true }); }

  // ---- logged in (account made through the API, cookies kept)
  let u = await mk(); await u.goto(BASE + '/home');
  const csrf = await u.evaluate(async () => (await (await fetch('/api/me')).json()).csrf);
  const reg = await u.evaluate(async c => { const r = await fetch('/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF': c }, body: JSON.stringify({ username: 'maria', password: 'correct-horse-9' }) }); return r.status; }, csrf);
  ok(reg === 200 || reg === 201, 'registered ' + reg);
  const csrf2 = await u.evaluate(async () => (await (await fetch('/api/me')).json()).csrf);
  await u.evaluate(async c => {
    const list = await (await fetch('/api/projects')).json(); const id = list.projects[0].id;
    await fetch('/api/projects/' + id, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-CSRF': c }, body: JSON.stringify({ papers: [{ title: 'Server paper one', year: '2021', url: 'https://example.org/1' }], images: [{ title: 'Server image', thumb: 'https://upload.wikimedia.org/s.png', lc: 'PD' }] }) });
    await fetch('/api/search/papers?q=coral+bleaching');
  }, csrf2);
  await load(u);
  ok(await u.$eval('#loginBtn', e => e.hidden) && await u.$eval('#meWrap', e => !e.hidden), 'avatar replaces login');
  ok(await u.$eval('#meBtn', e => e.textContent) === 'M', 'avatar initial');
  ok(await u.$eval('#gwrap', e => e.hidden), 'no guest notice when logged in');
  ok(await u.$eval('#pinPapers .t', e => e.textContent) === 'Server paper one', 'server pins shown');
  ok(await u.$$eval('#pinImages .thumb', n => n.length) === 1, 'server image shown');
  ok((await u.$eval('#recent', e => e.textContent)).includes('coral bleaching'), 'server history shown');
  await u.click('#meBtn'); ok(await u.$eval('#meName', e => e.textContent) === 'maria', 'menu shows name');
  await u.click('#logoutBtn'); await u.waitForFunction(() => !document.getElementById('loginBtn').hidden);
  ok(true, 'logout returns to guest view');
  ok(u.errs.length === 0 && u.csp.length === 0, 'no errors / CSP violations (account): ' + u.errs.concat(u.csp).join(' ; '));

  // ---- news banner (admin posts, everyone sees)
  let a = await mk(); await a.goto(BASE + '/home');
  const c3 = await a.evaluate(async () => (await (await fetch('/api/me')).json()).csrf);
  await a.evaluate(async c => { await fetch('/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF': c }, body: JSON.stringify({ username: 'boss', password: 'correct-horse-9' }) }); }, c3);
  const c4 = await a.evaluate(async () => (await (await fetch('/api/me')).json()).csrf);
  await a.evaluate(async c => { await fetch('/api/news', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF': c }, body: JSON.stringify({ title: '<i>New</i> tools added', body: 'Flashcards' }) }); }, c4);
  let n = await mk(); await load(n); await n.waitForFunction(() => !document.getElementById('newsBanner').hidden);
  ok(await n.$eval('#newsTitle', e => e.textContent) === '<i>New</i> tools added' && await n.$$eval('#newsTitle i', x => x.length) === 0, 'news title is text');

  // ---- guide, footer, phone layout
  await n.click('#guide summary'); ok(await n.$eval('#guide', e => e.open) && await n.$$eval('#guide li', x => x.length) === 5, 'guide opens with 5 steps');
  const widths = [];
  for (const w of [320, 360, 390, 768]) {
    const p = await mk({ viewport: { width: w, height: 800 } }, seed); await load(p);
    const o = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, hdr: document.querySelector('.bar').scrollWidth, hc: document.querySelector('.bar').clientWidth }));
    ok(o.sw <= o.cw && o.hdr <= o.hc, `no horizontal scroll at ${w}px (${JSON.stringify(o)})`);
    const small = await p.$$eval('a.tool,.chip,.row,.sbtn,.ibtn,.seg button,.htabs button', els => els.filter(e => { const h = e.getBoundingClientRect().height; return h > 0 && h < 30; }).length);
    ok(small === 0, `touch targets at ${w}px`);
    if (SHOT && w === 390) { await p.screenshot({ path: SHOT + '/home_phone_first.png', fullPage: true }); await p.evaluate(() => { SDTheme.setPalette('paper'); SDTheme.setTheme('light'); }); await p.screenshot({ path: SHOT + '/home_phone_second.png', fullPage: true }); await p.evaluate(() => { SDTheme.setPalette('fresh'); }); await p.screenshot({ path: SHOT + '/home_phone_third.png', fullPage: true }); }
  }

  await browser.close(); srv.kill();
  console.log(`home page checks: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.log('CRASH', e); process.exit(2); });
