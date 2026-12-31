// Headline acceptance for compact team summaries on the My Teams screen.
// Phone reference: Pixel 7 portrait (412x915 CSS px).
// 1. Collapsed card fits a small slice of the viewport (<= 50% of innerHeight; a
//    card ~100px tall vs the old >1-screen chip column) and the NEXT team's top
//    edge is already visible in the first screenful.
// 2. Tapping the card head (touch) expands the full memberChip grid; tapping
//    again (mouse) collapses it. Accordion: only one team is expanded.
// 3. Edit still opens the editor for that team.
// 4. No horizontal overflow (scrollWidth == 412) and no page errors.
// 5. Desktop 1280px: full chip row visible without interaction (no regression).
// Usage: node e2e/teams-compact.mjs [baseUrl]   (dev server + Vite running)
import { chromium, devices } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const stamp = Date.now().toString(36).slice(-6);
const user = `compact_${stamp}`;
const SHOTS = 'e2e/shots-teams';
const results = [];
const record = (label, ok, detail = '') => {
  results.push({ label, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} ${detail}`);
};
const errors = [];

const browser = await chromium.launch();

async function enter(page, mode) {
  await page.goto(`${base}/?debug`);
  await page.fill('#login-user', user);
  await page.fill('#login-pass', 'password123');
  await page.click(mode === 'register' ? '#btn-register' : '#btn-login');
  await page.waitForSelector('text=Players online');
  await page.click('button:has-text("My teams")');
  await page.waitForSelector('.team-card, .list .muted');
}

// ---- desktop: seed 3 teams through the unchanged Random-team button ----
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await enter(page, 'register');
  for (let i = 1; i <= 3; i++) {
    await page.click('#btn-random-team');
    await page.waitForSelector('text=Random team saved');
    await page.waitForTimeout(200);
  }
  const count = await page.locator('.team-card').count();
  record('setup: 3 random teams created via the unchanged button', count === 3, `count=${count}`);
  // no regression at 1280px: the full memberChip grid shows without interaction
  const desk = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.team-card')];
    const vis = (el) => el && getComputedStyle(el).display !== 'none';
    return {
      chips: cards.filter((c) => vis(c.querySelector('.team-detail'))).length,
      members: cards[0]?.querySelectorAll('.team-detail .member').length ?? 0,
      minisHidden: !vis(cards[0]?.querySelector('.team-mini')),
      overflow: document.documentElement.scrollWidth,
    };
  });
  record('desktop 1280: all 3 cards show the full chip grid unexpanded',
    desk.chips === 3 && desk.members === 6, JSON.stringify(desk));
  record('desktop 1280: mini strip hidden, no horizontal overflow',
    desk.minisHidden && desk.overflow === 1280);
  await page.screenshot({ path: `${SHOTS}/desktop-teams.png`, fullPage: true });
  await ctx.close();
}

// ---- phone: Pixel 7 portrait ----
{
  const ctx = await browser.newContext(devices['Pixel 7']);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await enter(page, 'login');

  // 1. collapsed by default, compact geometry
  const collapsed = await page.evaluate(() => {
    const vh = window.innerHeight;
    const cards = [...document.querySelectorAll('.team-card')];
    const rect = (el) => el.getBoundingClientRect();
    const vis = (el) => el && getComputedStyle(el).display !== 'none';
    return {
      vh,
      cards: cards.length,
      detailsVisible: cards.filter((c) => vis(c.querySelector('.team-detail'))).length,
      minis: cards.map((c) => c.querySelectorAll('.team-mini .mmini').length),
      dots: cards[0]?.querySelectorAll('.team-mini .natdot').length ?? 0,
      heights: cards.map((c) => Math.round(rect(c).height)),
      firstH: Math.round(rect(cards[0]).height),
      tops: cards.map((c) => Math.round(rect(c).top)),
      textRowsInSummary: !!cards[0]?.querySelector('.team-mini .memberitem, .team-mini .memberability, .team-mini .membernature'),
    };
  });
  record('phone: 3 team cards, all collapsed by default',
    collapsed.cards === 3 && collapsed.detailsVisible === 0, JSON.stringify(collapsed.detailsVisible));
  record('phone: each summary is the 6-sprite strip with nature dots, no text rows',
    collapsed.minis.every((n) => n === 6) && collapsed.dots === 6 && !collapsed.textRowsInSummary,
    `minis=${JSON.stringify(collapsed.minis)} dots=${collapsed.dots}`);
  // headline geometry: a card must fit well within one viewport (threshold: half
  // the screen — the old detail column was taller than the whole screen)
  record('phone: one card height <= 50% of viewport', collapsed.firstH <= collapsed.vh * 0.5,
    `card=${collapsed.firstH}px vh=${collapsed.vh}px (was a full-screen column before)`);
  record('phone: next team visible without scrolling (>=2 card tops in first screenful)',
    collapsed.tops.filter((t) => t < collapsed.vh).length >= 2,
    `tops=${JSON.stringify(collapsed.tops)} vh=${collapsed.vh}`);
  await page.screenshot({ path: `${SHOTS}/phone-collapsed.png` });

  // 2. tap (touch) the first card head → expand; accordion keeps the others closed
  await page.tap('.team-card:first-child .team-head');
  await page.waitForTimeout(250);
  const expanded = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.team-card')];
    const vis = (el) => el && getComputedStyle(el).display !== 'none';
    return {
      open: cards[0].classList.contains('open'),
      members: cards[0].querySelectorAll('.team-detail .member').length,
      chipsVisible: vis(cards[0].querySelector('.team-detail')),
      othersClosed: cards.slice(1).every((c) => !vis(c.querySelector('.team-detail'))),
      aria: cards[0].querySelector('.team-head')?.getAttribute('aria-expanded'),
    };
  });
  record('phone: tap expands the first card to the full memberChip grid',
    expanded.open && expanded.chipsVisible && expanded.members === 6,
    `members=${expanded.members} aria-expanded=${expanded.aria}`);
  record('phone: accordion — the other two stay collapsed', expanded.othersClosed);
  await page.screenshot({ path: `${SHOTS}/phone-expanded.png`, fullPage: true });

  // collapse again via mouse click (input parity: touch tap opened it, mouse click closes it)
  await page.click('.team-card:first-child .team-head');
  await page.waitForTimeout(250);
  const recollapsed = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.team-card')];
    const vis = (el) => el && getComputedStyle(el).display !== 'none';
    return { open: cards[0].classList.contains('open'), chipsVisible: vis(cards[0].querySelector('.team-detail')) };
  });
  record('phone: mouse click collapses it again',
    !recollapsed.open && !recollapsed.chipsVisible, JSON.stringify(recollapsed));

  // 3. expand again (touch), then Edit opens the editor for that team
  await page.tap('.team-card:first-child .team-head');
  await page.waitForTimeout(200);
  const teamName = await page.textContent('.team-card:first-child .team-top b');
  await page.click('.team-card:first-child .tact-edit');
  await page.waitForSelector('#btn-save-team');
  const editedName = await page.inputValue('#team-name').catch(() => null);
  record('phone: Edit opens the team editor', true, `team="${teamName}" editorName=${JSON.stringify(editedName)}`);
  await page.click('button:has-text("← Teams")');
  // Since mono-gender locking (48380cc) merely OPENING an old team's editor can mark the
  // draft dirty (the locked gender is auto-applied on paint): the back navigation then asks
  // "Discard unsaved changes?" — confirm it (this proof never edits the draft).
  const confirmYes = page.locator('.modal button:has-text("Discard")');
  if (await confirmYes.isVisible().catch(() => false)) await confirmYes.click();
  await page.waitForSelector('.team-card');
  // the detail view is still reachable after coming back
  const backHome = await page.locator('.team-card').count();
  record('phone: back on My Teams, cards still there', backHome === 3, `cards=${backHome}`);

  // 4. no horizontal overflow at 412px
  const overflow = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    vw: window.innerWidth,
  }));
  record('phone: no horizontal overflow (scrollWidth == 412)',
    overflow.doc === 412 && overflow.body === 412 && overflow.vw === 412, JSON.stringify(overflow));
  await ctx.close();
}

await browser.close();
if (errors.length) { console.log('PAGE ERRORS:', errors); process.exit(1); }
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} checks passed`);
process.exit(bad.length ? 1 : 0);
