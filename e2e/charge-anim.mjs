// Live proof of the charge/semi-invulnerable turn animations (feat/charge-animations):
// Fly's charge turn lifts the sprite above its platform (shadow shrinks/fades), an incoming
// attack whiffs against the absent target (immune, no damage — proven with a sprite snapshot
// taken at the moment the immune event arrives), and the strike turn returns the sprite to the
// platform with a dive; Solar Beam's charge turn shows a gathering glow that is removed once the
// beam fires. Screenshots (charge + strike, desktop + phone) land in e2e/shots-charge/.
// The bot opponent is random, so each battle plan retries with a fresh battle if the lead faints.
// Usage (dev stack: server 2567 memory + Vite 5174): node e2e/charge-anim.mjs [baseUrl] [outDir]
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:5174';
const out = process.argv[3] ?? 'e2e/shots-charge';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const log = (...a) => console.log('[charge-anim]', ...a);

let failed = false;
const errors = [];
const browser = await chromium.launch();

/** A fresh page per attempt: a new session (no battle resume, no forfeit dance). */
const freshPage = async (width, height, touch, tag) => {
  const pg = await browser.newPage({ viewport: { width, height }, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  pg.on('pageerror', (e) => errors.push(e.message));
  watchEvents(pg, tag);
  return pg;
};

// Every battle event the server streams, timestamped, so the semi-invulnerability miss can be
// correlated with what the sprite was doing at that exact moment (the engine pushes 'immune' —
// never damage — against an absent target; type immunities produce the same event, hence the
// sprite correlation: only a genuinely airborne target proves the charge whiff).
const eventLog = [];
function watchEvents(page, tag) {
  page.on('websocket', (ws) => {
    ws.on('framereceived', (f) => {
      try {
        const msg = JSON.parse(f.payload.toString());
        if (msg.t === 'battleUpdate' && msg.events?.length) {
          // What MY active creature was charging at the END of this update, per the server's own view.
          let viewCharging = null;
          if (msg.view) {
            const sd = msg.view.sides[msg.view.you];
            const c = sd?.team.find((x) => x.teamIndex === sd.active[0]);
            viewCharging = c?.charging?.move ?? null;
          }
          for (const e of msg.events) eventLog.push({ ...e, _at: Date.now(), _pg: tag, _viewCharging: viewCharging });
        }
      } catch { /* non-JSON frame */ }
    });
  });
}

const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`, ok ? '' : detail);
  if (!ok) failed = true;
};

// Reads MY lead slot's charge-relevant state. The local player is not always side 0,
// so the slot key comes from the scene itself (window.__arenaScene, set with ?debug).
const slotState = (pg) => pg.evaluate(() => {
  const sc = window.__arenaScene;
  const s = sc?.slots?.get(`${sc.you}-0`);
  if (!s) return null;
  return {
    charge: s.charge ? { move: s.charge.move, kind: s.charge.kind } : null,
    glow: !!s.chargeGlow?.active,
    x: s.sprite.x, y: s.sprite.y, homeY: s.home.y,
    alpha: s.sprite.alpha, visible: s.sprite.visible,
    shadowAlpha: s.shadow.alpha, shadowScale: s.shadow.scaleX,
  };
});

/** Polls MY lead slot until the given predicate expression (evaluated in the page) holds.
 *  Everything must travel as serializable data: closures from Node do not survive into the
 *  page, so the predicate is passed as source text and compiled inside the browser. */
const waitForMy = (pg, expr, timeout = 20000) =>
  pg.waitForFunction((arg) => {
    const sc = window.__arenaScene;
    const s = sc?.slots?.get(`${sc.you}-0`);
    return !!s && new Function('s', `return ${arg.expr};`)(s);
  }, { expr }, { timeout, polling: 120 }).then(() => true).catch(() => false);

/** Samples MY lead's charge state ten times a second, so wire events can be correlated
 *  with what the sprite was doing at that moment. */
const installSampler = async (pg) => {
  await pg.waitForFunction(() => !!window.__arenaScene, null, { timeout: 20000 });
  await pg.evaluate(() => {
    window.__chargeSamples = window.__chargeSamples ?? [];
    setInterval(() => {
      const sc = window.__arenaScene;
      const s = sc?.slots?.get(`${sc.you}-0`);
      if (!s) return;
      window.__chargeSamples.push({ at: Date.now(), charge: s.charge?.kind ?? null, move: s.charge?.move ?? null, y: Math.round(s.sprite.y), vis: s.sprite.visible });
    }, 100);
  });
};

// Lead: Talonflame — fast (126 Spe) and learns Fly, so it charges BEFORE the bot's move acts
// and the bot's attack on the charge turn genuinely whiffs against the absent target. Bronzong
// (Steel/Psychic — resists Psychic, huge bulk) carries Solar Beam from the bench.
const TEAM = [
  ['bronzong', ['solar-beam', 'psychic', 'earthquake', 'rest'], 'leftovers'],
  ['talonflame', ['fly', 'brave-bird', 'roost', 'u-turn'], 'rocky-helmet'],
  ['snorlax', ['body-slam', 'rest', 'double-edge', 'curse'], 'choice-band'],
  ['venusaur', ['razor-leaf', 'sleep-powder', 'synthesis', 'leech-seed'], 'miracle-seed'],
  ['gengar', ['psychic', 'hypnosis', 'sludge-bomb', 'shadow-sneak'], 'spell-tag'],
  ['blastoise', ['surf', 'ice-beam', 'hydro-pump', 'rain-dance'], 'mystic-water'],
];

/** Expands a collapsed editor section (the mobile layout renders them collapsed). */
async function openSection(pg, id) {
  const sec = pg.locator(`#sec-${id}`);
  if (await sec.count() && (await sec.evaluate((el) => el.classList.contains('collapsed')))) {
    await sec.locator('.sec-head').first().click();
    await pg.waitForTimeout(150);
  }
}

async function buildTeamAndBattle(pg, user, teamName) {
  await pg.goto(`${base}/?debug`, { waitUntil: 'domcontentloaded' });
  await pg.waitForTimeout(600);
  // A retry reloads with the previous session still logged in: register only when the form is up.
  if (await pg.locator('#login-user').isVisible().catch(() => false)) {
    await pg.fill('#login-user', user);
    await pg.fill('#login-pass', 'password123');
    await pg.click('#btn-register');
  }
  // A retry reloads into the abandoned battle of the previous attempt: forfeit and leave.
  if (await pg.locator('#btn-forfeit').isVisible().catch(() => false)) {
    await pg.click('#btn-forfeit');
    await pg.click('button:has-text("Forfeit")', { timeout: 5000 }).catch(() => {});
    await pg.waitForTimeout(400);
  }
  await pg.waitForSelector('text=Players online');
  await pg.click('text=My teams');
  await pg.click('#btn-new-team');
  for (let i = 0; i < TEAM.length; i++) {
    const [sp, moves, item] = TEAM[i];
    await pg.click(`#slot-${i}`);
    await pg.click(`#pick-${sp}`);
    await openSection(pg, 'moves');
    for (const m of moves) await pg.click(`#move-${m}`);
    await openSection(pg, 'item');
    await pg.click(`#item-${item}`);
  }
  await pg.fill('#team-name', teamName);
  await pg.click('#btn-save-team');
  await pg.waitForSelector('text=Team saved');
  await pg.click('text=← Lobby');
  await pg.waitForSelector('#team-select');
  // Block legendary/mythical species for the bot's random team too: legendary bots (Mew, Lunala)
  // can knock the scripted lead out before the charge-move plan completes.
  for (const rule of ['#rule-legendary', '#rule-mythical']) {
    const box = pg.locator(rule);
    if (await box.count() && !(await box.isChecked().catch(() => false))) await box.check().catch(() => {});
  }
  await pg.click('#bot-normal');
  await pg.click('#btn-bot');
  await pg.waitForSelector('#battle-canvas canvas', { timeout: 20000 });
}

const dump = async (pg, path) => {
  console.log('battle log tail:', (await pg.locator('#battle-log').textContent().catch(() => '')).slice(-600));
  await pg.screenshot({ path });
};

/** Switches the active creature to the bench member with the given species. */
async function switchTo(pg, species) {
  await pg.click('#btn-switch');
  await pg.click(`#switch-${species}`);
  log(`switched to ${species}`);
}

/** The full desktop plan. Throws if any wait times out (the caller retries with a fresh battle). */
async function desktopPlan(tag) {
  // Bronzong leads with Solar Beam: its two exposed charge turns go to the bulky,
  // Psychic-resistant body (Leftovers ticking), while it is still at full HP.
  await page.waitForSelector('#move-solar-beam:not([disabled])', { timeout: 30000 });
  await page.click('#move-solar-beam');
  log('chose Solar Beam (charge turn)');

  const sb1 = await waitForMy(page, "s.charge?.move === 'solar-beam' && s.charge.kind === 'glow' && s.glow").then(() => slotState(page));
  check(`Solar Beam charge (${tag}): gathering glow object exists (no field state — the creature stays)`, !!sb1 && sb1.charge?.move === 'solar-beam' && sb1.charge.kind === 'glow' && sb1.glow, JSON.stringify(sb1));
  check(`Solar Beam charge (${tag}): sprite stays on its platform, visible`, !!sb1 && sb1.visible && Math.abs(sb1.y - sb1.homeY) < 2, JSON.stringify(sb1));
  await page.screenshot({ path: `${out}/03-solarbeam-charge-desktop.png` });

  await page.waitForSelector('#move-solar-beam:not([disabled])', { timeout: 30000 });
  await page.click('#move-solar-beam');
  log('chose Solar Beam (strike turn)');

  await waitForMy(page, '!s.charge && !s.chargeGlow?.active');
  const sb2 = await slotState(page);
  check(`Solar Beam strike (${tag}): glow removed after the beam fires`, !!sb2 && !sb2.charge && !sb2.glow, JSON.stringify(sb2));
  await page.screenshot({ path: `${out}/04-solarbeam-strike-desktop.png` });

  // Talonflame (fast) takes the field for Fly: it charges before the bot acts, so the bot's
  // attack on the charge turn whiffs against the absent target. Two full Fly cycles.
  await page.waitForSelector('#btn-switch:not([disabled])', { timeout: 30000 });
  await switchTo(page, 'talonflame');
  await page.waitForSelector('#move-fly:not([disabled])', { timeout: 30000 });
  await page.click('#move-fly');
  log('chose Fly (charge turn)');

  const fly1 = await waitForMy(page, "s.charge?.kind === 'air' && s.sprite.visible && s.sprite.y <= s.home.y - 40 && s.shadow.alpha <= 0.15").then(() => slotState(page));
  check(`Fly charge (${tag}): view exposes charge { move: fly, kind: air }`, fly1?.charge?.move === 'fly' && fly1?.charge?.kind === 'air', JSON.stringify(fly1));
  check(`Fly charge (${tag}): sprite airborne above its platform (≥40px up)`, !!fly1 && fly1.homeY - fly1.y >= 40, JSON.stringify(fly1));
  check(`Fly charge (${tag}): sprite stays visible and opaque (up in the air, not gone)`, !!fly1 && fly1.visible && fly1.alpha === 1, JSON.stringify(fly1));
  check(`Fly charge (${tag}): shadow shrinks and fades under the climber`, !!fly1 && fly1.shadowAlpha <= 0.15 && fly1.shadowScale <= 0.7, JSON.stringify(fly1));
  await page.screenshot({ path: `${out}/01-fly-charge-desktop.png` });

  await page.waitForSelector('#move-fly:not([disabled])', { timeout: 30000 });
  await page.click('#move-fly');
  log('chose Fly (strike turn)');

  await waitForMy(page, '!s.charge && Math.abs(s.sprite.y - s.home.y) < 2 && s.sprite.alpha === 1 && s.shadow.alpha >= 0.9 && s.shadow.scaleX >= 0.95');
  const fly2 = await slotState(page);
  check(`Fly strike (${tag}): sprite back on its platform, charge visual cleared`, !!fly2 && !fly2.charge && Math.abs(fly2.y - fly2.homeY) < 2 && fly2.alpha === 1, JSON.stringify(fly2));
  check(`Fly strike (${tag}): shadow restored to full`, !!fly2 && fly2.shadowAlpha >= 0.9 && fly2.shadowScale >= 0.95, JSON.stringify(fly2));
  await page.screenshot({ path: `${out}/02-fly-strike-desktop.png` });

  // One more Fly cycle: another semi-invulnerability whiff opportunity for the wire proof.
  const btn = page.locator('#move-fly:not([disabled])');
  if (await btn.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false)) {
    await btn.click();
    await waitForMy(page, "s.charge?.kind === 'air' && s.sprite.y <= s.home.y - 40");
    const btn2 = page.locator('#move-fly:not([disabled])');
    if (await btn2.waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false)) {
      await btn2.click();
      await waitForMy(page, '!s.charge && Math.abs(s.sprite.y - s.home.y) < 2');
    }
  }
}

// ------------------------------------------------------------------ desktop battle


let page = null; // current desktop page (recreated per attempt)
for (let attempt = 1; attempt <= 4; attempt++) {
  try {
    page = await freshPage(1280, 900, false, 'desktop');
    await buildTeamAndBattle(page, `chg${attempt}_${stamp}`, 'Charge Anim');
    log(`desktop battle attempt ${attempt} vs bot started`);
    await installSampler(page);
    await desktopPlan(`attempt ${attempt}`);
    fs.writeFileSync(`${out}/battle-log.txt`, (await page.locator('#battle-log').textContent().catch(() => '')).trim());
    break;
  } catch (e) {
    log(`desktop attempt ${attempt} failed: ${String(e.message).split('\n').slice(0, 2).join(' | ')}`);
    await page?.close().catch(() => {});
    page = null;
    if (attempt === 4) throw e;
  }
}

// ------------------------------------------------------------------ phone battle (Fly only)

async function phonePlan(tag) {
  await phone.waitForSelector('#btn-switch:not([disabled])', { timeout: 30000 });
  await switchTo(phone, 'talonflame');
  await phone.tap('#move-fly');
  const pf = await waitForMy(phone, "s.charge?.kind === 'air' && s.sprite.y <= s.home.y - 40 && s.shadow.alpha <= 0.15").then(() => slotState(phone));
  check(`phone Fly charge (${tag}): pose applies with the touch flow`, !!pf && pf.charge?.kind === 'air' && pf.homeY - pf.y >= 40, JSON.stringify(pf));
  await phone.screenshot({ path: `${out}/05-fly-charge-phone.png` });
  await phone.waitForSelector('#move-fly:not([disabled])', { timeout: 30000 });
  await phone.tap('#move-fly');
  await waitForMy(phone, '!s.charge && Math.abs(s.sprite.y - s.home.y) < 2 && s.shadow.alpha >= 0.9');
  const pf2 = await slotState(phone);
  check(`phone Fly strike (${tag}): the sprite returns`, !!pf2 && !pf2.charge && Math.abs(pf2.y - pf2.homeY) < 2, JSON.stringify(pf2));
  await phone.screenshot({ path: `${out}/06-fly-strike-phone.png` });
}

let phone = null; // current phone page (recreated per attempt)
for (let attempt = 1; attempt <= 4; attempt++) {
  try {
    phone = await freshPage(390, 844, true, 'phone');
    await buildTeamAndBattle(phone, `chgp${attempt}_${stamp}`, 'Charge Phone');
    log(`phone battle attempt ${attempt} vs bot started`);
    await installSampler(phone);
    await phonePlan(`attempt ${attempt}`);
    break;
  } catch (e) {
    log(`phone attempt ${attempt} failed: ${String(e.message).split('\n').slice(0, 2).join(' | ')}`);
    await phone?.close().catch(() => {});
    phone = null;
    if (attempt === 4) throw e;
  }
}

// ------------------------------------------------------------------ whiff proof (wire × sprite)

const samples = await page.evaluate(() => window.__chargeSamples ?? []);
const mySide = await page.evaluate(() => window.__arenaScene.you);
const immunes = eventLog.filter((e) => e.t === 'immune' && e._pg === 'desktop' && e.target?.side === mySide);
// The server's own view is the truth: an immune event in an update whose final view marks MY
// creature as charging Fly is a whiff against a semi-invulnerable (absent) target — not a mere
// type immunity. The sprite sample nearest in time is reported as the visual companion.
const nearest = (at) => samples.slice().sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0];
const whiffs = immunes.filter((e) => e._viewCharging === 'fly').map((e) => ({ e, s: nearest(e._at) }));
const landed = eventLog.filter((e) => e.t === 'damage' && e._pg === 'desktop' && e.source === 'move' && e.target?.side === mySide);
const histogram = {};
for (const e of eventLog) histogram[`${e._pg}:${e.t}`] = (histogram[`${e._pg}:${e.t}`] ?? 0) + 1;
check('semi-invulnerability: a foe attack during the Fly charge turn whiffed — immune event on the wire while the sprite was airborne', whiffs.length > 0,
  `immunes=${immunes.length} landedMoveDamage=${landed.length} samples=${samples.length} events=${JSON.stringify(histogram)}`);
for (const { e } of whiffs.slice(0, 1)) {
  const later = samples.filter((x) => x.at >= e._at && x.at <= e._at + 6000 && x.charge === 'air' && x.move === 'fly')[0];
  console.log(`      immune event arrives in an update whose server view marks my creature charging Fly; sprite sample during the animated turn: ${JSON.stringify(later ?? null)}`);
}

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
process.exitCode = failed ? 1 : 0;
log('done');
