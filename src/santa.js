import { center, fieldRadius } from './rules.js';

// Santa sleigh event tuning. Times are in room milliseconds (field.elapsed).
export const santa = {
  firstMs: 45000,      // first event after the room starts ticking
  intervalMs: 90000,   // gap between event starts
  warnMs: 5000,        // banner + bells before the sleigh appears
  flightMs: 14000,     // sleigh crossing time
  giftMin: 10,
  giftMax: 15,
  giftMass: 25,
  giftSize: 11,        // collision/draw radius, comparable to foods[].size
  giftLifeMs: 45000,   // uneaten gifts vanish after this long
  giftChaseRange: 900, // bots notice gifts within this distance
  pathReach: 1.25,     // sleigh starts/ends this many field radii from the center
  lateralMax: .5,      // max path offset from the center, in field radii
  scatter: 110,        // random spread of gifts across the flight line
};

// Event names double as sound hooks; listen to the 'snowball:sound' window event.
export const santaSounds = {
  warn: 'sfx_santa_warn',
  fly: 'sfx_santa_fly',
  drop: 'sfx_gift_drop',
  pickup: 'sfx_gift_pickup',
  end: 'sfx_santa_end',
};

export function planPath(random = Math.random) {
  const angle = random() * Math.PI * 2;
  const offset = (random() * 2 - 1) * fieldRadius * santa.lateralMax;
  const reach = fieldRadius * santa.pathReach;
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const px = -dy * offset;
  const py = dx * offset;
  return {
    x0: center - dx * reach + px, y0: center - dy * reach + py,
    x1: center + dx * reach + px, y1: center + dy * reach + py,
    offset, reach,
  };
}

// Sleigh position at room time `elapsed`; progress is 0..1 over the flight.
export function santaAt(state, elapsed) {
  if (!state || state.phase !== 'fly') return null;
  const progress = Math.min(1, Math.max(0, (elapsed - state.startAt) / santa.flightMs));
  return {
    progress,
    x: state.x0 + (state.x1 - state.x0) * progress,
    y: state.y0 + (state.y1 - state.y0) * progress,
    angle: Math.atan2(state.y1 - state.y0, state.x1 - state.x0),
  };
}

// Flight fractions during which the sleigh is over the field.
export function insideRange(state) {
  const half = Math.sqrt(Math.max(0, fieldRadius ** 2 - state.offset ** 2));
  return [(state.reach - half) / (2 * state.reach), (state.reach + half) / (2 * state.reach)];
}
