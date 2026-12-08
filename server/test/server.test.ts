import { foods, isEaten, makePellets } from '../../src/rules.js';

const room = 'snowfield-v3-0';
const alice = 'snow-alice';
const bob = 'snow-bob';

function player(server: any, account: string) {
  server.connect({ roomId: room, account });
}

describe('Shared snowfield', () => {
  test('two players match into the same room and leave independently', async (server) => {
    expect(await server.findMatch()).toBe(room);
    await server.simulateJoin(room, alice);
    expect(await server.findMatch()).toBe(room);
    await server.simulateJoin(room, bob);
    player(server, alice);
    const result = await server.syncMove({ life: 0, x: 2200, y: 2200, dash: false, pellets: [] });
    expect(result.field.players.map((p: any) => p.account)).toEqual([alice, bob]);
    expect(result.field.bots.length).toBe(18);
    await server.simulateLeave(room, bob);
    player(server, alice);
    const after = await server.syncMove({ life: 0, x: 2200, y: 2200, dash: false, pellets: [] });
    expect(after.field.players.map((p: any) => p.account)).toEqual([alice]);
    expect(after.field.bots.length).toBe(19);
  });

  test('bots move and gain exactly the mass removed from the shared field', async (server) => {
    await server.simulateJoin(room, alice);
    player(server, alice);
    const before = await server.syncMove({ life: 0, x: 2200, y: 2200, dash: false, pellets: [] });
    expect(before.field.bots.length).toBe(19);

    // Stop before the first food refill so total collected mass can be checked directly.
    for (let i = 0; i < 9; i++) await server.simulateTick(room, 200);
    player(server, alice);
    const first = await server.syncMove({ life: 0, x: 2200, y: 2200, dash: false, pellets: [] });
    const moved = first.field.bots.some((bot: any, i: number) =>
      bot.x !== before.field.bots[i].x || bot.y !== before.field.bots[i].y);
    expect(moved).toBe(true);
    expect(first.player.mass).toBe(10);
    const growth = first.field.bots.reduce((sum: number, bot: any) => sum + bot.mass - 10, 0);
    const pellets = makePellets(first.field.seed);
    const removed = pellets.reduce((sum, pellet, id) =>
      sum + (isEaten(first.field.bits, id) ? foods[pellet.kind].mass : 0), 0);
    expect(growth > 0).toBe(true);
    expect(growth).toBe(removed);

    await server.simulateJoin(room, bob);
    player(server, alice);
    const aliceView = await server.syncMove({ life: 0, x: 2200, y: 2200, dash: false, pellets: [] });
    player(server, bob);
    const bobView = await server.syncMove({ life: 0, x: 2280, y: 2200, dash: false, pellets: [] });
    expect(bobView.field.bots.length).toBe(18);
    expect(bobView.field.bots).toEqual(aliceView.field.bots);
    expect(bobView.field.bits).toEqual(aliceView.field.bits);
    expect(bobView.field.leaders).toEqual(aliceView.field.leaders);
  });

  test('rejects distant food and clamps a claimed teleport', async (server) => {
    await server.simulateJoin(room, alice);
    player(server, alice);
    const result = await server.syncMove({ life: 0, x: 4000, y: 2200, dash: true, pellets: [4, -1, 999] });
    expect(result.player.x < 2224).toBe(true);
    expect(result.player.mass).toBe(10);
    expect(result.dashStarted).toBe(false);
    expect(result.field.bits[0]).toBe(0);
  });

  test('a tick restores players and bots if deployment clears room state', async (server) => {
    await server.simulateJoin(room, alice);
    await server.simulateJoin(room, bob);
    player(server, alice);
    await $room.clearRoomState(['field']);
    await server.simulateTick(room, 200);
    player(server, alice);
    const restored = await server.syncMove({ life: 0, x: 2200, y: 2200, dash: false, pellets: [] });
    expect(restored.field.players.map((p: any) => p.account)).toEqual([alice, bob]);
    expect(restored.field.bots.length).toBe(18);
  });

  test('awards the same pellet only once across two players', async (server) => {
    await server.simulateJoin(room, alice);
    await server.simulateJoin(room, bob);
    // Move both players near the first pellet using the server's clock and speed limit.
    for (let index = 0; index < 8; index++) {
      const until = Date.now() + 80;
      while (Date.now() < until) { /* isolated test runner has no timers */ }
      player(server, alice);
      await server.syncMove({ life: 0, x: 2244, y: 2200, dash: false, pellets: [] });
      player(server, bob);
      await server.syncMove({ life: 0, x: 2244, y: 2200, dash: false, pellets: [] });
    }
    player(server, alice);
    const first = await server.syncMove({ life: 0, x: 2244, y: 2200, dash: false, pellets: [0, 0] });
    player(server, bob);
    const second = await server.syncMove({ life: 0, x: 2244, y: 2200, dash: false, pellets: [0] });
    expect(first.player.mass).toBe(11);
    expect(second.player.mass).toBe(10);
    expect(second.field.bits[0]).toBe(1);
    expect(second.field.players.find((p: any) => p.account === alice).mass).toBe(11);
    expect(await server.respawnPlayer(0)).toBe(undefined);
  });
});

describe('Server predation and respawn', () => {
  test('bot and player predation share one authoritative result and respawn safely', async (server) => {
    await server.simulateJoin(room, alice);
    await server.simulateJoin(room, bob);
    player(server, alice);
    const { field } = await $room.getRoomState();
    field.elapsed = 2000;
    Object.assign(field.players[0], { x: 1800, y: 1800, mass: 40, peak: 40 });
    Object.assign(field.players[1], { x: 2800, y: 2200, mass: 10, peak: 13 });
    for (const bot of field.bots) Object.assign(bot, { x: 3300, y: 3100, nextDecision: 99999, goal: null });
    Object.assign(field.bots[0], { x: 1802, y: 1800 });
    Object.assign(field.bots[1], { x: 2801, y: 2200, mass: 24 });
    Object.assign(field.bots[2], { x: 2804, y: 2200, mass: 10 });
    await $room.updateRoomState({ field });
    await server.simulateTick(room, 200);
    player(server, alice);
    const after = (await $room.getRoomState()).field;
    expect(after.players[0].mass).toBe(50);
    expect(after.players[1].death.killer).toBe('봇 2');
    expect(after.players[1].death.peak).toBe(13);
    expect(after.bots[0].respawnAt).toBe(3400);
    expect(after.bots[1].mass).toBe(44);
    expect(after.bots[2].respawnAt).toBe(3400);

    player(server, bob);
    const rejected = await server.syncMove({ life: 0, x: 2800, y: 2200, dash: false, pellets: [] });
    expect(rejected).toBe(undefined);
    const reset = await server.respawnPlayer(0);
    const reborn = reset.players[1];
    expect(reborn.death).toBe(undefined);
    expect(reborn.mass).toBe(10);
    expect(reborn.life).toBe(1);
    expect(reborn.shieldUntil - reset.elapsed).toBe(2000);
    expect(await server.respawnPlayer(0)).toBe(undefined);
    const stale = await server.syncMove({ life: 0, x: reborn.x, y: reborn.y, dash: false, pellets: [] });
    expect(stale).toBe(undefined);
    for (let i = 0; i < 6; i++) await server.simulateTick(room, 200);
    player(server, bob);
    const later = (await $room.getRoomState()).field;
    expect(later.bots[0].respawnAt).toBe(0);
    expect(later.bots[0].shieldUntil > later.elapsed).toBe(true);
  });

  test('checks center overlap, the 1.25 ratio, protection and competing eaters', async (server) => {
    await server.simulateJoin(room, alice);
    await server.simulateJoin(room, bob);
    player(server, alice);
    const { field } = await $room.getRoomState();
    field.elapsed = 2000;
    const [big, small] = field.players;
    Object.assign(big, { x: 1800, y: 1800, mass: 25, peak: 25 });
    Object.assign(small, { x: 1821, y: 1800, mass: 20, peak: 20 });
    for (const bot of field.bots) Object.assign(bot, { x: 3300, y: 3100, nextDecision: 99999, goal: null });
    await $room.updateRoomState({ field });
    await server.simulateTick(room, 200);
    player(server, alice);
    const apart = (await $room.getRoomState()).field;
    expect(apart.players[1].death).toBe(undefined);
    apart.players[1].x = 1818;
    apart.players[1].shieldUntil = 2600;
    apart.players[0].mass = 24;
    Object.assign(apart.bots[0], { x: 1839, y: 1800, mass: 30 });
    await $room.updateRoomState({ field: apart });
    await server.simulateTick(room, 200);
    player(server, alice);
    const shielded = (await $room.getRoomState()).field;
    expect(shielded.players[1].death).toBe(undefined);
    shielded.bots[0].x = 3300;
    await $room.updateRoomState({ field: shielded });
    await server.simulateTick(room, 200);
    player(server, alice);
    const underRatio = (await $room.getRoomState()).field;
    expect(underRatio.players[1].death).toBe(undefined);
    underRatio.players[0].mass = 25;
    Object.assign(underRatio.bots[0], { x: 1838, y: 1800, mass: 28 });
    await $room.updateRoomState({ field: underRatio });
    await server.simulateTick(room, 200);
    player(server, alice);
    const contested = (await $room.getRoomState()).field;
    expect(contested.players[1].death.killer).toBe('봇 1');
    expect(contested.players[0].mass).toBe(25);
    expect(contested.bots[0].mass).toBe(48);

    contested.players[1].death = undefined;
    contested.bots[0].x = 3300;
    await $room.updateRoomState({ field: contested });
    await server.simulateTick(room, 200);
    player(server, bob);
    const playerKill = (await $room.getRoomState()).field;
    expect(playerKill.players[1].death.killer).toBe('플레이어 1');
    expect(playerKill.players[0].mass).toBe(45);
  });
});

test('publishes a consistent Top 10 across humans and bots, excluding defeated cells', async (server) => {
  await server.simulateJoin(room, alice);
  await server.simulateJoin(room, bob);
  player(server, alice);
  const { field } = await $room.getRoomState();
  Object.assign(field.players[0], { mass: 76, x: 1800, y: 1800 });
  Object.assign(field.players[1], { mass: 51, x: 2800, y: 2200 });
  for (const bot of field.bots) Object.assign(bot, { x: 3400, y: 3000, nextDecision: 99999 });
  field.bots[0].mass = 90;
  field.bots[1].mass = 100;
  field.bots[1].respawnAt = 1400;
  field.bots[2].mass = 51.5;
  await $room.updateRoomState({ field });
  const first = await server.syncMove({ life: 0, x: 1800, y: 1800, dash: false, pellets: [] });
  player(server, bob);
  const second = await server.syncMove({ life: 0, x: 2800, y: 2200, dash: false, pellets: [] });
  expect(first.field.leaders.length).toBe(10);
  expect(second.field.leaders).toEqual(first.field.leaders);
  expect(second.field.leaders.slice(0, 4)).toEqual([
    { kind: 'bot', number: 1, mass: 90 },
    { kind: 'player', number: 1, mass: 76 },
    { kind: 'bot', number: 3, mass: 51 },
    { kind: 'player', number: 2, mass: 51 },
  ]);
  const after = (await $room.getRoomState()).field;
  after.players[0].death = { killer: '봇 1', rank: 2, peak: 76, survivedMs: 0 };
  await $room.updateRoomState({ field: after });
  await server.simulateTick(room, 200);
  player(server, bob);
  const leaders = (await $room.getRoomState()).field.leaders;
  expect(leaders.some((row: any) => row.kind === 'player' && row.number === 1)).toBe(false);
  expect(leaders.some((row: any) => row.kind === 'bot' && row.number === 2)).toBe(false);
});
