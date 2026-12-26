import { DEX, type TypeName } from '@arena/shared';
import { SPRITE_HASHES } from './sprite-hashes';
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
  const sp = DEX.species[species];
  return sp ? TYPE_COLORS[sp.types[0]] : '#888888';
}

/** <img> for a creature that degrades to a coloured circle if the file is missing. */
export function spriteImg(species: string, view: 'front' | 'back' = 'front', cls = 'sprite'): HTMLElement {
  const name = DEX.species[species]?.name ?? species;
  const img = h('img', { class: cls, src: spriteUrl(species, view), alt: name, draggable: false, loading: 'lazy' });
  img.addEventListener('error', () => {
    const fb = h('span', { class: `${cls} fallback`, style: `background:${speciesColor(species)}`, title: name }, name[0] ?? '?');
    img.replaceWith(fb);
  }, { once: true });
  return img;
}

export function typeBadge(t: TypeName) {
  return h('span', { class: 'badge', style: `background:${TYPE_COLORS[t]}` }, t);
}
