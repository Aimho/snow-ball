import { createElement, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { useGameServer } from '@agent8/gameserver';

export const network = {
  account: '',
  room: null,
  field: null,
  call: null,
};

const status = document.querySelector('#room-status');

export function applySnapshot(field) {
  if (field?.players && (!network.field || field.version >= network.field.version)) {
    network.field = field;
  }
}

function Connection() {
  const { account, connected, rsConnected, currentRoomId, server, joinRoom, connectionStatus } = useGameServer({
    verse: import.meta.env.VITE_AGENT8_VERSE,
  });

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
    return () => {
      unsubscribe();
      network.call = null;
      network.field = null;
      network.room = null;
    };
  }, [account, currentRoomId, rsConnected, server, connectionStatus.phase]);
  return null;
}

createRoot(document.querySelector('#network')).render(createElement(Connection));
