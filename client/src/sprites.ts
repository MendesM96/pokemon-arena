import { ALL_CONTENT_DEX, DEX, ABILITIES, NATURES, SHOP_CATALOG, genderSpriteOf, ARCANA_ABILITIES, isShopItemId, natureShort, natureLabel, type Gender, type TypeName } from '@arena/shared';
import { SPRITE_HASHES } from './sprite-hashes';
import { TRAINER_HASHES } from './trainer-hashes';
import { ITEM_ICON_HASHES } from './item-icon-hashes';
import { SHOP_ICON_HASHES } from './shop-icon-hashes';
import { h } from './ui/h';

export const TYPE_COLORS: Record<TypeName, string> = {
  Normal: '#a8a77a', Fire: '#ee8130', Water: '#6390f0', Electric: '#f7d02c', Grass: '#7ac74c', Ice: '#96d9d6',
  Fighting: '#c22e28', Poison: '#a33ea1', Ground: '#e2bf65', Flying: '#a98ff3', Psychic: '#f95587', Bug: '#a6b91a',
  Rock: '#b6a136', Ghost: '#735797', Dragon: '#6f35fc', Dark: '#705746', Steel: '#b7b7ce', Fairy: '#d685ad',
};

export function spriteUrl(species: string, view: 'front' | 'back') {
  // Cache-busting: the hash is regenerated together with the sprites (tools/write-sprite-hashes.ts),
  // so a sprite change gets a fresh URL even though the file name stays the same.
  return `/assets/creatures/${species}-${view}.png?v=${SPRITE_HASHES[species] ?? '0'}`;
}

export function speciesColor(species: string): string {
  const sp = ALL_CONTENT_DEX.species[species];
  return sp ? TYPE_COLORS[sp.types[0]] : '#888888';
}

/** <img> for a creature that degrades to a coloured circle if the file is missing. `gender`
 *  switches to the gender's sprite: the forme sprite for stat-split species (Basculegion & co),
 *  the female variant asset for cosmetic-gender species (Frillish, Unfezant, ...). */
export function spriteImg(species: string, view: 'front' | 'back' = 'front', cls = 'sprite', gender?: Gender): HTMLElement {
  const art = genderSpriteOf(species, gender);
  const name = ALL_CONTENT_DEX.species[species]?.name ?? species;
  const img = h('img', { class: cls, src: spriteUrl(art, view), alt: name, draggable: false, loading: 'lazy' });
  img.addEventListener('error', () => {
    const fb = h('span', { class: `${cls} fallback`, style: `background:${speciesColor(species)}`, title: name }, name[0] ?? '?');
    img.replaceWith(fb);
  }, { once: true });
  return img;
}

export function typeBadge(t: TypeName) {
  return h('span', { class: 'badge', style: `background:${TYPE_COLORS[t]}` }, t);
}

/** Round trainer portrait for a challenge opponent (see /assets/trainers); degrades to a coloured initial disc if the file is missing. */
export function trainerImg(image: string | undefined, name: string, cls = 'tface'): HTMLElement {
  const fallback = () => h('span', { class: `${cls} fallback`, title: name, 'aria-hidden': 'true' }, name[0] ?? '?');
  if (!image) return fallback();
  const file = image.split('/').pop()?.replace(/\.png$/, '') ?? '';
  const img = h('img', { class: cls, src: `${image}?v=${TRAINER_HASHES[file] ?? '0'}`, alt: name, draggable: false, loading: 'lazy' });
  img.addEventListener('error', () => img.replaceWith(fallback()), { once: true });
  return img;
}

/** <img> for a held item's icon; degrades to nothing if missing. */
export function itemIcon(id: string, cls = 'itemicon'): HTMLElement {
  // Cache-busting: the hash is regenerated together with the icons (tools/write-sprite-hashes.ts).
  const img = h('img', { class: cls, src: `/assets/items/${id}.png?v=${ITEM_ICON_HASHES[id] ?? '0'}`, alt: DEX.items[id]?.name ?? id, draggable: false });
  img.addEventListener('error', () => img.remove(), { once: true });
  return img;
}

/** <img> for a Field Mart item (see /assets/shop, fetched by tools/fetch-shop-icons.ts);
 *  the id matches the shared shop catalog. Degrades to nothing if missing. */
export function shopIcon(id: string, cls = 'micon'): HTMLElement {
  const name = isShopItemId(id) ? SHOP_CATALOG[id].name : id;
  const img = h('img', { class: cls, src: `/assets/shop/${id}.png?v=${SHOP_ICON_HASHES[id] ?? '0'}`, alt: name, draggable: false, loading: 'lazy' });
  img.addEventListener('error', () => img.remove(), { once: true });
  return img;
}

/** Member tile for the expanded team grid and the lobby preview: sprite in a tile with
 *  the held item as a corner badge (tooltip = item name), the species name, and a nature
 *  pill whose dot is colored by the nature's raised stat, plus item/ability text rows.
 *  The item's icon appears only in the badge; its text row is the name alone. The lobby
 *  preview hides that row too whenever the badge is there (CSS, .members.preview). */
export function memberChip(m: { species: string; item: string; ability?: string; nature?: string; gender?: Gender }) {
  // Custom-mechanics items stay hidden while the client's settings switch is off
  // (content visibility only; battles are never affected) — the slot shows a neutral label.
  const raw = m.item ? DEX.items[m.item] : undefined;
  const hideCustom = !!raw?.custom && localStorage.getItem('arena.custom') === '0';
  const item = hideCustom ? undefined : raw;
  const itemText = hideCustom ? 'custom item' : item?.name ?? 'no item';
  const ability = m.ability ? ABILITIES[m.ability] ?? ARCANA_ABILITIES[m.ability] : undefined;
  const nature = m.nature && NATURES[m.nature] ? NATURES[m.nature] : undefined;
  const name = ALL_CONTENT_DEX.species[m.species]?.name ?? m.species;
  const statColor = nature?.up ? (STAT_DOT[nature.up] ?? '#8fd0ff') : '#5a5f85';
  const held = item ? h('i', { class: 'mheld', title: item.name }, itemIcon(m.item, 'itemicon')) : null;
  // a few species stones have no icon asset — drop the empty badge instead of showing a circle
  held?.querySelector('img')?.addEventListener('error', () => held.remove(), { once: true });
  return h('div', {
    class: 'member',
    title: `${name}${m.gender ? ` ${m.gender === 'F' ? '♀' : '♂'}` : ''} · ${itemText} · ${ability?.name ?? 'no ability'} · ${natureLabel(nature?.id)}`,
  },
    h('span', { class: 'msprite' },
      spriteImg(m.species, 'front', 'sprite', m.gender),
      held),
    h('span', { class: 'mname' }, name),
    m.gender ? h('span', { class: `npill gender ${m.gender === 'F' ? 'f' : 'm'}`, title: m.gender === 'F' ? 'Female' : 'Male' }, m.gender === 'F' ? '♀' : '♂') : null,
    h('span', { class: 'npill', title: nature ? natureLabel(nature.id) : 'No nature: neutral stats' },
      h('i', { class: 'npdot', style: `background:${statColor}` }),
      h('span', null, natureShort(nature?.id))),
    h('span', { class: item ? 'mline mitem' : 'mline mitem muted' }, h('span', null, itemText)),
    h('span', { class: 'mline mability muted', title: ability ? ability.name : 'No ability' },
      h('span', null, ability?.name ?? 'no ability')));
}

/** Dot color for a compact nature dot: the nature's raised stat (neutral natures get gray). */
const STAT_DOT: Record<string, string> = {
  atk: '#ff6b6b', def: '#ffb347', spa: '#6390f0', spd: '#ff7ad9', spe: '#5fd68a',
};

/** Tiny one-glance member summary for compact team cards: a sprite tile in the editor
 *  slot-strip language (panel2 tile, 2px border, 10px radius). The tile's border is
 *  colored by the nature's raised stat (the ring), with a matching dot on the bottom
 *  edge — no floating dot, no text rows. Tooltip carries the nature name. */
export function memberMini(m: { species: string; nature?: string }) {
  const nature = m.nature && NATURES[m.nature] ? NATURES[m.nature] : undefined;
  const name = ALL_CONTENT_DEX.species[m.species]?.name ?? m.species;
  const color = nature?.up ? (STAT_DOT[nature.up] ?? '#8fd0ff') : '#5a5f85';
  return h('span', {
    class: 'mmini',
    title: nature ? `${name} · ${nature.name}` : name,
    style: nature?.up ? `border-color:${color}` : undefined,
  },
    spriteImg(m.species, 'front', 'sprite mini'),
    h('i', { class: 'natdot', style: `background:${color}` }));
}
