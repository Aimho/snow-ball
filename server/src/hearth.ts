import { boundPosition, center, fieldRadius, pickupRadiusFor, radiusFor } from '../../src/rules.js';
import { hearth, hearthsFor, touchedHearths } from '../../src/hearth.js';

export type Scrap = { id: number; x: number; y: number; mass: number; at: number };
export type MeltEvent = { type: 'melt'; hearth: number; x: number; y: number; who: string; lost: number; scraps: number };
type MeltCell = { x: number; y: number; mass: number; meltUntil?: number };
type Meltable = { key: string; cell: MeltCell };
export type HearthField = { seed: number; elapsed: number; scraps?: Scrap[]; nextScrap?: number };

// Server-authoritative melt check, run once per room tick for every living cell.
// Only snowballs of mass >= hearth.minMass melt; smaller ones pass through freely.
export function advanceHearths(field: HearthField, cells: Meltable[], random = Math.random): MeltEvent[] {
  const events: MeltEvent[] = [];
  const scraps = field.scraps ??= [];
  field.nextScrap ??= 1;
  const now = field.elapsed;
  const live = scraps.filter((scrap) => now - scrap.at < hearth.scrapLifeMs);
  if (live.length !== scraps.length) {
    scraps.length = 0;
    scraps.push(...live);
  }
  for (const { key, cell } of cells) {
    if (cell.mass < hearth.minMass || (cell.meltUntil ?? 0) > now) continue;
    const touched = touchedHearths(field.seed, cell.x, cell.y, cell.mass)[0];
    if (!touched) continue;
    const lost = cell.mass * hearth.lossRatio;
    cell.mass -= lost;
    cell.meltUntil = now + hearth.meltCooldownMs;
    const pieces = hearth.scrapMin + Math.floor(random() * (hearth.scrapMax - hearth.scrapMin + 1));
    const start = random() * Math.PI * 2;
    const reach = hearth.radius + radiusFor(cell.mass) + 60;
    for (let i = 0; i < pieces; i++) {
      // Fan the pieces around the hearth, outside its rim, inside the ice cliff.
      const angle = start + (i / pieces) * Math.PI * 2 + (random() - .5) * .4;
      const distance = reach + random() * 60;
      const spot = boundPosition(touched.x + Math.cos(angle) * distance, touched.y + Math.sin(angle) * distance, 0);
      const edge = Math.hypot(spot.x - center, spot.y - center);
      const k = edge > fieldRadius - 24 ? (fieldRadius - 24) / edge : 1;
      scraps.push({
        id: field.nextScrap++, x: center + (spot.x - center) * k, y: center + (spot.y - center) * k,
        mass: lost / pieces, at: now,
      });
    }
    events.push({ type: 'melt', hearth: touched.id, x: touched.x, y: touched.y, who: key, lost, scraps: pieces });
  }
  return events;
}

// Claim every scrap along the segment from -> to; returns the total mass gained.
export function claimScraps(scraps: Scrap[] | undefined, elapsed: number, from: MeltCell, to: MeltCell): number {
  if (!scraps?.length) return 0;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const lengthSquared = dx * dx + dy * dy;
  let gained = 0;
  for (let i = scraps.length - 1; i >= 0; i--) {
    const scrap = scraps[i];
    if (elapsed - scrap.at < hearth.scrapDelayMs) continue;
    const fraction = lengthSquared ? Math.max(0, Math.min(1,
      ((scrap.x - from.x) * dx + (scrap.y - from.y) * dy) / lengthSquared)) : 0;
    if (Math.hypot(scrap.x - from.x - dx * fraction, scrap.y - from.y - dy * fraction)
      > pickupRadiusFor(to.mass, hearth.scrapSize)) continue;
    scraps.splice(i, 1);
    to.mass += scrap.mass;
    gained += scrap.mass;
  }
  return gained;
}

export { hearthsFor };
