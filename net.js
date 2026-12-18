// Tiny peer-to-peer transport for co-op rooms (PeerJS / WebRTC data channels).
// The room host is authoritative for drones; friends connect straight to the host.
// Only the room code goes through PeerJS's free public signalling server — game data is peer-to-peer.

const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PREFIX = 'rwar-';
export const MAX_PLAYERS = 4;

export const net = {
  mode: 'solo',            // 'solo' | 'host' | 'client'
  isHost: true,
  id: 'solo',
  code: null,
  peer: null,
  conns: new Map(),        // host: peerId -> DataConnection
  hostConn: null,          // client: connection to the host
  onMsg() {}, onJoin() {}, onLeave() {}, onLost() {},
};

function makePeer(id) {
  return new Promise((resolve, reject) => {
    if (!window.Peer) return reject(Object.assign(new Error('multiplayer library failed to load (offline?)'), { type: 'lib' }));
    let done = false;
    const p = id ? new window.Peer(id) : new window.Peer();
    const fin = (fn, v) => { if (!done) { done = true; clearTimeout(tm); fn(v); } };
    const tm = setTimeout(() => fin(reject, Object.assign(new Error('could not reach the matchmaking server'), { type: 'timeout' })), 12000);
    p.on('open', () => fin(resolve, p));
    p.on('error', (e) => { if (!done) fin(reject, e); else console.warn('peer error', e && e.type); });
    p.on('disconnected', () => { try { p.reconnect(); } catch (_) {} });
  });
}

export async function hostRoom() {
  for (let i = 0; i < 6; i++) {
    let code = '';
    for (let k = 0; k < 4; k++) code += ALPH[Math.floor(Math.random() * ALPH.length)];
    let p;
    try { p = await makePeer(PREFIX + code); } catch (e) { if (e && e.type === 'unavailable-id') continue; throw e; }
    net.peer = p; net.mode = 'host'; net.isHost = true; net.id = p.id; net.code = code;
    p.on('connection', (c) => {
      c.on('open', () => {
        if (net.conns.size >= MAX_PLAYERS - 1) { try { c.send({ t: 'full' }); } catch (_) {} setTimeout(() => c.close(), 400); return; }
        net.conns.set(c.peer, c);
        net.onJoin(c.peer);
      });
      c.on('data', (m) => { if (net.conns.get(c.peer) === c) net.onMsg(m, c.peer); });
      const gone = () => { if (net.conns.get(c.peer) === c) { net.conns.delete(c.peer); net.onLeave(c.peer); } };
      c.on('close', gone); c.on('error', gone);
    });
    return code;
  }
  throw new Error('could not reserve a room code, try again');
}

export async function joinRoom(code) {
  code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 4) throw new Error('enter the 4-letter room code');
  const p = await makePeer();
  const conn = await new Promise((resolve, reject) => {
    let done = false;
    const fin = (fn, v) => { if (!done) { done = true; clearTimeout(tm); fn(v); } };
    const c = p.connect(PREFIX + code, { reliable: true });
    const tm = setTimeout(() => fin(reject, new Error('could not connect (different network / strict firewall?)')), 14000);
    p.on('error', (e) => { if (e && e.type === 'peer-unavailable') fin(reject, new Error('room ' + code + ' not found')); });
    c.on('open', () => fin(resolve, c));
    c.on('error', (e) => fin(reject, e));
  });
  net.peer = p; net.mode = 'client'; net.isHost = false; net.id = p.id; net.code = code; net.hostConn = conn;
  conn.on('data', (m) => {
    if (m && m.t === 'full') { net.onLost('room is full'); return; }
    net.onMsg(m, conn.peer);
  });
  const lost = () => { if (net.hostConn === conn) { net.hostConn = null; net.onLost('host left the room'); } };
  conn.on('close', lost); conn.on('error', lost);
  return code;
}

export function sendHost(m) { try { if (net.hostConn && net.hostConn.open) net.hostConn.send(m); } catch (_) {} }
export function sendTo(id, m) { const c = net.conns.get(id); try { if (c && c.open) c.send(m); } catch (_) {} }
export function bcast(m, except) { if (net.mode !== 'host') return; for (const [id, c] of net.conns) if (id !== except) { try { if (c.open) c.send(m); } catch (_) {} } }
