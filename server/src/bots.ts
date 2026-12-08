import { boundPosition, center, foods, isEaten, radiusFor, speedFor, startMass } from '../../src/rules.js';
import { shieldMs } from './combat';

export type Cell = { x: number; y: number; mass: number; heading: number; shieldUntil?: number };
type Pellet = { x: number; y: number; kind: number };
const targetCells = 20;
const refillInterval = 4000;

export type Bot = Cell & {
  id: number;
  nextDecision: number;
  goal: { x: number; y: number } | null;
  respawnAt?: number;
};

export function fillBots(bots: Bot[], humanCount: number, nextId: number, elapsed: number) {
  const count = humanCount ? Math.max(0, targetCells - humanCount) : 0;
  bots.length = Math.min(bots.length, count);
  while (bots.length < count) {
    const id = nextId++;
    const heading = id * 2.39996323;
    const distance = 125 + id % 6 * 28;
    bots.push({
      id,
      x: center + Math.cos(heading) * distance,
      y: center + Math.sin(heading) * distance,
      mass: startMass,
      heading,
      nextDecision: 0,
      goal: null,
      shieldUntil: elapsed + shieldMs,
    });
  }
  return nextId;
}

export function claimPellet(bits: number[], pellets: Pellet[], id: number, from: Cell, to: Cell) {
  if (!Number.isInteger(id) || id < 0 || id >= pellets.length || isEaten(bits, id)) return;
  const pellet = pellets[id];
  const food = foods[pellet.kind];
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const lengthSquared = dx * dx + dy * dy;
  const fraction = lengthSquared ? Math.max(0, Math.min(1,
    ((pellet.x - from.x) * dx + (pellet.y - from.y) * dy) / lengthSquared)) : 0;
  if (Math.hypot(pellet.x - from.x - dx * fraction, pellet.y - from.y - dy * fraction)
    > radiusFor(to.mass) + food.size / 2 + 2) return;
  bits[id >>> 5] |= 1 << (id & 31);
  to.mass += food.mass;
}

function chooseGoal(bot: Bot, rivals: Cell[], pellets: Pellet[], bits: number[], elapsed: number) {
  let threat: Cell | undefined;
  let prey: Cell | undefined;
  let threatRange = 150;
  let preyRange = 105;
  for (const rival of rivals) {
    if (rival === bot || (bot.shieldUntil ?? 0) > elapsed || (rival.shieldUntil ?? 0) > elapsed) continue;
    const distance = Math.hypot(rival.x - bot.x, rival.y - bot.y);
    if (rival.mass >= bot.mass * 1.25 && distance < threatRange) {
      threat = rival;
      threatRange = distance;
    } else if (bot.mass >= rival.mass * 1.25 && distance < preyRange) {
      prey = rival;
      preyRange = distance;
    }
  }
  if (threat) {
    const angle = Math.atan2(bot.y - threat.y, bot.x - threat.x);
    const goal = boundPosition(bot.x + Math.cos(angle) * 150, bot.y + Math.sin(angle) * 150, bot.mass);
    if (Math.hypot(goal.x - bot.x, goal.y - bot.y) > 25) return goal;
    return { x: center, y: center };
  }
  if (prey) return { x: prey.x, y: prey.y };

  let closest: Pellet | null = null;
  let best = Infinity;
  for (let id = 0; id < pellets.length; id++) {
    if (isEaten(bits, id)) continue;
    const pellet = pellets[id];
    const distance = (pellet.x - bot.x) ** 2 + (pellet.y - bot.y) ** 2;
    if (distance < best) {
      closest = pellet;
      best = distance;
    }
  }
  return closest ? { x: closest.x, y: closest.y } : null;
}

export function advanceBots(bots: Bot[], humans: Cell[], pellets: Pellet[], bits: number[], elapsed: number, dt: number) {
  const activeBots = bots.filter((bot) => !bot.respawnAt);
  const rivals = [...humans, ...activeBots];
  for (const bot of activeBots) {
    if (elapsed >= bot.nextDecision) {
      bot.goal = chooseGoal(bot, rivals, pellets, bits, elapsed);
      // Stagger each bot's reactions across 400–800 ms of room time.
      bot.nextDecision = elapsed + 400 + (bot.id * 173 % 401);
    }
    if (!bot.goal) continue;
    const dx = bot.goal.x - bot.x;
    const dy = bot.goal.y - bot.y;
    const distance = Math.hypot(dx, dy);
    const from = { ...bot };
    if (distance > .1) {
      const step = Math.min(distance, speedFor(bot.mass) * dt / 1000);
      bot.heading = Math.atan2(dy, dx);
      Object.assign(bot, boundPosition(bot.x + dx * step / distance, bot.y + dy * step / distance, bot.mass));
    }
    const reach = radiusFor(bot.mass) + Math.min(distance, speedFor(bot.mass) * dt / 1000) + 6;
    for (let id = 0; id < pellets.length; id++) {
      if (isEaten(bits, id)) continue;
      const pellet = pellets[id];
      if (Math.abs(pellet.x - bot.x) <= reach && Math.abs(pellet.y - bot.y) <= reach) {
        claimPellet(bits, pellets, id, from, bot);
      }
    }
    Object.assign(bot, boundPosition(bot.x, bot.y, bot.mass));
  }

  if (Math.floor((elapsed - dt) / refillInterval) === Math.floor(elapsed / refillInterval)) return;
  let restored = 0;
  // Rotate the scan start and keep respawns clear of all snowballs.
  const offset = (Math.floor(elapsed / refillInterval) * 37) % pellets.length;
  for (let i = 0; i < pellets.length && restored < 36; i++) {
    const id = (offset + i) % pellets.length;
    if (!isEaten(bits, id)) continue;
    const pellet = pellets[id];
    if (rivals.some((cell) => Math.hypot(cell.x - pellet.x, cell.y - pellet.y) < radiusFor(cell.mass) + 22)) continue;
    bits[id >>> 5] &= ~(1 << (id & 31));
    restored++;
  }
}
