import {
  boundPosition, center, dashCooldown, dashCost, dashDuration, dashMinMass, dashMultiplier,
  foods, isEaten, makePellets, pelletCount, radiusFor, speedFor, startMass,
} from '../../src/rules.js';

const roomPrefix = 'snowfield-';
const capacity = 16;
const maxFrameMs = 250;

type Player = {
  account: string;
  x: number;
  y: number;
  mass: number;
  heading: number;
  lastAt: number;
  dashUntil: number;
  dashReady: number;
};
type Field = { seed: number; bits: number[]; players: Player[]; version: number };
type Move = { x: number; y: number; dash: boolean; pellets: number[] };

function spawn(account: string, slot: number, now: number): Player {
  const angle = (slot - 1) * Math.PI * 2 / (capacity - 1);
  const distance = slot === 0 ? 0 : 80;
  return {
    account, x: center + Math.cos(angle) * distance, y: center + Math.sin(angle) * distance,
    mass: startMass, heading: 0, lastAt: now, dashUntil: 0, dashReady: 0,
  };
}

function crossesPellet(from: Player, to: Player, pellet: { x: number; y: number }, padding: number) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const lengthSquared = dx * dx + dy * dy;
  const amount = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1,
    ((pellet.x - from.x) * dx + (pellet.y - from.y) * dy) / lengthSquared));
  return Math.hypot(pellet.x - from.x - dx * amount, pellet.y - from.y - dy * amount)
    <= radiusFor(to.mass) + padding;
}

async function updateField<T>(roomId: string, mutate: (field: Field) => T | undefined) {
  return $lock(roomId + ':snowfield', async () => {
    const state = await $room.getRoomState(['field']);
    const field = state.field as Field | undefined;
    if (!field) return;
    const result = mutate(field);
    if (result === undefined) return;
    field.version += 1;
    await $room.updateRoomState({ field });
    return result;
  });
}

export class Server {
  async findMatch() {
    const rooms = (await $global.getAllRoomIds()).filter((id) => id.startsWith(roomPrefix)).sort();
    for (const room of rooms) {
      if (await $global.countRoomUsers(room) < capacity) return room;
    }
    let index = 0;
    while (rooms.includes(roomPrefix + index)) index += 1;
    return roomPrefix + index;
  }

  async onRoomCreate(roomId: string) {
    if ($sender.account !== '$system' || $sender.roomId !== roomId || !roomId.startsWith(roomPrefix)) return;
    await $lock(roomId + ':snowfield', async () => {
      if ((await $room.getRoomState(['field'])).field) return;
      await $room.updateRoomState({ field: {
        seed: Math.floor(Math.random() * 4294967296),
        bits: Array(Math.ceil(pelletCount / 32)).fill(0),
        players: [],
        version: 0,
      } });
    });
  }

  async onRoomJoin(roomId: string, account: string) {
    if ($sender.account !== account || $sender.roomId !== roomId) return;
    await updateField(roomId, (field) => {
      if (field.players.some((player) => player.account === account)) return;
      if (field.players.length >= capacity) throw new Error('Snowfield is full');
      field.players.push(spawn(account, field.players.length, Date.now()));
      return true;
    });
  }

  async onRoomLeave(roomId: string, account: string) {
    if ($sender.account !== account || $sender.roomId !== roomId) return;
    await updateField(roomId, (field) => {
      field.players = field.players.filter((player) => player.account !== account);
      return true;
    });
  }

  async syncMove(move: Move) {
    if (!move || !Number.isFinite(move.x) || !Number.isFinite(move.y)
      || Math.abs(move.x - center) > 5000 || Math.abs(move.y - center) > 5000
      || !Array.isArray(move.pellets) || move.pellets.length > 32
      || !$sender.roomId.startsWith(roomPrefix)) return;
    return updateField($sender.roomId, (field) => {
      const index = field.players.findIndex((player) => player.account === $sender.account);
      if (index < 0) return;
      const from = field.players[index];
      const now = Date.now();
      const elapsed = Math.min(maxFrameMs, Math.max(0, now - from.lastAt));
      const player = { ...from, lastAt: now };
      const startDash = move.dash === true && player.mass >= dashMinMass && now >= player.dashReady;
      let boostedMs = Math.max(0, Math.min(now, from.dashUntil) - (now - elapsed));
      if (startDash) {
        player.mass *= dashCost;
        player.dashUntil = now + dashDuration;
        player.dashReady = now + dashCooldown;
        boostedMs = elapsed;
      }

      const dx = move.x - from.x;
      const dy = move.y - from.y;
      const requested = Math.hypot(dx, dy);
      const maxDistance = speedFor(player.mass) * (elapsed + (dashMultiplier - 1) * boostedMs) / 1000;
      const fraction = requested > 0 ? Math.min(1, maxDistance / requested) : 0;
      Object.assign(player, boundPosition(from.x + dx * fraction, from.y + dy * fraction, player.mass));
      if (requested > .1) player.heading = Math.atan2(dy, dx);

      if (move.pellets.length) {
        const pellets = makePellets(field.seed);
        for (const id of move.pellets) {
          if (!Number.isInteger(id) || id < 0 || id >= pelletCount || isEaten(field.bits, id)) continue;
          const pellet = pellets[id];
          const food = foods[pellet.kind];
          if (!crossesPellet(from, player, pellet, food.size / 2 + 2)) continue;
          field.bits[id >>> 5] |= 1 << (id & 31);
          player.mass += food.mass;
        }
      }
      Object.assign(player, boundPosition(player.x, player.y, player.mass));
      field.players[index] = player;
      return { player, field, dashStarted: startDash };
    });
  }

  async resetPlayer() {
    if (!$sender.roomId.startsWith(roomPrefix)) return;
    return updateField($sender.roomId, (field) => {
      const index = field.players.findIndex((player) => player.account === $sender.account);
      if (index < 0) return;
      const previous = field.players[index];
      field.players[index] = { ...spawn(previous.account, index, Date.now()), dashReady: previous.dashReady };
      return field;
    });
  }
}
