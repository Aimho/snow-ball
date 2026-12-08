import { center, fieldRadius, radiusFor } from './rules.js';

// 🔥 Hearth (Agar.io virus) tuning. Every hearth number lives here.
export const hearth = {
  count: 8,             // hearths on the map (design doc: 8)
  radius: 60,           // diameter 120px (design doc)
  minMass: 150,         // snowballs below this are never melted
  safeMass: 50,         // at or below this a snowball may shelter next to a hearth (no effect, documentation)
  lossRatio: .5,        // share of body mass lost on contact
  scrapMin: 4,          // lost mass scatters into 4-6 food scraps
  scrapMax: 6,
  scrapSize: 6,         // draw radius and pickup size of a scrap
  scrapLifeMs: 30000,
  scrapDelayMs: 900,    // scraps cannot be eaten right away, so the melted ball cannot just re-absorb them
  scrapChaseRange: 420, // bots notice scraps within this distance
  meltCooldownMs: 1500, // one melt per cell per this window, even while still touching
  edgeMargin: 190,      // keep hearth centers this far inside the ice cliff
  centerMargin: 260,    // keep the middle of the map clear
  spacing: 480,         // minimum distance between hearth centers
  spawnClearance: 90,   // spawns (players, bots, pellets, gifts) stay this far from a hearth's rim
  botMargin: 70,        // bots (mass >= minMass) steer away this far from the rim
};

// Event name doubles as the sound hook; listen to the 'snowball:sound' window event.
export const hearthSounds = { melt: 'sfx_melt' };

const cache = new Map();

// Deterministic from the room seed: server and clients derive the same layout,
// so the layout is synced simply by sharing field.seed.
export function hearthsFor(seed) {
  let layout = cache.get(seed);
  if (layout) return layout;
  let value = (seed ^ 0x6d2b79f5) >>> 0;
  const random = () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
  layout = [];
  const outer = fieldRadius - hearth.edgeMargin;
  for (let attempt = 0; layout.length < hearth.count && attempt < 600; attempt++) {
    const angle = random() * Math.PI * 2;
    const distance = hearth.centerMargin + Math.sqrt(random()) * (outer - hearth.centerMargin);
    const x = center + Math.cos(angle) * distance;
    const y = center + Math.sin(angle) * distance;
    const spacing = attempt < 400 ? hearth.spacing : hearth.spacing / 2;
    if (layout.every((other) => Math.hypot(other.x - x, other.y - y) >= spacing)) {
      layout.push({ id: layout.length, x, y });
    }
  }
  // Guaranteed fallback: fill any missing slots evenly on a ring.
  while (layout.length < hearth.count) {
    const angle = (layout.length / hearth.count) * Math.PI * 2 + .3;
    layout.push({ id: layout.length, x: center + Math.cos(angle) * outer * .6, y: center + Math.sin(angle) * outer * .6 });
  }
  if (cache.size > 16) cache.clear();
  cache.set(seed, layout);
  return layout;
}

// True when a point (with its own radius) is within `clearance` of any hearth rim.
export function nearHearth(seed, x, y, radius = 0, clearance = hearth.spawnClearance) {
  return hearthsFor(seed).some((h) => Math.hypot(h.x - x, h.y - y) < hearth.radius + radius + clearance);
}

// Hearths touched by a snowball of this mass at this position.
export function touchedHearths(seed, x, y, mass) {
  const reach = hearth.radius + radiusFor(mass);
  return hearthsFor(seed).filter((h) => Math.hypot(h.x - x, h.y - y) <= reach);
}
