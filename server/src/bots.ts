import { boundPosition, center, foods, isEaten, makePellet, pelletGeneration, pickupRadiusFor, radiusFor, speedFor, startMass } from '../../src/rules.js';
import { safePosition, shieldMs } from './combat';
import { santa } from '../../src/santa.js';
import { claimGifts, type Gift } from './santa';
import { hearth, hearthsFor } from '../../src/hearth.js';
import { claimScraps, type Scrap } from './hearth';

export type Cell = { x: number; y: number; mass: number; heading: number; shieldUntil?: number; meltUntil?: number };
type Pellet = { x: number; y: number; kind: number };
const targetCells = 20;
const refillInterval = 4000;

export type Bot = Cell & {
  id: number;
  nextDecision: number;
  goal: { x: number; y: number } | null;
  respawnAt?: number;
};

export function fillBots(bots: Bot[], humans: (Cell & { death?: unknown })[], nextId: number, elapsed: number, seed?: number) {
  const count = humans.length ? Math.max(0, targetCells - humans.length) : 0;
  bots.length = Math.min(bots.length, count);
  if (bots.length === count) return nextId;
  const active = [...humans.filter((human) => !human.death), ...bots.filter((bot) => !bot.respawnAt)];
  while (bots.length < count) {
    const bot = {
      id: nextId++,
      ...safePosition(active, seed),
      mass: startMass,
      heading: Math.random() * Math.PI * 2,
      nextDecision: 0,
      goal: null,
      shieldUntil: elapsed + shieldMs,
    };
    bots.push(bot);
    active.push(bot);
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
    > pickupRadiusFor(to.mass, food.size)) return;
  bits[id >>> 5] |= 1 << (id & 31);
  to.mass += food.mass;
}

// Bots that could melt (mass >= hearth.minMass) keep clear of hearth rims. Returns an
// override goal when the bot is too close, or when its route would cut through one.
function avoidHearth(bot: Bot, goal: { x: number; y: number } | null, seed: number) {
  if (bot.mass < hearth.minMass) return goal;
  const danger = hearth.radius + radiusFor(bot.mass) + hearth.botMargin;
  for (const h of hearthsFor(seed)) {
    const distance = Math.hypot(bot.x - h.x, bot.y - h.y);
    if (distance < danger) {
      const angle = distance > .1 ? Math.atan2(bot.y - h.y, bot.x - h.x) : bot.heading;
      return boundPosition(h.x + Math.cos(angle) * (danger + 50), h.y + Math.sin(angle) * (danger + 50), bot.mass);
    }
    if (!goal) continue;
    const dx = goal.x - bot.x;
    const dy = goal.y - bot.y;
    const lengthSquared = dx * dx + dy * dy;
    if (!lengthSquared) continue;
    const t = Math.max(0, Math.min(1, ((h.x - bot.x) * dx + (h.y - bot.y) * dy) / lengthSquared));
    const px = bot.x + dx * t;
    const py = bot.y + dy * t;
    if (Math.hypot(px - h.x, py - h.y) >= danger) continue;
    // Sidestep: aim at the point beside the hearth on the side the route already leans toward.
    const side = (h.x - bot.x) * dy - (h.y - bot.y) * dx > 0 ? -1 : 1;
    const heading = Math.atan2(dy, dx) + side * Math.PI / 2;
    return boundPosition(h.x + Math.cos(heading) * (danger + 40), h.y + Math.sin(heading) * (danger + 40), bot.mass);
  }
  return goal;
}

function chooseGoal(bot: Bot, rivals: Cell[], pellets: Pellet[], bits: number[], elapsed: number, gifts: Gift[], scraps: Scrap[] = []) {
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

  // Santa gifts are worth far more than any pellet, so contest them from afar.
  let gift: Gift | undefined;
  let giftRange = santa.giftChaseRange;
  for (const candidate of gifts) {
    const distance = Math.hypot(candidate.x - bot.x, candidate.y - bot.y);
    if (distance < giftRange) {
      gift = candidate;
      giftRange = distance;
    }
  }
  if (gift) return { x: gift.x, y: gift.y };

  // Melted-off scraps are a free meal for whoever is nearby.
  let scrap: Scrap | undefined;
  let scrapRange = hearth.scrapChaseRange;
  for (const candidate of scraps) {
    if (elapsed - candidate.at < hearth.scrapDelayMs) continue;
    const distance = Math.hypot(candidate.x - bot.x, candidate.y - bot.y);
    if (distance < scrapRange) {
      scrap = candidate;
      scrapRange = distance;
    }
  }
  if (scrap) return { x: scrap.x, y: scrap.y };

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

export function advanceBots(bots: Bot[], humans: Cell[], pellets: Pellet[], bits: number[],
  elapsed: number, dt: number, seed: number, generations: number[], gifts: Gift[] = [], scraps: Scrap[] = []) {
  const activeBots = bots.filter((bot) => !bot.respawnAt);
  const rivals = [...humans, ...activeBots];
  for (const bot of activeBots) {
    if (elapsed >= bot.nextDecision) {
      bot.goal = chooseGoal(bot, rivals, pellets, bits, elapsed, gifts, scraps);
      // Stagger each bot's reactions across 400–800 ms of room time.
      bot.nextDecision = elapsed + 400 + (bot.id * 173 % 401);
    }
    // Re-checked every tick (cheap): a fleeing or chasing bot must not drift into a hearth between decisions.
    bot.goal = avoidHearth(bot, bot.goal, seed);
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
    const reach = pickupRadiusFor(bot.mass, 8) + Math.min(distance, speedFor(bot.mass) * dt / 1000);
    for (let id = 0; id < pellets.length; id++) {
      if (isEaten(bits, id)) continue;
      const pellet = pellets[id];
      if (Math.abs(pellet.x - bot.x) <= reach && Math.abs(pellet.y - bot.y) <= reach) {
        claimPellet(bits, pellets, id, from, bot);
      }
    }
    claimGifts(gifts, from, bot);
    claimScraps(scraps, elapsed, from, bot);
    Object.assign(bot, boundPosition(bot.x, bot.y, bot.mass));
  }

  if (Math.floor((elapsed - dt) / refillInterval) === Math.floor(elapsed / refillInterval)) return;
  let restored = 0;
  // Rotate the scan start and keep respawns clear of all snowballs.
  const offset = (Math.floor(elapsed / refillInterval) * 37) % pellets.length;
  for (let i = 0; i < pellets.length && restored < 36; i++) {
    const id = (offset + i) % pellets.length;
    if (!isEaten(bits, id)) continue;
    const generation = (pelletGeneration(generations, id) + 1) & 255;
    const pellet = makePellet(seed, id, generation);
    if (rivals.some((cell) =>
      Math.hypot(cell.x - pellet.x, cell.y - pellet.y) < pickupRadiusFor(cell.mass, foods[pellet.kind].size) + 12)) continue;
    const shift = (id & 3) * 8;
    const word = id >>> 2;
    generations[word] = (generations[word] & ~(255 << shift)) | (generation << shift);
    bits[id >>> 5] &= ~(1 << (id & 31));
    restored++;
  }
}
