import { boundPosition, center, fieldRadius, radiusFor, startMass } from '../../src/rules.js';
import { hearth, hearthsFor } from '../../src/hearth.js';

export type CombatCell = {
  x: number;
  y: number;
  mass: number;
  heading: number;
  shieldUntil?: number;
  meltUntil?: number;
};

export type Death = {
  killer: string;
  peak: number;
  rank: number;
  survivedMs: number;
};

type Combatant = {
  key: string;
  name: string;
  cell: CombatCell;
  die: (killer: string, rank: number) => void;
};

export const shieldMs = 2000;
export const botRespawnMs = 1200;

export function compareMass(a: { key: string; mass: number }, b: { key: string; mass: number }) {
  return b.mass - a.mass || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

export function safePosition(cells: CombatCell[], seed?: number) {
  const hearths = seed === undefined ? [] : hearthsFor(seed);
  let best = { x: center, y: center };
  let bestClearance = -Infinity;
  for (let i = 0; i < 32; i++) {
    const angle = Math.random() * Math.PI * 2;
    const distance = Math.sqrt(Math.random()) * (fieldRadius - 90);
    const point = { x: center + Math.cos(angle) * distance, y: center + Math.sin(angle) * distance };
    // Never spawn on or next to a hearth, even when the field is crowded.
    if (hearths.some((h) => Math.hypot(h.x - point.x, h.y - point.y) < hearth.radius + radiusFor(startMass) + hearth.spawnClearance)) continue;
    let clearance = Infinity;
    for (const cell of cells) {
      clearance = Math.min(clearance, Math.hypot(cell.x - point.x, cell.y - point.y) - radiusFor(cell.mass));
    }
    if (clearance >= radiusFor(startMass) + 75) return point;
    if (clearance > bestClearance) {
      best = point;
      bestClearance = clearance;
    }
  }
  if (bestClearance === -Infinity) {
    // Every sample landed near a hearth: step outward from the middle until clear.
    for (let d = 0; d < fieldRadius - 90; d += 40) {
      const point = { x: center + d, y: center };
      if (!hearths.some((h) => Math.hypot(h.x - point.x, h.y - point.y) < hearth.radius + hearth.spawnClearance + 20)) return point;
    }
  }
  return best;
}

export function resolvePredation(cells: Combatant[], elapsed: number) {
  // Freeze eligibility at the start of the tick. Resolve larger attackers first
  // so an already swallowed cell can neither attack nor be awarded twice.
  const ordered = cells.map((actor) => ({ ...actor, mass: actor.cell.mass }))
    .sort(compareMass);
  const dead = new Set<string>();
  const events: { eater: string; victim: string; name: string; mass: number }[] = [];
  for (const eater of ordered) {
    if (dead.has(eater.key) || (eater.cell.shieldUntil ?? 0) > elapsed) continue;
    for (const victim of ordered) {
      if (eater.mass < victim.mass * 1.25 || dead.has(victim.key)
        || (victim.cell.shieldUntil ?? 0) > elapsed) continue;
      const dx = eater.cell.x - victim.cell.x;
      const dy = eater.cell.y - victim.cell.y;
      if (dx * dx + dy * dy > radiusFor(eater.mass) ** 2) continue;
      dead.add(victim.key);
      victim.die(eater.name, ordered.indexOf(victim) + 1);
      eater.cell.mass += victim.mass;
      events.push({ eater: eater.key, victim: victim.key, name: victim.name, mass: victim.mass });
    }
    Object.assign(eater.cell, boundPosition(eater.cell.x, eater.cell.y, eater.cell.mass));
  }
  return events;
}
