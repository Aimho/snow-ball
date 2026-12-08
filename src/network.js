import { createElement, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { useGameServer } from '@agent8/gameserver';
import { santa, santaSounds } from './santa.js';
import { hearthSounds } from './hearth.js';

export const network = {
  account: '',
  room: null,
  field: null,
  call: null,
  combat: null,
  melts: [],
};

const status = document.querySelector('#room-status');

// Sound hook: nothing plays yet. Audio code can listen for these event names
// (see santaSounds in santa.js) via window.addEventListener('snowball:sound', ...).
export function playSound(name) {
  window.dispatchEvent(new CustomEvent('snowball:sound', { detail: name }));
}

export function applySnapshot(field) {
  if (field?.players && (!network.field || field.seed !== network.field.seed || field.version >= network.field.version)) {
    network.field = field;
  }
}

function Connection() {
  const { account, connected, rsConnected, currentRoomId, server, joinRoom, connectionStatus } = useGameServer();

  useEffect(() => {
    if (!connected || currentRoomId) return;
    let cancelled = false;
    let retry;
    async function match() {
      try {
        const room = await server.remoteFunction('findMatch', [], { target: 'gs' });
        if (!cancelled && typeof room === 'string') await joinRoom(room);
        else if (!cancelled) throw new Error('Room unavailable');
      } catch {
        if (!cancelled) {
          status.textContent = '방에 다시 연결하는 중…';
          retry = setTimeout(match, 1800);
        }
      }
    }
    status.textContent = '같은 방의 플레이어를 찾는 중…';
    void match();
    return () => { cancelled = true; clearTimeout(retry); };
  }, [connected, currentRoomId, server, joinRoom]);

  useEffect(() => {
    if (!rsConnected || !currentRoomId) {
      network.call = null;
      network.field = null;
      network.room = null;
      status.textContent = connectionStatus.phase === 'unavailable'
        ? '서버 연결 실패 · 새로고침해 다시 시도' : '서버에 연결하는 중…';
      return;
    }
    network.account = account;
    network.room = currentRoomId;
    network.call = (name, args = []) => server.remoteFunction(name, args, { target: 'rs' });
    const unsubscribe = server.subscribeRoomState(currentRoomId, (state) => applySnapshot(state?.field));
    const stopCombat = server.onRoomMessage(currentRoomId, 'eaten', (events) => {
      if (!Array.isArray(events)) return;
      const self = 'player:' + account.toLowerCase();
      const gained = events.reduce((sum, event) => sum + (event.eater === self ? event.mass : 0), 0);
      if (gained > 0) network.combat = { gained, until: performance.now() + 1700 };
    });
    const stopSanta = server.onRoomMessage(currentRoomId, 'santa', (events) => {
      if (!Array.isArray(events)) return;
      const self = 'player:' + account.toLowerCase();
      let dropped = false;
      let gained = 0;
      for (const event of events) {
        if (event.type === 'warn') playSound(santaSounds.warn);
        else if (event.type === 'start') playSound(santaSounds.fly);
        else if (event.type === 'end') playSound(santaSounds.end);
        else if (event.type === 'drop') dropped = true;
        else if (event.type === 'pickup' && event.eater === self) gained += santa.giftMass;
      }
      if (dropped) playSound(santaSounds.drop);
      if (gained > 0) {
        playSound(santaSounds.pickup);
        network.combat = { gained, label: '선물 +', until: performance.now() + 1700 };
      }
    });
    const stopHearth = server.onRoomMessage(currentRoomId, 'hearth', (events) => {
      if (!Array.isArray(events)) return;
      const self = 'player:' + account.toLowerCase();
      let lost = 0;
      for (const event of events) {
        if (event.type !== 'melt') continue;
        const mine = event.who === self;
        network.melts.push({ x: event.x, y: event.y, mine, at: performance.now() });
        if (mine) lost += event.lost;
      }
      if (network.melts.length > 24) network.melts.splice(0, network.melts.length - 24);
      if (!network.melts.length) return;
      // sfx_melt hook only; no audio asset ships yet.
      playSound(hearthSounds.melt);
      if (lost > 0) network.combat = { gained: lost, label: '녹음 −', kind: 'melt', until: performance.now() + 1700 };
    });
    return () => {
      unsubscribe();
      stopCombat();
      stopHearth();
      network.melts.length = 0;
      stopSanta();
      network.call = null;
      network.field = null;
      network.room = null;
      network.combat = null;
    };
  }, [account, currentRoomId, rsConnected, server, connectionStatus.phase]);
  return null;
}

createRoot(document.querySelector('#network')).render(createElement(Connection));
