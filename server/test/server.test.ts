import { foods, isEaten, makePellets } from '../../src/rules.js';

const room = 'snowfield-v2-0';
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
    const result = await server.syncMove({ x: 2200, y: 2200, dash: false, pellets: [] });
    expect(result.field.players.map((p: any) => p.account)).toEqual([alice, bob]);
    expect(result.field.bots.length).toBe(18);
    await server.simulateLeave(room, bob);
    player(server, alice);
    const after = await server.syncMove({ x: 2200, y: 2200, dash: false, pellets: [] });
    expect(after.field.players.map((p: any) => p.account)).toEqual([alice]);
    expect(after.field.bots.length).toBe(19);
  });

  test('bots move and gain exactly the mass removed from the shared field', async (server) => {
    await server.simulateJoin(room, alice);
    player(server, alice);
    const before = await server.syncMove({ x: 2200, y: 2200, dash: false, pellets: [] });
    expect(before.field.bots.length).toBe(19);

    // Stop before the first food refill so total collected mass can be checked directly.
    for (let i = 0; i < 17; i++) await server.simulateTick(room, 200);
    player(server, alice);
    const first = await server.syncMove({ x: 2200, y: 2200, dash: false, pellets: [] });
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
    const aliceView = await server.syncMove({ x: 2200, y: 2200, dash: false, pellets: [] });
    player(server, bob);
    const bobView = await server.syncMove({ x: 2280, y: 2200, dash: false, pellets: [] });
    expect(bobView.field.bots.length).toBe(18);
    expect(bobView.field.bots).toEqual(aliceView.field.bots);
    expect(bobView.field.bits).toEqual(aliceView.field.bits);
  });

  test('rejects distant food and clamps a claimed teleport', async (server) => {
    await server.simulateJoin(room, alice);
    player(server, alice);
    const result = await server.syncMove({ x: 4000, y: 2200, dash: true, pellets: [4, -1, 999] });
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
    const restored = await server.syncMove({ x: 2200, y: 2200, dash: false, pellets: [] });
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
      await server.syncMove({ x: 2244, y: 2200, dash: false, pellets: [] });
      player(server, bob);
      await server.syncMove({ x: 2244, y: 2200, dash: false, pellets: [] });
    }
    player(server, alice);
    const first = await server.syncMove({ x: 2244, y: 2200, dash: false, pellets: [0, 0] });
    player(server, bob);
    const second = await server.syncMove({ x: 2244, y: 2200, dash: false, pellets: [0] });
    expect(first.player.mass).toBe(11);
    expect(second.player.mass).toBe(10);
    expect(second.field.bits[0]).toBe(1);
    expect(second.field.players.find((p: any) => p.account === alice).mass).toBe(11);
    const reset = await server.resetPlayer();
    expect(reset.players.find((p: any) => p.account === bob).mass).toBe(10);
    expect(reset.bits[0]).toBe(1);
  });
});
