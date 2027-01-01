import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Unit-level checks on the PWA build artifacts: run `npm run build` first, then this suite
// verifies the shipped output (dist) has everything Chrome needs to offer the install prompt.
// Without a build (fresh checkout) the dist checks skip instead of failing.

const CLIENT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(CLIENT, 'dist');
const distBuilt = fs.existsSync(path.join(DIST, 'index.html'));

describe('PWA source (always)', () => {
  it('registers the service worker in the client entry', () => {
    const main = fs.readFileSync(path.join(CLIENT, 'src/main.ts'), 'utf8');
    expect(main).toContain("from './pwa'");
    expect(main).toContain('registerServiceWorker');
  });

  it('registers it behind the feature check', () => {
    const pwa = fs.readFileSync(path.join(CLIENT, 'src/pwa.ts'), 'utf8');
    expect(pwa).toContain("if (!('serviceWorker' in navigator)) return;");
  });

  it('captures beforeinstallprompt with preventDefault', () => {
    const pwa = fs.readFileSync(path.join(CLIENT, 'src/pwa.ts'), 'utf8');
    expect(pwa).toContain("addEventListener('beforeinstallprompt'");
    expect(pwa).toContain('e.preventDefault()');
  });

  it('the manifest declares standalone display and required fields', () => {
    const m = JSON.parse(fs.readFileSync(path.join(CLIENT, 'public/manifest.webmanifest'), 'utf8'));
    expect(m.name).toBe('Creature Arena');
    expect(m.short_name).toBe('Creature Arena');
    expect(m.display).toBe('standalone');
    expect(m.start_url).toBe('/');
    expect(m.theme_color).toBe('#1d2033');
    expect(m.background_color).toBe('#1d2033');
    expect(m.orientation).toBe('portrait');
  });

  it('the service worker never caches the API and never touches the WS path', () => {
    const sw = fs.readFileSync(path.join(CLIENT, 'public/sw.js'), 'utf8');
    expect(sw).toContain("pathname.startsWith('/api/')"); // network-only API
    expect(sw).not.toMatch(/\/ws/); // WS handshakes are not even routed through fetch
    expect(sw).toContain("addEventListener('push'");
    expect(sw).toContain('showNotification');
  });

  it('the service worker REVALIDATES unhashed mutable files (style.css/manifest/icons)', () => {
    // Cache-first on a file with no hash in its name pins installed PWAs to stale bytes
    // forever — this is the "the deployed fix never shows up" bug class.
    const sw = fs.readFileSync(path.join(CLIENT, 'public/sw.js'), 'utf8');
    expect(sw).toContain('UNHASHED.has(url.pathname)');
    expect(sw).toContain("'/style.css'");
    expect(sw).toContain("'/manifest.webmanifest'");
  });
});

describe.skipIf(!distBuilt)('PWA build output (needs npm run build)', () => {
  it('ships the manifest and links it from index.html', () => {
    expect(fs.existsSync(path.join(DIST, 'manifest.webmanifest'))).toBe(true);
    const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
    expect(html).toContain('rel="manifest"');
    expect(html).toContain('/manifest.webmanifest');
    expect(html).toContain('theme-color');
  });

  it('ships the icons at the right sizes (192/512, any + maskable)', () => {
    for (const name of ['icon-192.png', 'icon-512.png', 'icon-maskable-192.png', 'icon-maskable-512.png']) {
      const file = path.join(DIST, 'icons', name);
      expect(fs.existsSync(file)).toBe(true);
      const png = fs.readFileSync(file);
      // PNG IHDR: width at offset 16, height at 20.
      expect(png.readUInt32BE(16)).toBe(Number(name.match(/\d+/)![0]));
      expect(png.readUInt32BE(20)).toBe(Number(name.match(/\d+/)![0]));
    }
    const m = JSON.parse(fs.readFileSync(path.join(DIST, 'manifest.webmanifest'), 'utf8'));
    expect(m.icons.filter((i: { purpose?: string }) => i.purpose !== 'maskable').map((i: { sizes: string }) => i.sizes))
      .toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(m.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true);
  });

  it('ships the service worker at the root scope', () => {
    expect(fs.existsSync(path.join(DIST, 'sw.js'))).toBe(true);
  });

  it('ships the connection-dot rules (topbar online/offline indicator)', () => {
    const css = fs.readFileSync(path.join(DIST, 'style.css'), 'utf8');
    expect(css).toMatch(/#conn\s*\{[^}]*flex:\s*none/); // the dot is never flex-shrunk away
    expect(css).toContain('#conn.on'); // green
    expect(css).toContain('#conn.off'); // red
  });

  it('ships the install chip and settings row hooks', () => {
    const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
    expect(html).toContain('id="install"');
  });
});
