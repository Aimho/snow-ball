import { boundPosition, center, fieldRadius, pickupRadiusFor } from '../../src/rules.js';
import { hearth, hearthsFor } from '../../src/hearth.js';
import { insideRange, planPath, santa, santaAt } from '../../src/santa.js';

export type Gift = { id: number; x: number; y: number; at: number };
export type SantaState = {
  phase: 'idle' | 'warn' | 'fly';
  nextAt: number;
  startAt: number;
  endAt: number;
  x0: number; y0: number; x1: number; y1: number;
  offset: number; reach: number;
  total: number;
  dropped: number;
  round: number;
};
export type SantaEvent = { type: 'warn' | 'start' | 'drop' | 'end' | 'expire' | 'pickup'; round: number; [key: string]: unknown };
type Cell = { x: number; y: number; mass: number };
export type SantaField = { seed?: number; elapsed: number; santa?: SantaState; gifts?: Gift[]; nextGift?: number };

export function newSanta(elapsed: number): SantaState {
  return {
    phase: 'idle', nextAt: elapsed + santa.firstMs, startAt: 0, endAt: 0,
    x0: center, y0: center, x1: center, y1: center, offset: 0, reach: 1,
    total: 0, dropped: 0, round: 0,
  };
}

// Server-authoritative schedule: idle -> warn -> fly (drops gifts) -> idle.
export function advanceSanta(field: SantaField, random = Math.random): SantaEvent[] {
  const events: SantaEvent[] = [];
  const state = field.santa ??= newSanta(field.elapsed);
  const gifts = field.gifts ??= [];
  field.nextGift ??= 1;
  const now = field.elapsed;

  const live = gifts.filter((gift) => now - gift.at < santa.giftLifeMs);
  if (live.length !== gifts.length) {
    gifts.length = 0;
    gifts.push(...live);
    events.push({ type: 'expire', round: state.round });
  }

  if (state.phase === 'idle' && now >= state.nextAt) {
    Object.assign(state, planPath(random), {
      phase: 'warn', startAt: state.nextAt + santa.warnMs,
      endAt: state.nextAt + santa.warnMs + santa.flightMs,
      total: santa.giftMin + Math.floor(random() * (santa.giftMax - santa.giftMin + 1)),
      dropped: 0, round: state.round + 1,
    });
    events.push({ type: 'warn', round: state.round, startAt: state.startAt });
  }
  if (state.phase === 'warn' && now >= state.startAt) {
    state.phase = 'fly';
    events.push({ type: 'start', round: state.round, endAt: state.endAt });
  }
  if (state.phase === 'fly') {
    const [from, to] = insideRange(state);
    while (state.dropped < state.total) {
      const fraction = from + (to - from) * (state.dropped + .5) / state.total;
      if (now < state.startAt + fraction * santa.flightMs) break;
      const at = santaAt(state, state.startAt + fraction * santa.flightMs)!;
      const spread = (random() * 2 - 1) * santa.scatter;
      const side = at.angle + Math.PI / 2;
      const limit = fieldRadius - 40;
      const pos = boundPosition(at.x + Math.cos(side) * spread, at.y + Math.sin(side) * spread, 0);
      const distance = Math.hypot(pos.x - center, pos.y - center);
      const k = distance > limit ? limit / distance : 1;
      const spot = { x: center + (pos.x - center) * k, y: center + (pos.y - center) * k };
      // Gifts never land on a hearth: slide them out to its rim plus a margin.
      for (const h of field.seed === undefined ? [] : hearthsFor(field.seed)) {
        const gap = Math.hypot(spot.x - h.x, spot.y - h.y);
        const keepOut = hearth.radius + santa.giftSize + hearth.spawnClearance / 3;
        if (gap >= keepOut) continue;
        const nx = gap ? (spot.x - h.x) / gap : 1;
        const ny = gap ? (spot.y - h.y) / gap : 0;
        spot.x = h.x + nx * keepOut;
        spot.y = h.y + ny * keepOut;
      }
      const gift = { id: field.nextGift++, x: spot.x, y: spot.y, at: now };
      gifts.push(gift);
      state.dropped += 1;
      events.push({ type: 'drop', round: state.round, id: gift.id, x: gift.x, y: gift.y });
    }
    if (now >= state.endAt) {
      state.phase = 'idle';
      state.nextAt = state.endAt - santa.flightMs - santa.warnMs + santa.intervalMs;
      if (state.nextAt <= now) state.nextAt = now + santa.intervalMs;
      events.push({ type: 'end', round: state.round });
    }
  }
  return events;
}

// Claim every gift along the segment from -> to; returns the claimed gifts.
export function claimGifts(gifts: Gift[] | undefined, from: Cell, to: Cell): Gift[] {
  if (!gifts?.length) return [];
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const lengthSquared = dx * dx + dy * dy;
  const claimed: Gift[] = [];
  for (let i = gifts.length - 1; i >= 0; i--) {
    const gift = gifts[i];
    const fraction = lengthSquared ? Math.max(0, Math.min(1,
      ((gift.x - from.x) * dx + (gift.y - from.y) * dy) / lengthSquared)) : 0;
    if (Math.hypot(gift.x - from.x - dx * fraction, gift.y - from.y - dy * fraction)
      > pickupRadiusFor(to.mass, santa.giftSize)) continue;
    gifts.splice(i, 1);
    to.mass += santa.giftMass;
    claimed.push(gift);
  }
  return claimed;
}
