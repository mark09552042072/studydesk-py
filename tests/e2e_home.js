// Browser checks for the home page. Starts e2e_server.py (port 5055) with login ON so account paths are covered too.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const BASE = 'http://127.0.0.1:5055';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#3b8fc0"/></svg>';
const SHOT = process.env.SHOTS || '';

(async () => {
  const srv = spawn('python3', [path.join(__dirname, 'e2e_server.py')], { stdio: ['ignore', 'ignore', 'pipe'] });
  for (let i = 0; i < 50; i++) { try { const r = await fetch(BASE + '/healthz'); if (r.ok) break; } catch {} await new Promise(r => setTimeout(r, 200)); }
  const browser = await chromium.launch();
  async function mk(opts, pre) {
    const ctx = await browser.newContext(Object.assign({ viewport: { width: 390, height: 844 } }, opts || {}));
    await ctx.route(/upload\.wikimedia\.org|images-assets\.nasa\.gov/, r => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: SVG }));
    if (pre) await ctx.addInitScript(pre);
    const p = await ctx.newPage(); p.errs = []; p.csp = [];
    p.on('pageerror', e => p.errs.push(e.message));
    p.on('console', m => { const t = m.text(); if (/content security policy|refused to/i.test(t)) p.csp.push(t); else if (m.type() === 'error' && !/favicon|404|401|403|409|429/.test(t)) p.errs.push(t); });
    return p;
  }
  const load = async p => { await p.goto(BASE + '/home'); await p.waitForFunction(() => document.getElementById('recent').textContent !== 'Loading…'); };
  const openSettings = async p => { await p.click('.bnav [data-open=settings]'); await p.waitForSelector('#settings:not([hidden])'); };

  // ---- guest, nothing saved yet
  let g = await mk(); await load(g);
  ok(await g.$eval('h1', e => e.textContent).then(t => t.includes('StudyDesk')), 'page heading');
  ok(await g.$eval('.tool', e => e.dataset.tool) === 'search', 'search is the first tool');
  ok(await g.$$eval('.tool', n => n.length) === 8, '8 tool tiles');
  ok(await g.$$eval('.tool', n => n.map(e => e.getAttribute('href')).every(h => h && h !== '#')), 'every tile links somewhere');
  ok((await g.$eval('#recent', e => e.textContent)).includes('No searches yet'), 'empty recent');
  ok((await g.$eval('#pinPapers', e => e.textContent)).includes('Nothing pinned yet'), 'empty papers');
  ok((await g.$eval('#pinImages', e => e.textContent)).includes('No images pinned yet'), 'empty images');
  ok(await g.$eval('#nPapers', e => e.textContent) === '0', 'stats zero');
  ok(await g.$$eval('.bnav a, .bnav button', n => n.map(e => e.textContent.trim()).join('|')) === 'Home|Search|My Library|Settings', 'bottom bar items');
  ok(await g.$eval('.bnav [aria-current=page]', e => e.textContent.trim()) === 'Home', 'Home highlighted');

  // settings sheet: opens, themes work, closes with Esc / scrim / X, focus returns
  await openSettings(g);
  ok(await g.evaluate(() => document.activeElement.hasAttribute('data-close')), 'focus moves into the sheet');
  await g.keyboard.press('Escape'); ok(await g.$eval('#settings', e => e.hidden), 'Esc closes');
  ok(await g.evaluate(() => document.activeElement.dataset.open) === 'settings', 'focus returns to Settings button');
  await openSettings(g); await g.click('#scrim', { position: { x: 20, y: 20 } }); ok(await g.$eval('#settings', e => e.hidden), 'scrim closes');
  await openSettings(g); await g.click('#settings [data-close]'); ok(await g.$eval('#settings', e => e.hidden), 'X closes');

  const bg = () => g.evaluate(() => getComputedStyle(document.querySelector('.app')).backgroundColor);
  const seen = new Set();
  for (const pal of ['paper', 'navy', 'fresh']) {
    await openSettings(g); await g.click(`#settings .opt[data-palette=${pal}]`);
    for (const th of ['light', 'dark']) {
      await g.click(`#settings .opt[data-theme-set=${th}]`);
      ok(await g.evaluate(() => document.documentElement.dataset.palette + '/' + document.documentElement.dataset.theme) === pal + '/' + th, `theme ${pal}/${th}`);
      seen.add(await bg());
    }
    await g.keyboard.press('Escape');
  }
  ok(seen.size === 6, 'six different backgrounds: ' + [...seen].join(' | '));
  await g.click('.modepill [data-theme-set=light]'); ok(await g.evaluate(() => document.documentElement.dataset.theme) === 'light', 'header sun button');
  await g.click('.modepill [data-theme-set=dark]'); ok(await g.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'header moon button');
  await openSettings(g); await g.click('#settings .opt[data-palette=navy]'); await g.keyboard.press('Escape');
  await g.reload();
  ok(await g.evaluate(() => document.documentElement.dataset.palette + '/' + document.documentElement.dataset.theme) === 'navy/dark', 'theme remembered after reload');
  ok(await g.$eval('.modepill [data-theme-set=dark]', e => e.getAttribute('aria-pressed')) === 'true', 'pill shows dark');

  // tool switches are saved under the key the library reads
  await openSettings(g); await g.uncheck('#tool-timer');
  ok(await g.evaluate(() => localStorage.getItem('studydesk_hidden_tools')) === '["timer"]', 'tool switch saved'); await g.check('#tool-timer');
  ok(await g.evaluate(() => localStorage.getItem('studydesk_hidden_tools')) === '[]', 'tool switch cleared'); await g.keyboard.press('Escape');

  // mode / tab remembered; search goes to the search page with the tab
  await g.click('.seg [data-mode=adv]'); ok(await g.evaluate(() => localStorage.getItem('studydesk_mode')) === 'adv', 'advanced saved');
  await g.click('#tImg'); ok((await g.$eval('#q', e => e.placeholder)).includes('images') && await g.evaluate(() => localStorage.getItem('studydesk_tab')) === 'images', 'images tab saved');
  await g.fill('#q', 'solar system'); await g.press('#q', 'Enter');
  await g.waitForURL(u => u.pathname === '/search');
  ok(g.url().includes('q=solar%20system') && g.url().includes('tab=images'), 'search opens the search page with query and tab: ' + g.url());
  await load(g); await g.fill('#q', ''); await g.press('#q', 'Enter'); ok(g.url().endsWith('/home'), 'empty search does nothing');
  ok(g.errs.length === 0 && g.csp.length === 0, 'no errors / CSP violations (guest): ' + g.errs.concat(g.csp).join(' ; '));

  // ---- guest with pins and local recent searches
  const seed = () => {
    if (location.pathname !== '/home' || localStorage.getItem('seeded')) return;
    localStorage.setItem('seeded', '1');
    const papers = ['Alpha paper', 'Beta paper', 'Gamma paper', 'Delta paper'].map((t, i) => ({ title: t, year: String(2018 + i), venue: i === 3 ? 'Nature' : '', authors: [], url: i === 3 ? 'https://example.org/d' : '' }));
    const images = [1, 2, 3, 4, 5].map(i => ({ title: 'Image ' + i, thumb: 'https://upload.wikimedia.org/x' + i + '.png', page: 'https://commons.wikimedia.org/wiki/File:x' + i, lc: i === 5 ? 'PD' : 'BY' }));
    localStorage.setItem('studydesk_v2', JSON.stringify({ cur: 'g1', projects: { g1: { name: 'Reef', papers, images, cards: [], notes: '', share: null } }, goal: '' }));
    localStorage.setItem('studydesk_recent', JSON.stringify([{ query: 'coral', at: 5 }, { query: 'Coral', at: 4 }, { query: 'reef <b>x</b>', at: 3 }, { query: 'fourth', at: 2 }]));
  };
  let g2 = await mk(null, seed); await load(g2);
  ok(await g2.$$eval('#pinPapers .pcard', n => n.length) === 3, '3 newest papers shown');
  ok(await g2.$eval('#pinPapers .pcard b', e => e.textContent) === 'Delta paper', 'newest first');
  ok((await g2.$eval('#pinPapers .pcard small', e => e.textContent)) === '2021 • Nature', 'year and journal line');
  ok(await g2.$eval('#pinPapers .pcard', e => e.getAttribute('target')) === '_blank', 'source link opens in new tab');
  ok(await g2.$$eval('#pinImages .thumb', n => n.length) === 3, '3 newest images shown');
  ok(await g2.$eval('#pinImages .thumb span', e => e.textContent) === 'PD', 'license badge on thumbnail');
  ok(await g2.$eval('#nPapers', e => e.textContent) === '4' && await g2.$eval('#nImages', e => e.textContent) === '5', 'stats count all pins');
  ok((await g2.$eval('#statNote', e => e.textContent)).includes('“Reef”'), 'project name in note');
  ok(await g2.$$eval('#recent .rrow', n => n.length) === 3, 'repeats collapse, 3 shown');
  ok(await g2.$$eval('#recent .rrow a span', n => n.map(x => x.textContent)).then(a => a.includes('reef <b>x</b>')) && await g2.$$eval('#recent b', n => n.length) === 0, 'search text shown as text, not HTML');
  await g2.click('#recent .rrow .rm >> nth=0');
  ok(await g2.$$eval('#recent .rrow a span', n => n.map(x => x.textContent).join(',')) === 'reef <b>x</b>,fourth', 'x removes a recent search and the next one moves up');
  ok(await g2.evaluate(() => JSON.parse(localStorage.getItem('studydesk_recent')).length) === 2, 'removal saved');
  ok(g2.errs.length === 0 && g2.csp.length === 0, 'no errors / CSP violations (pins): ' + g2.errs.concat(g2.csp).join(' ; '));
  if (SHOT) await g2.screenshot({ path: SHOT + '/home_full.png', fullPage: true });

  // ---- logged in (login is ON for this server)
  let u = await mk(); await u.goto(BASE + '/home');
  const csrf = await u.evaluate(async () => (await (await fetch('/api/me')).json()).csrf);
  const reg = await u.evaluate(async c => (await fetch('/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF': c }, body: JSON.stringify({ username: 'maria', password: 'correct-horse-9' }) })).status, csrf);
  ok(reg === 200 || reg === 201, 'registered ' + reg);
  const csrf2 = await u.evaluate(async () => (await (await fetch('/api/me')).json()).csrf);
  await u.evaluate(async c => {
    const list = await (await fetch('/api/projects')).json(); const id = list.projects[0].id;
    await fetch('/api/projects/' + id, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-CSRF': c }, body: JSON.stringify({ papers: [{ title: 'Server paper one', year: '2021', url: 'https://example.org/1' }], images: [{ title: 'Server image', thumb: 'https://upload.wikimedia.org/s.png', lc: 'PD' }] }) });
    await fetch('/api/search/papers?q=coral+bleaching');
  }, csrf2);
  await load(u);
  ok(await u.$eval('#pinPapers .pcard b', e => e.textContent) === 'Server paper one', 'server pins shown');
  ok(await u.$$eval('#pinImages .thumb', n => n.length) === 1, 'server image shown');
  ok((await u.$eval('#recent', e => e.textContent)).includes('coral bleaching') && await u.$$eval('#recent .rm', n => n.length) === 0, 'server history shown without x buttons');
  await openSettings(u);
  ok((await u.$eval('#acctName', e => e.textContent)) === 'Signed in as maria' && await u.$eval('#acctLogin', e => e.hidden), 'settings shows who is signed in');
  await u.click('#logoutBtn'); await u.waitForFunction(() => !document.getElementById('acctName') || true); await u.waitForTimeout(500); await u.waitForFunction(() => document.getElementById('recent').textContent !== 'Loading…');
  ok(await u.$$eval('#pinPapers .pcard', n => n.length) === 0, 'after log out the account pins are gone from the page');
  ok(u.errs.length === 0 && u.csp.length === 0, 'no errors / CSP violations (account): ' + u.errs.concat(u.csp).join(' ; '));

  // ---- news banner, guide
  let a = await mk(); await a.goto(BASE + '/home');
  const c3 = await a.evaluate(async () => (await (await fetch('/api/me')).json()).csrf);
  await a.evaluate(async c => { await fetch('/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF': c }, body: JSON.stringify({ username: 'boss', password: 'correct-horse-9' }) }); }, c3);
  const c4 = await a.evaluate(async () => (await (await fetch('/api/me')).json()).csrf);
  await a.evaluate(async c => { await fetch('/api/news', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF': c }, body: JSON.stringify({ title: '<i>New</i> tools added', body: 'Flashcards' }) }); }, c4);
  let n = await mk(); await load(n); await n.waitForFunction(() => !document.getElementById('newsBanner').hidden);
  ok(await n.$eval('#newsTitle', e => e.textContent) === '<i>New</i> tools added' && await n.$$eval('#newsTitle i', x => x.length) === 0, 'news title is text');
  await n.click('#guide summary'); ok(await n.$eval('#guide', e => e.open) && await n.$$eval('#guide li', x => x.length) === 5, 'guide opens with 5 steps');

  // ---- widths
  for (const w of [320, 360, 390, 480, 768]) {
    const p = await mk({ viewport: { width: w, height: 800 } }, seed); await load(p);
    const o = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, tw: document.querySelector('.top').scrollWidth, tc: document.querySelector('.top').clientWidth }));
    ok(o.sw <= o.cw && o.tw <= o.tc, `no horizontal scroll at ${w}px (${JSON.stringify(o)})`);
    const small = await p.$$eval('.tool,.rrow a,.rm,.go,.modepill button,.seg button,.tabs2 button,.bnav a,.bnav button,.all', els => els.filter(e => { const h = e.getBoundingClientRect().height; return h > 0 && h < 40; }).length);
    ok(small === 0, `touch targets at ${w}px`);
    const col = await p.evaluate(() => Math.round(document.querySelector('.app').getBoundingClientRect().width));
    ok(col <= 480 && col <= w, `column is phone width at ${w}px (${col})`);
  }

  await browser.close(); srv.kill();
  console.log(`home page checks: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.log('CRASH', e); process.exit(2); });
