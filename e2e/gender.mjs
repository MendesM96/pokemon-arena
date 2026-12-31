// Live Playwright proof for the gender system (own dev stack: server PORT=2587 memory store +
// Vite 5194; the shared 5174/2567 stack and the production 8045 belong to other checkouts):
// 1. editor, Basculegion: the ♂/♀ gender toggle switches the statbox numbers AND the sprite
//    (male 120/112/65/80/75/78 → female 120/92/65/100/75/78; Lv50 Atk 132 → 112), the ♀ chip
//    shows on the identity card, Porygon gets NO picker (genderless), Frillish keeps its stats
//    but swaps to the female sprite asset (cosmetic gender difference);
// 2. a seeded in-page engine probe over the SAME served sources: Attract lands only on an
//    opposite-gender target (same-gender and genderless fail), Rivalry deals exactly x1.25 vs
//    the same gender and x0.75 vs the opposite (genderless x1) — exact damage numbers;
// 3. a real two-player battle: machamp ♂ with Attract vs snorlax ♀ — the gender ♂/♀ chips are
//    painted beside BOTH creatures' names (battle HUD, both sides), Attract lands ("fell in
//    love!" in the log), and a same-gender battle shows the official fail.
// Screenshots to e2e/shots-gender/. Usage: node e2e/gender.mjs [baseUrl] [outDir]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const base = process.argv[2] ?? 'http://127.0.0.1:5194';
const out = process.argv[3] ?? 'e2e/shots-gender';
fs.mkdirSync(out, { recursive: true });
const stamp = Date.now().toString(36).slice(-6);
const errors = [];
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
page.on('pageerror', (e) => errors.push(e.message));

const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`, ok ? '' : detail);
  if (!ok) process.exitCode = 1;
};

await page.goto(`${base}/?debug`);
await page.fill('#login-user', `gender_${stamp}`);
await page.fill('#login-pass', 'password123');
await page.click('#btn-register');
await page.waitForSelector('text=Players online').catch(async () => {
  await page.click('#btn-login');
  await page.waitForSelector('text=Players online');
});

await page.click('text=My teams');
await page.click('#btn-new-team');
await page.waitForSelector('#species-search');

/** Reads the editor identity card + statbox + gender picker state. */
const readEditor = () => page.evaluate(() => {
  const sp = document.querySelector('.idcard .sprite.big');
  const h2 = document.querySelector('.idcard h2')?.textContent.replace(/\s+/g, ' ') ?? '';
  const box = document.querySelector('.statbox')?.textContent.replace(/\s+/g, ' ') ?? '';
  const abilities = [...document.querySelectorAll('#sec-ability .card-title')].map((e) => e.textContent?.replace(/\s+/g, ' ').trim() ?? '');
  return {
    sprite: sp?.getAttribute('src') ?? '',    h2, box, abilities,
    pickerM: !!document.getElementById('gender-m'),
    pickerF: !!document.getElementById('gender-f'),
    mOn: document.getElementById('gender-m')?.classList.contains('on') ?? false,
    fOn: document.getElementById('gender-f')?.classList.contains('on') ?? false,
    mDisabled: document.getElementById('gender-m')?.disabled ?? null,
    fDisabled: document.getElementById('gender-f')?.disabled ?? null,
  };
});
const pick = async (query, id) => {
  await page.fill('#species-search', query);
  await page.waitForTimeout(200);
  await page.click(`#pick-${id}`);
  await page.waitForTimeout(400);
};

// ---- 1 · Basculegion: the gender is a forme switch ----
await pick('basculegion', 'basculegion-male');
await page.waitForTimeout(200);
const male = await readEditor();
check('Basculegion editor: gender picker present, ♂ selected by default (the dex default forme)',
  male.pickerM && male.pickerF && male.mOn && !male.fOn, JSON.stringify({ p: male.pickerM, m: male.mOn, f: male.fOn }));
check('Basculegion ♂ sprite is the male forme asset', male.sprite.includes('basculegion-male-front'), male.sprite);
check('Basculegion ♂ statbox shows the male Lv50 stats (195 HP / 132 Atk / 85 Def / 100 SpA / 95 SpD / 98 Spe)',
  ['195', '132', '85', '100', '95', '98'].every((n) => male.box.includes(n)), male.box);
check('Basculegion ♂ identity card shows the ♂ chip (matching the battle HUD)', /♂/.test(male.h2) && !/♀/.test(male.h2), male.h2);

await page.click('#gender-f');
await page.waitForTimeout(400);
const female = await readEditor();
check('Basculegion ♀: the picker moved to ♀', female.pickerF && female.fOn && !female.mOn, JSON.stringify({ m: female.mOn, f: female.fOn }));
check('Basculegion ♀ sprite switched to the female forme asset', female.sprite.includes('basculegion-female-front'), female.sprite);
check('Basculegion ♀ statbox shows the female Lv50 stats (Atk 132→112, SpA 100→120, same 195 HP / 85 Def / 95 SpD / 98 Spe)',
  female.box.includes('112') && female.box.includes('120') && female.box.includes('195') && female.box.includes('85') && female.box.includes('95') && female.box.includes('98')
  && !female.box.includes('132'), female.box);
check('Basculegion ♀ statbox carries the ♀ delta chips (♀ −20 Atk / ♀ +20 SpA)',
  female.box.includes('♀ -20') && female.box.includes('♀ +20'), female.box);
check('Basculegion ♀ identity card shows the ♀ chip next to the name', /♀/.test(female.h2), female.h2);
check('Basculegion ♀ keeps its official ability pool (Swift Swim / Adaptability / Mold Breaker)',
  ['Swift Swim', 'Adaptability', 'Mold Breaker'].every((a) => female.abilities.some((x) => x.startsWith(a))), JSON.stringify(female.abilities));
await page.screenshot({ path: path.join(out, '1-basculegion-female-editor.png'), fullPage: true });

// Meowstic: the ability pool itself differs per gender.
await page.click('text=Change creature');
await page.waitForTimeout(200);
await pick('meowstic', 'meowstic-male');
await page.waitForTimeout(200);
const meowM = await readEditor();
check('Meowstic ♂ offers Prankster (the male hidden ability)', meowM.abilities.some((x) => x.startsWith('Prankster')), JSON.stringify(meowM.abilities));
await page.click('#gender-f');
await page.waitForTimeout(400);
const meowF = await readEditor();
check('Meowstic ♀ swaps Prankster for Competitive (official female hidden ability)',
  !meowF.abilities.some((x) => x.startsWith('Prankster')) && meowF.abilities.some((x) => x.startsWith('Competitive')), JSON.stringify(meowF.abilities));
check('Meowstic ♀ keeps the same base stats (identical formes)', meowM.box === meowF.box, `${meowM.box} vs ${meowF.box}`);
await page.screenshot({ path: path.join(out, '2-meowstic-female-editor.png'), fullPage: true });

// ---- 2 · Porygon: genderless species get no picker at all ----
await page.click('text=Change creature');
await page.waitForTimeout(200);
await pick('porygon', 'porygon');
await page.waitForTimeout(200);
const pory = await readEditor();
check('Porygon: NO gender picker (genderless species)', !pory.pickerM && !pory.pickerF && !/[♀♂]/.test(pory.h2), JSON.stringify({ m: pory.pickerM, f: pory.pickerF }));

// ---- Mono-gender species: the single gender is auto-selected and LOCKED ----
await page.click('text=Change creature');
await page.waitForTimeout(200);
await pick('gallade', 'gallade');
await page.waitForTimeout(200);
const gal = await readEditor();
check('Gallade: gender picker shown with ♂ auto-selected', gal.pickerM && gal.pickerF && gal.mOn && !gal.fOn, JSON.stringify({ m: gal.mOn, f: gal.fOn }));
check('Gallade: the gender is LOCKED (both buttons disabled, nothing to change)', gal.mDisabled && gal.fDisabled, JSON.stringify({ m: gal.mDisabled, f: gal.fDisabled }));
check('Gallade: ♂ chip on the identity card', /♂/.test(gal.h2) && !/♀/.test(gal.h2), gal.h2);
await page.locator('.idcard').screenshot({ path: path.join(out, '3a-gallade-locked-male.png') });
await page.click('text=Change creature');
await page.waitForTimeout(200);
await pick('miltank', 'miltank');
await page.waitForTimeout(200);
const milk = await readEditor();
check('Miltank: ♀ auto-selected and locked (both buttons disabled)', milk.fOn && !milk.mOn && milk.mDisabled && milk.fDisabled, JSON.stringify({ m: milk.mOn, f: milk.fOn, md: milk.mDisabled, fd: milk.fDisabled }));
check('Miltank: ♀ chip on the identity card', /♀/.test(milk.h2) && !/♂/.test(milk.h2), milk.h2);
await page.locator('.idcard').screenshot({ path: path.join(out, '3b-miltank-locked-female.png') });

// ---- 3 · Frillish: cosmetic gender difference — same stats, female sprite asset ----
await page.click('text=Change creature');
await page.waitForTimeout(200);
await pick('frillish', 'frillish-male');
await page.waitForTimeout(200);
const frillM = await readEditor();
check('Frillish: gender picker offered (both genders in the official games)', frillM.pickerM && frillM.pickerF, '');
check('Frillish ♂ sprite is the species asset', frillM.sprite.includes('frillish-male-front'), frillM.sprite);
await page.click('#gender-f');
await page.waitForTimeout(400);
const frillF = await readEditor();
check('Frillish ♀ sprite swaps to the female variant asset', frillF.sprite.includes('frillish-female-front'), frillF.sprite);
check('Frillish ♀ stats unchanged (cosmetic difference only)',
  frillM.box.split('Total')[0] === frillF.box.split('Total')[0], `${frillM.box} vs ${frillF.box}`);
await page.screenshot({ path: path.join(out, '3-frillish-female-editor.png'), fullPage: true });

// ---- 4 · Seeded engine probe over the SAME served sources ----
const sharedUrl = new URL('/@fs/' + path.resolve('shared/src/index.ts'), base).href;
const probe = await page.evaluate(async (url) => {
  const m = await import(url);
  const dex = m.DEX;
  const stats = m.calcStats;
  const out2 = [];
  const fail = (s) => out2.push(`FAIL ${s}`);
  const team = (sp, gender, moves, ability) => ({
    name: 'x',
    members: [
      { species: sp, moves: moves ?? dex.species[sp].learnset.slice(0, 4), item: 'focus-sash', ability, gender },
      ...['pikachu', 'snorlax', 'machamp', 'alakazam', 'gengar'].map((f) => ({ species: f, moves: dex.species[f].learnset.slice(0, 4), item: 'choice-band' })),
    ],
  });
  // --- Attract (Bulbapedia: works only between opposite genders; genderless immune) ---
  const attract = (u, t, targetAbility = '') => {
    const b = m.createBattle(dex, 'singles', [
      team('machamp', undefined, ['attract', 'cross-chop', 'rock-slide', 'earthquake']),
      team('snorlax', undefined, ['tackle', 'body-slam', 'rest', 'curse'], targetAbility),
    ], ['A', 'B'], 7).state;
    b.sides[0].team[b.sides[0].active[0]].gender = u;
    b.sides[1].team[b.sides[1].active[0]].gender = t;
    const r = m.applyTurn(b, dex, [[{ type: 'move', move: 0 }], [{ type: 'move', move: 0 }]], { forceCrit: false, forceRoll: 100, forceHit: true });
    const target = r.state.sides[1].team[r.state.sides[1].active[0]];
    return { landed: target.infatuatedBy === r.state.sides[0].team[r.state.sides[0].active[0]].uid, log: r.events.map((e) => e.msg ?? '').join(' | ') };
  };
  const land = attract('M', 'F');
  land.landed ? out2.push('PASS attract M→F lands') : fail(`attract M→F did not land (${land.log})`);
  const same = attract('M', 'M');
  !same.landed ? out2.push('PASS attract M→M fails') : fail('attract M→M landed');
  const noT = attract('M', undefined);
  !noT.landed ? out2.push('PASS attract → genderless fails') : fail('attract landed on genderless');
  const noU = attract(undefined, 'F');
  !noU.landed ? out2.push('PASS attract genderless→F fails') : fail('attract landed from genderless');

  // --- Rivalry (Bulbapedia: x1.25 same gender, x0.75 opposite, x1 genderless) ---
  // Earthquake power 100: x1.25 → exactly 125, x0.75 → exactly 75. Water both sides: no STAB,
  // x1 type. Formula: floor(22 * power / 50) + 2 → 46 / 57 / 35.
  const quake = dex.moves['earthquake'];
  const c = (ability, gender) => ({
    level: 50, types: ['Water'], stats: { hp: 200, atk: 100, def: 100, spa: 100, spd: 100, spe: 100 },
    boosts: { atk: 0, def: 0, spa: 0, spd: 0 }, status: null, item: null, ability, gender,
  });
  const dmg = (u, t, ability = 'rivalry') =>
    m.calcDamage({ attacker: c(ability, u), defender: c('', t), move: quake, crit: false, roll: 100, spread: false, weather: null }).damage;
  const dNone = dmg('M', 'M', ''), dSame = dmg('M', 'M'), dOpp = dmg('M', 'F'), dG1 = dmg('M', undefined), dG2 = dmg(undefined, 'F');
  dSame === 57 && dNone === 46 ? out2.push(`PASS rivalry same-gender x1.25 (${dSame} vs ${dNone})`) : fail(`rivalry same ${dSame} vs baseline ${dNone}`);
  dOpp === 35 ? out2.push(`PASS rivalry opposite-gender x0.75 (${dOpp})`) : fail(`rivalry opposite ${dOpp}`);
  dG1 === 46 && dG2 === 46 ? out2.push('PASS rivalry genderless x1') : fail(`rivalry genderless ${dG1}/${dG2}`);
  // --- Gendered formes build with the female stats (the wire state's source of truth) ---
  const f = m.buildCreature(dex, team('basculegion-male', 'F').members[0], 0, 0);
  const maleStats = stats(dex.species['basculegion-male'].baseStats, 50);
  JSON.stringify(f.stats) === JSON.stringify({ hp: 195, atk: 112, def: 85, spa: 120, spd: 95, spe: 98 })
    ? out2.push(`PASS F Basculegion built with female stats ${JSON.stringify(f.stats)}`)
    : fail(`F Basculegion stats ${JSON.stringify(f.stats)} (male would be ${JSON.stringify(maleStats)})`);
  const o = m.buildCreature(dex, team('basculegion-male', undefined).members[0], 0, 0);
  JSON.stringify(o.stats) === JSON.stringify(maleStats) ? out2.push('PASS old team (no gender) keeps the species stats') : fail(`old-team stats ${JSON.stringify(o.stats)}`);
  return out2;
}, sharedUrl).catch((e) => [`FAIL probe crashed: ${e}`]);
for (const line of probe) check(`probe: ${line}`, line.startsWith('PASS'), line);

// ---- 5 · Real two-player battle: ♂/♀ chips on both sides + Attract landing ----
const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const ctxB = await browser.newContext({ viewport: { width: 412, height: 915 } });
const A = await ctxA.newPage();
const B = await ctxB.newPage();
for (const p of [A, B]) {
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => localStorage.setItem('arena.speed', '6'));
}
const register = async (p, name) => {
  await p.goto(`${base}/?debug`);
  await p.fill('#login-user', name);
  await p.fill('#login-pass', 'password123');
  await p.click('#btn-register');
  await p.waitForSelector('text=Players online');
};
const nameA = `gen_${stamp}_a`;
const nameB = `gen_${stamp}_b`;
await register(A, nameA);
await register(B, nameB);

const build = async (p, sp, gender, moves, fillers, query) => {
  await p.click('text=My teams');
  await p.click('#btn-new-team');
  await p.waitForSelector('#species-search');
  await p.fill('#species-search', query ?? sp);
  await p.click(`#pick-${sp}`);
  await p.waitForTimeout(300);
  await p.click(gender === 'F' ? '#gender-f' : '#gender-m');
  await p.waitForTimeout(200);
  await p.click('#sec-chip-moves');
  for (const m of moves) await p.click(`#move-${m}`);
  await p.click('#sec-chip-item');
  await p.waitForSelector('#item-list');
  await p.click('#itemtab-all');
  await p.click('#item-leftovers');
  await p.waitForTimeout(120);
  for (let i = 1; i <= 5; i++) {
    await p.click(`#slot-${i}`);
    await p.fill('#species-search', fillers[i - 1]);
    await p.click(`#pick-${fillers[i - 1]}`);
    await p.waitForTimeout(150);
    await p.click('#sec-chip-moves');
    for (let j = 0; j < 4; j++) {
      const mb = await p.$$('#move-list .mv:not([disabled])');
      if (mb[j]) { await mb[j].click(); await p.waitForTimeout(60); }
    }
    await p.click('#sec-chip-item');
    await p.waitForSelector('#item-list');
    await p.click('#itemtab-all');
    await p.click(`#item-${['oran-berry', 'sitrus-berry', 'cheri-berry', 'aspear-berry', 'leppa-berry'][i - 1]}`);
    await p.waitForTimeout(120);
  }
  await p.click('#slot-0');
  await p.fill('#team-name', 'Gendered');
  await p.click('#btn-save-team');
  await p.waitForSelector('text=Team saved');
  await p.click('text=← Lobby');
  await p.waitForSelector('#team-select');
};
// machamp ♂ leads with Attract; snorlax ♀ leads. machamp (55) outspeeds snorlax (30).
await build(A, 'machamp', 'M', ['attract', 'cross-chop', 'rock-slide', 'earthquake'], ['pikachu', 'snorlax', 'alakazam', 'gengar', 'dodrio']);
await build(B, 'snorlax', 'F', ['tackle', 'body-slam', 'rest', 'curse'], ['pikachu', 'machamp', 'alakazam', 'gengar', 'dodrio']);

await A.click('#btn-queue');
await A.waitForSelector('#btn-unqueue');
await B.click('#btn-queue');
await Promise.all([A.waitForSelector('#battle-canvas canvas'), B.waitForSelector('#battle-canvas canvas')]);
await A.waitForTimeout(2500);

// The ♂/♀ chip beside the name on BOTH sides (Phaser slot chips via the debug test hook).
const chips = await Promise.all([A, B].map((p) => p.evaluate(() => {
  const s = window.__arenaScene;
  if (!s) return null;
  return [...s.slots.values()].map((x) => ({ name: x.name, gender: x.gender ?? '', chip: x.genderText.text, visible: x.genderText.visible, sprite: x.sprite.texture.key }));
})));
check('battle: machamp ♂ chip beside its name (own side)', chips[0]?.some((c) => c?.name === 'Machamp' && c.chip === '♂' && c.visible), JSON.stringify(chips[0]));
check('battle: snorlax ♀ chip beside its name (opponent side)', chips[0]?.some((c) => c?.name === 'Snorlax' && c.chip === '♀' && c.visible), JSON.stringify(chips[0]));
check('battle: the opponent ALSO paints the gender chips (both sides public)', chips[1]?.some((c) => c?.name === 'Machamp' && c.chip === '♂' && c.visible) && chips[1]?.some((c) => c?.name === 'Snorlax' && c.chip === '♀' && c.visible), JSON.stringify(chips[1]));

// Turn 1: machamp uses Attract (move 0) while snorlax attacks.
await A.click('#controls .movebtn');
await page.waitForTimeout(400);
const targets = await A.$$('#controls .targetbtn:not([disabled])');
if (targets.length) await targets[0].click();
await B.waitForTimeout(300);
await B.click('#controls .movebtn').catch(() => {});
await page.waitForTimeout(5000);
const logA = await A.evaluate(() => document.getElementById('battle-log')?.textContent ?? '');
check('battle: Attract landed — "fell in love!" in the log', logA.includes('fell in love'), logA.slice(0, 400));
check('battle: the ♀ snorlax shows the infatuation ("in love with its foe")', logA.includes('in love with its foe'), logA.slice(0, 400));
await A.screenshot({ path: path.join(out, '4-battle-attract-lands.png'), fullPage: true });
await B.screenshot({ path: path.join(out, '4-battle-attract-B-phone.png'), fullPage: true });
const leaveBattle = async (p) => {
  await p.click('#btn-forfeit').catch(() => {});
  await p.locator('.modal button', { hasText: 'Forfeit' }).first().click().catch(() => {});
  await p.click('#btn-back-lobby').catch(() => {});
  await p.waitForSelector('#team-select').catch(() => {});
  await p.waitForTimeout(500);
};

await leaveBattle(A);
await leaveBattle(B);

// Same-gender rematch: attract FAILS (official behaviour, "But it failed!").
await build(A, 'machamp', 'M', ['attract', 'cross-chop', 'rock-slide', 'earthquake'], ['pikachu', 'snorlax', 'alakazam', 'gengar', 'dodrio']);
await build(B, 'snorlax', 'M', ['tackle', 'body-slam', 'rest', 'curse'], ['pikachu', 'machamp', 'alakazam', 'gengar', 'dodrio']);
await A.click('#btn-queue');
await A.waitForSelector('#btn-unqueue');
await B.click('#btn-queue');
await Promise.all([A.waitForSelector('#battle-canvas canvas'), B.waitForSelector('#battle-canvas canvas')]);
await A.waitForTimeout(2000);
await A.click('#controls .movebtn');
await page.waitForTimeout(400);
const targets2 = await A.$$('#controls .targetbtn:not([disabled])');
if (targets2.length) await targets2[0].click();
await B.waitForTimeout(300);
await B.click('#controls .movebtn').catch(() => {});
await page.waitForTimeout(5000);
const logSame = await A.evaluate(() => document.getElementById('battle-log')?.textContent ?? '');
check('battle: same-gender Attract FAILS — no love, "But it failed!"',
  !logSame.includes('fell in love') && logSame.includes('But it failed'), logSame.slice(0, 400));
await A.screenshot({ path: path.join(out, '5-battle-attract-same-gender-fails.png'), fullPage: true });
await leaveBattle(A);
await leaveBattle(B);

// ---- 6 · A gendered forme on the battlefield: F Basculegion shows the female sprite ----
await build(A, 'basculegion-male', 'F', ['wave-crash', 'liquidation', 'hex', 'ice-beam'], ['pikachu', 'snorlax', 'alakazam', 'gengar', 'dodrio'], 'basculegion');
await A.click('#btn-bot');
await A.waitForSelector('#battle-canvas canvas');
await A.waitForTimeout(2500);
const botScene = await A.evaluate(() => {
  const s = window.__arenaScene;
  if (!s) return null;
  return [...s.slots.values()].map((x) => ({ name: x.name, chip: x.genderText.text, visible: x.genderText.visible, sprite: x.sprite.texture.key, statsHp: null }));
});
check('battle vs bot: F Basculegion paints the female forme sprite (own side, back view)',
  botScene?.some((c) => c?.name === 'Basculegion' && c.sprite.includes('basculegion-female-back')), JSON.stringify(botScene));
check('battle vs bot: F Basculegion carries the ♀ chip', botScene?.some((c) => c?.name === 'Basculegion' && c.chip === '♀' && c.visible), JSON.stringify(botScene));
await A.screenshot({ path: path.join(out, '6-battle-basculegion-female.png'), fullPage: true });
await leaveBattle(A);

if (errors.length) { console.log('pageerrors:', errors.join(' | ')); process.exitCode = 1; }
await browser.close();
console.log('e2e/gender done');
