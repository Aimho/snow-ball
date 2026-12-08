import {
  boundPosition, center, dashCooldown, dashCost, dashDuration, dashMinMass, dashMultiplier,
  makePellets, pelletCount, speedFor, startMass,
} from '../../src/rules.js';
import { advanceBots, claimPellet, fillBots, type Bot } from './bots';
import { botRespawnMs, compareMass, resolvePredation, safePosition, shieldMs, type Death } from './combat';

// Start a new room generation so rooms created before ticks were enabled
// cannot accept players without a running bot simulation.
const roomPrefix = 'snowfield-v3-';
const capacity = 16;
const maxFrameMs = 250;

type Player = {
  account: string;
  number?: number;
  x: number;
  y: number;
  mass: number;
  heading: number;
  lastAt: number;
  dashUntil: number;
  dashReady: number;
  life: number;
  bornAt: number;
  peak: number;
  shieldUntil: number;
  death?: Death;
};
type Leader = { kind: 'player' | 'bot'; number: number; mass: number };
type Field = {
  seed: number;
  bits: number[];
  players: Player[];
  bots: Bot[];
  nextBot: number;
  nextPlayer: number;
  leaders: Leader[];
  elapsed: number;
  version: number;
};
type Move = { x: number; y: number; dash: boolean; pellets: number[]; life: number };

function spawn(account: string, slot: number, now: number, elapsed: number): Player {
  const angle = (slot - 1) * Math.PI * 2 / (capacity - 1);
  const distance = slot === 0 ? 0 : 80;
  return {
    account, x: center + Math.cos(angle) * distance, y: center + Math.sin(angle) * distance,
    mass: startMass, heading: 0, lastAt: now, dashUntil: 0, dashReady: 0,
    life: 0, bornAt: elapsed, peak: startMass, shieldUntil: elapsed + shieldMs,
  };
}

function newField(players: Player[] = []): Field {
  return {
    seed: Math.floor(Math.random() * 4294967296),
    bits: Array(Math.ceil(pelletCount / 32)).fill(0),
    players,
    bots: [],
    nextBot: 0,
    nextPlayer: 1,
    leaders: [],
    elapsed: 0,
    version: 0,
  };
}

function updateLeaders(field: Field) {
  const players = field.players.flatMap((player) => {
    return player.death ? [] : [{
      key: 'player:' + player.account.toLowerCase(),
      kind: 'player' as const,
      number: player.number!,
      mass: player.mass,
    }];
  });
  const bots = field.bots.filter((bot) => !bot.respawnAt).map((bot) => ({
    key: 'bot:' + bot.id, kind: 'bot' as const, number: bot.id + 1, mass: bot.mass,
  }));
  field.leaders = [...players, ...bots].sort(compareMass).slice(0, 10)
    .map(({ kind, number, mass }) => ({ kind, number, mass: Math.floor(mass) }));
}

async function updateField<T>(roomId: string, mutate: (field: Field) => T | undefined, recover = false) {
  return $lock(roomId + ':snowfield', async () => {
    const state = await $room.getRoomState(['field']);
    let field = state.field as Field | undefined;
    if (!field && recover) {
      // The Room Server may retain membership after a preview deployment clears custom state.
      const members = (await $room.getRoomState()).$users;
      if (Array.isArray(members) && members.length) {
        const now = Date.now();
        field = newField(members.slice(0, capacity).map((account: string, slot: number) => spawn(account, slot, now, 0)));
      }
    }
    if (!field) return;
    field.bots ??= [];
    field.nextBot ??= 0;
    field.nextPlayer ??= 1 + Math.max(0, ...field.players.map((player) => player.number ?? 0));
    for (const player of field.players) player.number ??= field.nextPlayer++;
    field.elapsed ??= 0;
    const result = mutate(field);
    if (result === undefined) return;
    updateLeaders(field);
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
      await $room.updateRoomState({ field: newField() });
    });
  }

  async onRoomJoin(roomId: string, account: string) {
    if ($sender.account !== account || $sender.roomId !== roomId) return;
    await updateField(roomId, (field) => {
      if (field.players.some((player) => player.account === account)) return;
      if (field.players.length >= capacity) throw new Error('Snowfield is full');
      field.players.push({
        ...spawn(account, field.players.length, Date.now(), field.elapsed),
        number: field.nextPlayer++,
      });
      field.nextBot = fillBots(field.bots, field.players.length, field.nextBot, field.elapsed);
      return true;
    });
  }

  async onRoomLeave(roomId: string, account: string) {
    if ($sender.account !== account || $sender.roomId !== roomId) return;
    await updateField(roomId, (field) => {
      field.players = field.players.filter((player) => player.account !== account);
      field.nextBot = fillBots(field.bots, field.players.length, field.nextBot, field.elapsed);
      return true;
    });
  }

  async $roomTick(deltaMs: number, roomId: string) {
    if (!$sender.isTick || $sender.roomId !== roomId || !roomId.startsWith(roomPrefix)) return;
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) return;
    const events = await updateField(roomId, (field) => {
      if (!field.players.length) return;
      const dt = Math.min(deltaMs, maxFrameMs);
      field.elapsed += dt;
      field.nextBot = fillBots(field.bots, field.players.length, field.nextBot, field.elapsed);
      const humans = field.players.filter((player) => !player.death);
      const active = [...humans, ...field.bots.filter((bot) => !bot.respawnAt)];
      for (const bot of field.bots) {
        if (!bot.respawnAt || field.elapsed < bot.respawnAt) continue;
        Object.assign(bot, safePosition(active), {
          mass: startMass, heading: 0, goal: null, nextDecision: 0,
          respawnAt: 0, shieldUntil: field.elapsed + shieldMs,
        });
        active.push(bot);
      }
      advanceBots(field.bots, humans, makePellets(field.seed), field.bits, field.elapsed, dt);
      const eaten = resolvePredation([
        ...humans.map((player) => ({
          key: 'player:' + player.account.toLowerCase(), name: '플레이어 ' + player.number, cell: player,
          die(killer: string, rank: number) {
            player.death = { killer, rank, peak: player.peak, survivedMs: field.elapsed - player.bornAt };
            player.dashUntil = 0;
          },
        })),
        ...field.bots.filter((bot) => !bot.respawnAt).map((bot) => ({
          key: 'bot:' + bot.id, name: '봇 ' + (bot.id + 1), cell: bot,
          die() {
            bot.respawnAt = field.elapsed + botRespawnMs;
            bot.goal = null;
          },
        })),
      ], field.elapsed);
      for (const player of humans) player.peak = Math.max(player.peak, player.mass);
      return eaten;
    }, true);
    if (events?.length) await $room.broadcastToRoom('eaten', events);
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
      if (from.death || move.life !== from.life) return;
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
        for (const id of move.pellets) claimPellet(field.bits, pellets, id, from, player);
      }
      Object.assign(player, boundPosition(player.x, player.y, player.mass));
      player.peak = Math.max(player.peak, player.mass);
      field.players[index] = player;
      return { player, field, dashStarted: startDash };
    });
  }

  async respawnPlayer(life: number) {
    if (!$sender.roomId.startsWith(roomPrefix)) return;
    return updateField($sender.roomId, (field) => {
      const index = field.players.findIndex((player) => player.account === $sender.account);
      if (index < 0) return;
      const previous = field.players[index];
      if (!previous.death || previous.life !== life) return;
      const obstacles = [
        ...field.players.filter((player) => player !== previous && !player.death),
        ...field.bots.filter((bot) => !bot.respawnAt),
      ];
      field.players[index] = {
        ...spawn(previous.account, index, Date.now(), field.elapsed),
        ...safePosition(obstacles),
        life: previous.life + 1,
        number: previous.number,
      };
      return field;
    });
  }
}
