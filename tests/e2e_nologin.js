// Login switched off (the default). Starts the app with LOGIN_ENABLED=0.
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
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => { if (m.type() === 'error' && !/favicon|404|401|403/.test(m.text())) errs.push(m.text()); });
  await p.goto(BASE + '/'); await p.waitForFunction(() => document.getElementById('recent').textContent !== 'Loading…');
  ok(new URL(p.url()).pathname === '/home', 'main address opens /home: ' + p.url());
  const vis = sel => p.$eval(sel, e => getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0).catch(() => false);
  ok(await p.$$eval('#acct, #acctLogin, #logoutBtn', n => n.length) === 0, 'home: no account section exists');
  await p.click('.bnav [data-open=settings]'); await p.waitForSelector('#settings:not([hidden])');
  ok(!(await p.evaluate(() => document.body.innerText)).match(/log in|sign in|create account|sign up/i), 'home and settings: no login wording anywhere');
  await p.keyboard.press('Escape');
  const o = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  ok(o.sw <= o.cw, 'no horizontal scroll');
  await p.screenshot({ path: '/tmp/shots/nologin_home.png' });
  await p.click('.tool[data-tool=workspace]'); await p.waitForURL(u => u.pathname === '/workspace');
  await p.waitForFunction(() => document.getElementById('saveState').textContent !== '');
  ok(!(await vis('#authBtn')) && !(await vis('#tabHist')), 'workspace: no login button, no history tab');
  ok(await p.$eval('#saveState', e => e.textContent) === 'Saved in this browser only', 'workspace says saved in this browser');
  await p.fill('#q', 'coral bleaching'); await p.click('#sform button[type=submit]');
  await p.waitForSelector('#paperList .card'); ok(await p.$$eval('#paperList .card', n => n.length) === 3, 'search works without an account');
  await p.click('#paperList .card h3 button >> nth=0'); await p.click('text=📌 Pin');
  await p.goto(BASE + '/home'); await p.waitForFunction(() => document.getElementById('pinPapers').textContent !== 'Loading…');
  ok(await p.$eval('#nPapers', e => e.textContent) === '1', 'pin shows on the home page');
  const reg = await p.evaluate(async () => { const m = await (await fetch('/api/me')).json(); const r = await fetch('/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF': m.csrf }, body: JSON.stringify({ username: 'x1', password: 'correct-horse-9' }) }); return r.status; });
  ok(reg === 403, 'server refuses sign-up: ' + reg);
  ok(errs.length === 0, 'no page errors: ' + errs.join(' ; '));
  await browser.close(); srv.kill();
  console.log(`login-off checks: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.log('CRASH', e); process.exit(2); });
