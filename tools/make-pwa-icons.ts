// Generates the PWA app icons (192/512 + maskable variants) into client/public/icons.
// The emblem is composed from the game's existing art: the Charmander front sprite from
// client/public/assets/creatures on the lobby background color (#1d2033) with an accent
// ring (#ffb347). Run: npx tsx tools/make-pwa-icons.ts
// Rendering uses Playwright's headless Chromium (already a dev dependency) to rasterize a
// canvas — no extra image library is pulled in.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'client/public/icons');
const SPRITE = path.join(ROOT, 'client/public/assets/creatures/charmander-front.png');
const BG = '#1d2033'; // lobby --bg
const ACCENT = '#ffb347'; // lobby --accent
const RING = 1.0; // accent ring relative to the tile edge (any purpose)

fs.mkdirSync(OUT, { recursive: true });

const html = `<!doctype html><body style="margin:0"><canvas id="c"></canvas><script>
window.draw = async (spriteDataUrl, size, emblemScale, ringAlpha) => {
  const c = document.getElementById('c');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = '${BG}';
  g.fillRect(0, 0, size, size);
  // Accent ring, inset from the tile edge.
  const inset = size * ${RING} * 0.06;
  g.strokeStyle = '${ACCENT}';
  g.globalAlpha = ringAlpha;
  g.lineWidth = Math.max(4, size * 0.035);
  g.beginPath();
  g.arc(size / 2, size / 2, size / 2 - inset, 0, Math.PI * 2);
  g.stroke();
  g.globalAlpha = 1;
  // Emblem sprite, upscaled with crisp pixels, centered.
  const img = new Image();
  await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = spriteDataUrl; });
  const side = size * emblemScale;
  g.imageSmoothingEnabled = false;
  g.drawImage(img, (size - side) / 2, (size - side) / 2, side, side);
  return c.toDataURL('image/png');
};
</script></body>`;

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html);

const spriteData = `data:image/png;base64,${fs.readFileSync(SPRITE).toString('base64')}`;

/** Renders one icon and writes it. `emblemScale` keeps the maskable art inside the
 *  80% safe zone (sprite fully visible even when Android masks it into a circle). */
async function render(name: string, size: number, emblemScale: number, ringAlpha = 1) {
  const dataUrl = await page.evaluate(
    (args: [string, number, number, number]) => window.draw(...args),
    [spriteData, size, emblemScale, ringAlpha],
  );
  const png = Buffer.from(String(dataUrl).split(',')[1]!, 'base64');
  fs.writeFileSync(path.join(OUT, name), png);
  console.log(`pwa-icons: wrote ${path.relative(ROOT, path.join(OUT, name))} (${png.length} bytes)`);
}

// Regular icons ("any"): emblem fills most of the tile.
await render('icon-192.png', 192, 0.78);
await render('icon-512.png', 512, 0.78);
// Maskable: full-bleed background, emblem inside the safe zone (<= ~66% of the side).
await render('icon-maskable-192.png', 192, 0.5);
await render('icon-maskable-512.png', 512, 0.5);

await browser.close();
