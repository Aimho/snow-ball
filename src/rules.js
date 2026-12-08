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

export function boundPosition(x, y, mass) {
  const distance = Math.hypot(x - center, y - center);
  const limit = fieldRadius - radiusFor(mass);
  if (distance <= limit) return { x, y };
  return {
    x: center + (x - center) * limit / distance,
    y: center + (y - center) * limit / distance,
  };
}

export function makePellets(seed) {
  let value = seed >>> 0;
  const random = () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
  const pellets = [[44, 0, 0], [69, -5, 0], [95, 0, 1], [123, 6, 2], [152, 9, 0]]
    .map(([x, y, kind]) => ({ x: center + x, y: center + y, kind }));
  while (pellets.length < pelletCount) {
    const angle = random() * Math.PI * 2;
    const distance = Math.sqrt(random()) * (fieldRadius - 200) + 170;
    const roll = random();
    pellets.push({
      x: center + Math.cos(angle) * distance,
      y: center + Math.sin(angle) * distance,
      kind: roll < .8 ? 0 : roll < .95 ? 1 : 2,
    });
  }
  return pellets;
}

export function isEaten(bits, id) {
  return Boolean(bits[id >>> 5] & (1 << (id & 31)));
}
