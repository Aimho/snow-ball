import Phaser from 'phaser';
import { applySnapshot, network } from './network.js';
import {
  boundPosition, center, dashCooldown, dashDuration, dashMinMass, dashMultiplier,
  fieldRadius, foods, isEaten, makePellets, radiusFor, speedFor, startMass,
} from './rules.js';
import './style.css';

const stages = [
  { mass: 10, name: '눈송이' },
  { mass: 50, name: '눈뭉치' },
  { mass: 200, name: '눈사람' },
  { mass: 500, name: '거대 눈사람' },
  { mass: 1000, name: '왕관 눈사람' },
];
const massLabel = document.querySelector('#mass');
const stageLabel = document.querySelector('#stage');
const growthMeter = document.querySelector('#growth');
const dashButton = document.querySelector('#dash');
const dashStatus = document.querySelector('#dash-state');
const resetButton = document.querySelector('#reset');
const roomStatus = document.querySelector('#room-status');
const respawnButton = document.querySelector('#respawn');
const deathScreen = document.querySelector('#death-screen');
const deathCause = document.querySelector('#death-cause');
const deathPeak = document.querySelector('#death-peak');
const deathRank = document.querySelector('#death-rank');
const deathTime = document.querySelector('#death-time');
const combatStatus = document.querySelector('#combat-status');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const portraitTouch = matchMedia('(pointer: coarse) and (orientation: portrait)');
const landscapeButton = document.querySelector('#landscape');

if (document.fullscreenEnabled && typeof screen.orientation?.lock === 'function') {
  landscapeButton.hidden = false;
  landscapeButton.addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      await screen.orientation.lock('landscape');
    } catch {
      // The rotation prompt still works when the host or browser denies the lock.
    }
  });
}

class Snowfield extends Phaser.Scene {
  create() {
    this.drawField();
    this.foodLayer = this.add.graphics();
    this.trailLayer = this.add.graphics();
    this.otherLayer = this.add.graphics();
    this.playerLayer = this.add.graphics();
    this.camera = this.cameras.main;
    this.camera.setBounds(0, 0, center * 2, center * 2);
    this.keys = this.input.keyboard.addKeys('UP,DOWN,LEFT,RIGHT,W,A,S,D,SPACE');
    this.input.keyboard.addCapture(['UP', 'DOWN', 'LEFT', 'RIGHT', 'SPACE']);
    this.input.on('pointermove', (pointer) => {
      if (!pointer.wasTouch) this.mouseSteering = true;
    });
    this.input.on('pointerdown', (pointer) => {
      if (!pointer.wasTouch) {
        this.mouseSteering = true;
        this.dashRequested = true;
      }
    });
    this.game.canvas.addEventListener('pointerleave', () => { this.mouseSteering = false; });
    dashButton.addEventListener('click', () => { this.dashRequested = true; });
    resetButton.addEventListener('click', () => void this.reset());
    respawnButton.addEventListener('click', () => void this.reset());
    this.player = { x: center, y: center, mass: startMass, heading: 0 };
    this.dashUntil = this.dashReadyAt = this.dashAngle = this.nextTrail = 0;
    this.dashRequested = this.mouseSteering = false;
    this.trail = [];
    this.pending = new Set();
    this.remote = new Map();
    this.pellets = [];
    this.bits = [];
    this.nextSync = 0;
    this.camera.centerOn(center, center);
    this.drawSnowball(this.playerLayer, this.player);
  }

  async reset() {
    if (!network.call || this.syncing) return;
    const call = network.call;
    this.syncing = true;
    resetButton.disabled = true;
    respawnButton.disabled = true;
    try {
      const field = await call('resetPlayer');
      if (call !== network.call || !field?.players) return;
      this.ready = false;
      this.dashUntil = 0;
      this.pending.clear();
      this.trail.length = 0;
      this.mouseSteering = false;
      applySnapshot(field);
    } catch {
      roomStatus.textContent = '다시 시작하지 못했습니다. 잠시 후 재시도해 주세요.';
    } finally {
      this.syncing = false;
      respawnButton.disabled = !network.call;
    }
  }

  drawField() {
    const g = this.add.graphics();
    g.fillStyle(0x91b9df).fillCircle(center, center, fieldRadius + 42);
    g.lineStyle(4, 0xeaf7ff).strokeCircle(center, center, fieldRadius + 28);
    g.fillStyle(0xdcebf9).fillCircle(center, center, fieldRadius);
    g.lineStyle(5, 0xf4f8ff).strokeCircle(center, center, fieldRadius);
    const random = new Phaser.Math.RandomDataGenerator(['winter-field']);
    for (let i = 0; i < 360; i++) {
      const angle = random.frac() * Math.PI * 2;
      const distance = Math.sqrt(random.frac()) * (fieldRadius - 85);
      const x = center + Math.cos(angle) * distance;
      const y = center + Math.sin(angle) * distance;
      g.fillStyle(i % 3 === 0 ? 0xb9d7ee : 0xf8fcff, .42);
      if (i % 11 === 0) g.fillEllipse(x, y, 132, 35);
      else g.fillCircle(x, y, random.between(1, 4));
    }
  }

  drawFood() {
    const g = this.foodLayer.clear();
    for (const [id, { x, y, kind }] of this.pellets.entries()) {
      if (isEaten(this.bits, id) || this.pending.has(id)) continue;
      const { color, size } = foods[kind];
      g.fillStyle(0x729cc5, .24).fillEllipse(x, y + 6, size * 2.35, 5);
      if (kind === 0) {
        g.lineStyle(1.8, color);
        for (let arm = 0; arm < 3; arm++) {
          const dx = Math.cos(arm * Math.PI / 3) * 5;
          const dy = Math.sin(arm * Math.PI / 3) * 5;
          g.lineBetween(x - dx, y - dy, x + dx, y + dy);
        }
        g.fillStyle(0xf4fbff).fillCircle(x, y, 2);
      } else if (kind === 1) {
        g.lineStyle(4, color).lineBetween(x - 3, y + 6, x + 1, y - 2);
        g.fillStyle(color).fillCircle(x + 3, y - 3, 3.5);
        g.lineStyle(1.5, 0xfff8ef).lineBetween(x - 3, y + 3, x, y + 4);
      } else {
        g.fillStyle(color).fillCircle(x, y, size);
        g.fillStyle(0x733a21).fillCircle(x - 3, y - 2, 1.3)
          .fillCircle(x + 3, y - 3, 1.3).fillCircle(x + 1, y + 3, 1.3);
      }
    }
  }

  drawSnowball(g, { x, y, mass, heading }, remote = false) {
    const r = radiusFor(mass);
    if (remote) g.lineStyle(2, 0x2c8184).strokeCircle(x, y, r + 3);
    g.fillStyle(0x4b769c, .32).fillEllipse(x, y + r * .84, r * 2.03, r * .47);
    g.fillStyle(0xa9d6f5).fillCircle(x, y, r);
    g.fillStyle(0xf4f8ff).fillCircle(x - r * .06, y - r * .12, r * .91);
    g.fillStyle(0xffffff, .8).fillEllipse(x - r * .35, y - r * .49, r * .55, r * .23);
    const face = x + Math.cos(heading) * r * .15;
    g.fillStyle(0x142447).fillCircle(face - r * .33, y - r * .12, r * .092)
      .fillCircle(face + r * .27, y - r * .12, r * .092);
    g.fillStyle(0xf4acbc).fillCircle(face - r * .45, y + r * .13, r * .105)
      .fillCircle(face + r * .39, y + r * .13, r * .105);
    g.lineStyle(Math.max(1, r * .051), 0x142447).beginPath()
      .arc(face - r * .02, y + r * .03, r * .27, .28, Math.PI - .28).strokePath();
    if (mass >= 50) g.fillStyle(0xff943a).fillTriangle(face - r * .06, y, face + r * .4, y + r * .075, face - r * .06, y + r * .145);
    if (mass >= 200) g.fillStyle(mass >= 500 ? 0xe63946 : 0x2a9d5c)
      .fillEllipse(x, y + r * .7, r * 1.4, r * .2)
      .fillRoundedRect(x + r * .36, y + r * .69, r * .18, r * .45, r * .06);
    if (mass >= 1000) g.fillStyle(0xffd166)
      .fillTriangle(x - r * .45, y - r * .79, x, y - r * 1.42, x + r * .45, y - r * .79);
  }

  drawShield(g, { x, y, mass }) {
    g.lineStyle(2, 0x2bb59a, .9).strokeCircle(x, y, radiusFor(mass) + 6);
  }

  readField(field, own, time, dt) {
    if (field.seed !== this.seed) {
      this.seed = field.seed;
      this.pellets = makePellets(field.seed);
      this.pending.clear();
      this.bits = [];
      this.ready = false;
    }
    if (field.bits.some((word, index) => this.bits[index] !== word)) {
      this.bits = field.bits;
      this.drawFood();
    }
    if (!this.ready || this.player.life !== own.life) {
      Object.assign(this.player, own);
      this.ready = true;
      this.dashReadyAt = time + Math.max(0, own.dashReady - Date.now());
      this.pending.clear();
      this.trail.length = 0;
      this.dashUntil = 0;
      this.dashRequested = this.sendDash = this.mouseSteering = false;
      this.drawFood();
    }
    this.player.mass = own.mass;
    this.otherLayer.clear();
    const bots = field.bots ?? [];
    const targets = [
      ...field.players.filter((player) => player !== own && !player.death)
        .map((player) => ({ ...player, key: 'player:' + player.account })),
      ...bots.filter((bot) => !bot.respawnAt)
        .map((bot) => ({ ...bot, key: 'bot:' + bot.id, name: '🤖 봇 ' + (bot.id + 1) })),
    ];
    const visible = new Set();
    for (const target of targets) {
      visible.add(target.key);
      let remote = this.remote.get(target.key);
      if (!remote) {
        const label = this.add.text(target.x, target.y, '', {
          fontFamily: 'system-ui, sans-serif', fontSize: '13px', color: '#15274d',
          fontStyle: 'bold', stroke: '#f4f8ff', strokeThickness: 3,
        }).setOrigin(.5, 0);
        remote = { ...target, label };
        this.remote.set(target.key, remote);
      }
      const blend = 1 - Math.exp(-11 * dt);
      remote.x = Phaser.Math.Linear(remote.x, target.x, blend);
      remote.y = Phaser.Math.Linear(remote.y, target.y, blend);
      remote.mass = target.mass;
      remote.heading = target.heading;
      this.drawSnowball(this.otherLayer, remote, true);
      if (target.shieldUntil > field.elapsed) this.drawShield(this.otherLayer, remote);
      remote.label.setPosition(remote.x, remote.y + radiusFor(remote.mass) + 4)
        .setText((target.name ? target.name + ' · ' : '질량 ') + Math.floor(remote.mass));
    }
    for (const [key, remote] of this.remote) {
      if (visible.has(key)) continue;
      remote.label.destroy();
      this.remote.delete(key);
    }
    const label = '같은 방 ' + field.players.length + '명 · 봇 ' + bots.length;
    if (roomStatus.textContent !== label) roomStatus.textContent = label;
  }

  showDeath(death) {
    if (!death) {
      deathScreen.hidden = true;
      return;
    }
    if (!deathScreen.hidden) return;
    deathCause.textContent = death.killer + '에게 먹혔어요.';
    deathPeak.textContent = Math.floor(death.peak);
    deathRank.textContent = death.rank + '위';
    deathTime.textContent = Math.floor(death.survivedMs / 1000) + '초';
    deathScreen.hidden = false;
    respawnButton.focus({ preventScroll: true });
  }

  async sync(time) {
    if (this.syncing || time < this.nextSync) return;
    this.nextSync = time + 150;
    this.syncing = true;
    const call = network.call;
    const seed = this.seed;
    const { x, y, life } = this.player;
    const pellets = [...this.pending].slice(0, 32);
    const dash = this.sendDash === true;
    this.sendDash = false;
    try {
      const result = await call('syncMove', [{ x, y, dash, pellets, life }]);
      if (call !== network.call || seed !== network.field?.seed || life !== this.player.life || !result?.player) return;
      const correctionX = result.player.x - x;
      const correctionY = result.player.y - y;
      if (Math.hypot(correctionX, correctionY) > 1) {
        Object.assign(this.player, boundPosition(
          this.player.x + correctionX, this.player.y + correctionY, result.player.mass));
      }
      if (dash && !result.dashStarted) this.dashUntil = 0;
      this.dashReadyAt = this.time.now + Math.max(0, result.player.dashReady - Date.now());
      applySnapshot(result.field);
    } catch {
      if (dash) this.dashUntil = 0;
    } finally {
      for (const id of pellets) this.pending.delete(id);
      if (pellets.length) this.drawFood();
      this.syncing = false;
    }
  }

  moveInput() {
    const k = this.keys;
    const x = Number(k.RIGHT.isDown || k.D.isDown) - Number(k.LEFT.isDown || k.A.isDown);
    const y = Number(k.DOWN.isDown || k.S.isDown) - Number(k.UP.isDown || k.W.isDown);
    if (x || y) return { angle: Math.atan2(y, x), strength: 1 };
    const pointer = this.input.activePointer;
    if (pointer.wasTouch ? !pointer.isDown : !this.mouseSteering) return { strength: 0 };
    const point = this.camera.getWorldPoint(pointer.x, pointer.y);
    const dx = point.x - this.player.x;
    const dy = point.y - this.player.y;
    return { angle: Math.atan2(dy, dx), strength: Phaser.Math.Clamp((Math.hypot(dx, dy) - 9) / 100, 0, 1) };
  }

  update(time, delta) {
    if (portraitTouch.matches) {
      this.dashRequested = false;
      Phaser.Input.Keyboard.JustDown(this.keys.SPACE);
      return;
    }
    const field = network.field;
    const own = field?.players.find((entry) => entry.account.toLowerCase() === network.account.toLowerCase());
    resetButton.disabled = !own || Boolean(own.death) || this.syncing;
    respawnButton.disabled = !own || this.syncing;
    if (!own) {
      if (this.ready) {
        this.pending.clear();
        this.dashUntil = 0;
        this.sendDash = false;
        this.otherLayer.clear();
        for (const remote of this.remote.values()) remote.label.destroy();
        this.remote.clear();
        this.ready = false;
      }
      dashButton.disabled = true;
      return;
    }
    const dt = Math.min(delta, 50) / 1000;
    this.readField(field, own, time, dt);
    this.showDeath(own.death);
    const gain = network.combat;
    combatStatus.hidden = !gain || gain.until <= performance.now() || Boolean(own.death);
    if (!combatStatus.hidden) {
      const label = '포식 +' + Math.floor(gain.gained);
      if (combatStatus.textContent !== label) combatStatus.textContent = label;
    }
    if (own.death) {
      this.playerLayer.clear();
      this.trailLayer.clear();
      this.dashRequested = this.sendDash = this.mouseSteering = false;
      this.dashUntil = 0;
      dashButton.disabled = true;
      Phaser.Input.Keyboard.JustDown(this.keys.SPACE);
      if (this.pending.size) {
        this.pending.clear();
        this.drawFood();
      }
      return;
    }
    const p = this.player;
    const move = this.moveInput();
    if (move.strength) p.heading = move.angle;
    const dashRequested = Phaser.Input.Keyboard.JustDown(this.keys.SPACE) || this.dashRequested;
    this.dashRequested = false;
    if (dashRequested && p.mass >= dashMinMass && time >= this.dashReadyAt) {
      this.sendDash = true;
      this.dashAngle = p.heading;
      this.dashUntil = time + dashDuration;
      this.dashReadyAt = time + dashCooldown;
    }
    const dashing = time < this.dashUntil;
    const angle = dashing ? this.dashAngle : p.heading;
    const speed = speedFor(p.mass) * (dashing ? dashMultiplier : move.strength);
    Object.assign(p, boundPosition(p.x + Math.cos(angle) * speed * dt, p.y + Math.sin(angle) * speed * dt, p.mass));

    let collected = false;
    for (let i = 0; i < this.pellets.length; i++) {
      if (isEaten(this.bits, i) || this.pending.has(i)) continue;
      const pellet = this.pellets[i];
      const food = foods[pellet.kind];
      if (Math.hypot(p.x - pellet.x, p.y - pellet.y) <= radiusFor(p.mass) + food.size * .5) {
        this.pending.add(i);
        collected = true;
      }
    }
    if (collected) this.drawFood();
    if (this.sendDash || this.pending.size || Math.hypot(p.x - own.x, p.y - own.y) > .15) void this.sync(time);

    if (dashing && !reducedMotion.matches && time >= this.nextTrail) {
      this.trail.push({ x: p.x, y: p.y, radius: radiusFor(p.mass), time });
      this.nextTrail = time + 36;
    }
    this.trail = this.trail.filter((mark) => time - mark.time < 400);
    this.trailLayer.clear();
    for (const mark of this.trail) {
      this.trailLayer.fillStyle(0xffffff, .55 * (1 - (time - mark.time) / 400))
        .fillCircle(mark.x, mark.y, mark.radius * .83);
    }
    const targetZoom = Phaser.Math.Clamp((startMass / p.mass) ** .14, .45, 1);
    this.camera.setZoom(Phaser.Math.Linear(this.camera.zoom, targetZoom, 1 - Math.exp(-8 * dt)));
    this.camera.centerOn(p.x, p.y);
    this.drawSnowball(this.playerLayer.clear(), p);
    if (own.shieldUntil > field.elapsed) this.drawShield(this.playerLayer, p);
    this.updateHud(time);
  }

  updateHud(time) {
    const mass = Math.floor(this.player.mass);
    const stage = stages.findLast((entry) => mass >= entry.mass) ?? stages[0];
    const next = stages[stages.indexOf(stage) + 1];
    const fillMax = next ? next.mass - stage.mass : 1;
    const fillValue = next ? Math.max(0, mass - stage.mass) : 1;
    if (massLabel.textContent !== String(mass)) massLabel.textContent = mass;
    if (stageLabel.textContent !== stage.name) stageLabel.textContent = stage.name;
    if (growthMeter.max !== fillMax) growthMeter.max = fillMax;
    if (growthMeter.value !== fillValue) growthMeter.value = fillValue;
    const cooling = time < this.dashReadyAt;
    dashButton.disabled = cooling || this.player.mass < dashMinMass;
    const status = time < this.dashUntil ? '대시 중'
      : cooling ? '충전 중' : dashButton.disabled ? '질량 20부터' : '대시 준비';
    if (dashStatus.textContent !== status) dashStatus.textContent = status;
  }
}

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  backgroundColor: '#91b9df',
  scale: { mode: Phaser.Scale.RESIZE },
  scene: Snowfield,
});
