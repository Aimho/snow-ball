import {
  boundPosition, center, dashCooldown, dashCost, dashDuration, dashMinMass, dashMultiplier,
  makePellets, pelletCount, speedFor, startMass,
} from '../../src/rules.js';
import { advanceBots, claimPellet, fillBots, type Bot } from './bots';
import { advanceSanta, claimGifts, type Gift, type SantaEvent, type SantaState } from './santa';
import { santa as santaConfig } from '../../src/santa.js';
import { advanceHearths, claimScraps, type Scrap } from './hearth';
import { botRespawnMs, compareMass, resolvePredation, safePosition, shieldMs, type Death } from './combat';

// Start a new room generation so rooms created before ticks were enabled
// cannot accept players without a running bot simulation.
const roomPrefix = 'snowfield-v4-';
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
  meltUntil?: number;
  death?: Death;
};
type Leader = { kind: 'player' | 'bot'; number: number; mass: number };
type Field = {
  seed: number;
  bits: number[];
  generations: number[];
  players: Player[];
  bots: Bot[];
  nextBot: number;
  nextPlayer: number;
  leaders: Leader[];
  elapsed: number;
  version: number;
  santa?: SantaState;
  gifts?: Gift[];
  nextGift?: number;
  scraps?: Scrap[];
  nextScrap?: number;
};
type Move = { x: number; y: number; dash: boolean; pellets: number[]; life: number };

function spawn(account: string, now: number, elapsed: number, obstacles: Parameters<typeof safePosition>[0], seed?: number): Player {
  return {
    account, ...safePosition(obstacles, seed),
    mass: startMass, heading: 0, lastAt: now, dashUntil: 0, dashReady: 0,
    life: 0, bornAt: elapsed, peak: startMass, shieldUntil: elapsed + shieldMs,
  };
}

function newField(players: Player[] = []): Field {
  return {
    seed: Math.floor(Math.random() * 4294967296),
    bits: Array(Math.ceil(pelletCount / 32)).fill(0),
    generations: Array(Math.ceil(pelletCount / 4)).fill(0),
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
        field = newField();
        for (const account of members.slice(0, capacity)) {
          field.players.push(spawn(account, now, 0, field.players, field.seed));
        }
      }
    }
    if (!field) return;
    field.bots ??= [];
    field.generations ??= Array(Math.ceil(pelletCount / 4)).fill(0);
    field.nextBot ??= 0;
    field.nextPlayer ??= 1 + Math.max(0, ...field.players.map((player) => player.number ?? 0));
    for (const player of field.players) player.number ??= field.nextPlayer++;
    field.elapsed ??= 0;
    field.gifts ??= [];
    field.nextGift ??= 1 + Math.max(0, ...field.gifts.map((gift) => gift.id));
    field.scraps ??= [];
    field.nextScrap ??= 1 + Math.max(0, ...field.scraps.map((scrap) => scrap.id));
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
        ...spawn(account, Date.now(), field.elapsed, [
          ...field.players.filter((player) => !player.death),
          ...field.bots.filter((bot) => !bot.respawnAt),
        ], field.seed),
        number: field.nextPlayer++,
      });
      field.nextBot = fillBots(field.bots, field.players, field.nextBot, field.elapsed, field.seed);
      return true;
    });
  }

  async onRoomLeave(roomId: string, account: string) {
    if ($sender.account !== account || $sender.roomId !== roomId) return;
    await updateField(roomId, (field) => {
      field.players = field.players.filter((player) => player.account !== account);
      field.nextBot = fillBots(field.bots, field.players, field.nextBot, field.elapsed, field.seed);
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
      field.nextBot = fillBots(field.bots, field.players, field.nextBot, field.elapsed, field.seed);
      const humans = field.players.filter((player) => !player.death);
      const active = [...humans, ...field.bots.filter((bot) => !bot.respawnAt)];
      for (const bot of field.bots) {
        if (!bot.respawnAt || field.elapsed < bot.respawnAt) continue;
        Object.assign(bot, safePosition(active, field.seed), {
          mass: startMass, heading: 0, goal: null, nextDecision: 0,
          respawnAt: 0, shieldUntil: field.elapsed + shieldMs,
        });
        active.push(bot);
      }
      const santaEvents = advanceSanta(field);
      advanceBots(field.bots, humans, makePellets(field.seed, field.generations),
        field.bits, field.elapsed, dt, field.seed, field.generations, field.gifts, field.scraps);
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
      // Hearths melt any surviving snowball of mass >= 150 (checked after predation, before claims).
      const melts = advanceHearths(field, [
        ...humans.filter((player) => !player.death).map((player) => ({ key: 'player:' + player.account.toLowerCase(), cell: player })),
        ...field.bots.filter((bot) => !bot.respawnAt).map((bot) => ({ key: 'bot:' + bot.id, cell: bot })),
      ]);
      // Gifts that landed on (or were left under) a snowball are claimed here.
      for (const player of humans) {
        if (!player.death) claimScraps(field.scraps, field.elapsed, player, player);
        for (const gift of claimGifts(field.gifts, player, player)) {
          santaEvents.push({ type: 'pickup', round: field.santa!.round, id: gift.id, x: gift.x, y: gift.y,
            eater: 'player:' + player.account.toLowerCase(), mass: santaConfig.giftMass });
        }
        player.peak = Math.max(player.peak, player.mass);
      }
      return { eaten, santaEvents, melts };
    }, true);
    if (events?.eaten.length) await $room.broadcastToRoom('eaten', events.eaten);
    if (events?.santaEvents.length) await $room.broadcastToRoom('santa', events.santaEvents);
    if (events?.melts.length) await $room.broadcastToRoom('hearth', events.melts);
  }

  async syncMove(move: Move) {
    if (!move || !Number.isFinite(move.x) || !Number.isFinite(move.y)
      || Math.abs(move.x - center) > 5000 || Math.abs(move.y - center) > 5000
      || !Array.isArray(move.pellets) || move.pellets.length > 32
      || !$sender.roomId.startsWith(roomPrefix)) return;
    const pickups: SantaEvent[] = [];
    const result = await updateField($sender.roomId, (field) => {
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
        const pellets = makePellets(field.seed, field.generations);
        for (const token of move.pellets) {
          const id = token % pelletCount;
          if (Number.isSafeInteger(token) && pellets[id]?.token === token) {
            claimPellet(field.bits, pellets, id, from, player);
          }
        }
      }
      Object.assign(player, boundPosition(player.x, player.y, player.mass));
      for (const gift of claimGifts(field.gifts, from, player)) {
        pickups.push({ type: 'pickup', round: field.santa?.round ?? 0, id: gift.id, x: gift.x, y: gift.y,
          eater: 'player:' + player.account.toLowerCase(), mass: santaConfig.giftMass });
      }
      claimScraps(field.scraps, field.elapsed, from, player);
      Object.assign(player, boundPosition(player.x, player.y, player.mass));
      player.peak = Math.max(player.peak, player.mass);
      field.players[index] = player;
      return { player, field, dashStarted: startDash };
    });
    if (result && pickups.length) await $room.broadcastToRoom('santa', pickups);
    return result;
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
        ...spawn(previous.account, Date.now(), field.elapsed, obstacles, field.seed),
        life: previous.life + 1,
        number: previous.number,
      };
      return field;
    });
  }
}
