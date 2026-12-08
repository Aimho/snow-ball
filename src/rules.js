import { hearth, hearthsFor } from './hearth.js';

export const center = 2200;
export const fieldRadius = 2000;
export const startMass = 10;
export const pelletCount = 600;
export const dashDuration = 600;
export const dashCooldown = 2000;
export const dashMinMass = 20;
export const dashCost = .95;
export const dashMultiplier = 2.5;
export const foods = [
  { mass: 1, color: 0x83b8dd, size: 4 },
  { mass: 3, color: 0xe63946, size: 7 },
  { mass: 8, color: 0xbf742d, size: 8 },
];

export const radiusFor = (mass) => 4 * Math.sqrt(mass);
export const speedFor = (mass) => Math.max(40, 220 * mass ** -.35);
// Magnet range for pellets: a flat base plus a share that grows with the snowball's size.
export const pickupBaseRange = 28;
export const pickupSizeRatio = .35;
export const pickupRadiusFor = (mass, foodSize) =>
  radiusFor(mass) * (1 + pickupSizeRatio) + pickupBaseRange + foodSize / 2;

export function boundPosition(x, y, mass) {
  const distance = Math.hypot(x - center, y - center);
  const limit = fieldRadius - radiusFor(mass);
  if (distance <= limit) return { x, y };
  return {
    x: center + (x - center) * limit / distance,
    y: center + (y - center) * limit / distance,
  };
}

export function pelletGeneration(generations, id) {
  return (generations[id >>> 2] >>> ((id & 3) * 8)) & 255;
}

export function makePellet(seed, id, generation) {
  // Each slot is its own deterministic stream, so a refill never moves the other slots.
  let value = (seed ^ Math.imul(id + 1, 0x9e3779b9) ^ Math.imul(generation + 1, 0x85ebca6b)) >>> 0;
  const random = () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
  const hearths = hearthsFor(seed);
  const keepOut = hearth.radius + hearth.spawnClearance / 4;
  let x = center;
  let y = center;
  // Redraw (same stream, so still deterministic) until the slot is clear of every hearth.
  for (let tries = 0; tries < 12; tries++) {
    const angle = random() * Math.PI * 2;
    const distance = Math.sqrt(random()) * (fieldRadius - 24);
    x = center + Math.cos(angle) * distance;
    y = center + Math.sin(angle) * distance;
    if (hearths.every((h) => Math.hypot(h.x - x, h.y - y) >= keepOut)) break;
  }
  for (const h of hearths) {
    const gap = Math.hypot(h.x - x, h.y - y);
    if (gap < keepOut) {
      const push = gap || 1;
      x = h.x + (gap ? (x - h.x) / push : 1) * keepOut;
      y = h.y + (gap ? (y - h.y) / push : 0) * keepOut;
    }
  }
  const roll = random();
  return {
    x, y,
    kind: roll < .8 ? 0 : roll < .95 ? 1 : 2,
    token: id + generation * pelletCount,
  };
}

export function makePellets(seed, generations = []) {
  return Array.from({ length: pelletCount }, (_, id) => makePellet(seed, id, pelletGeneration(generations, id)));
}

export function isEaten(bits, id) {
  return Boolean(bits[id >>> 5] & (1 << (id & 31)));
}
