import express from "express";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { Server as IOServer } from "socket.io";
import { NET } from "../../shared/protocol.js";


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);
const io = new IOServer(server);

// ---- Event compatibility helpers (NET constants vs string literals) ----
function onBoth(socket, primary, fallback, handler) {
  const a = primary || fallback;
  socket.on(a, handler);
  if (fallback && fallback !== a) socket.on(fallback, handler);
}
function emitBoth(target, primary, fallback, payload) {
  const a = primary || fallback;
  target.emit(a, payload);
  if (fallback && fallback !== a) target.emit(fallback, payload);
}


const PORT = Number(process.env.PORT || 3000);

// Serve shared + client
const sharedDir = path.resolve(__dirname, "../../shared");
const clientDir = path.resolve(__dirname, "../../client");
app.use("/shared", express.static(sharedDir));
app.use(express.static(clientDir));

// --- Multiplayer state ---
/** @type {Map<string, any>} */
const players = new Map();

// server-chosen seed (authoritative for all clients)
let worldSeed = "default";

// World deltas keyed by "x,y,z" => t
const worldDeltas = new Map();

// Dragons + coins authoritative
const dragons = new Map(); // id => {id,x,y,z,hp, ...}
const coins = new Map();   // id => {id,x,y,z,value}
let nextCoinId = 1;
let nextDragonId = 1;
let dragonsSpawned = false;


function spawnDragons() {
  for (let i=0; i<24; i++) {
    const id = nextDragonId++;

    let vx = Math.random()*2-1;
    let vz = Math.random()*2-1;
    let len = Math.hypot(vx, vz);
    if (len < 0.001) { vx = 1; vz = 0; len = 1; }
    vx /= len; vz /= len;

    dragons.set(id, {
      id,
      x: 40 + Math.random()*(480-80),
      y: 20,
      z: 40 + Math.random()*(480-80),
      hp: 60,
      vx,
      vz,
      lastAttack: 0
    });
  }
}

let last = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  for (const d of dragons.values()) {
    const speed = 3.0;           // try 3–5
    d.x += d.vx * speed * dt;
    d.z += d.vz * speed * dt;

    // bounce in bounds
    if (d.x < 5 || d.x > 475) d.vx *= -1;
    if (d.z < 5 || d.z > 475) d.vz *= -1;

    // chase nearest player if close
    let nearest = null;
    let best = 9999;
    for (const p of players.values()) {
      const dist = Math.hypot(p.x - d.x, p.z - d.z);
      if (dist < best) { best = dist; nearest = p; }
    }
    if (nearest && best < 14) {
      const dx = nearest.x - d.x;
      const dz = nearest.z - d.z;
      const len = Math.hypot(dx,dz)||1;
      d.vx = dx/len; d.vz = dz/len;

      // attack if very close
      if (best < 2.3 && now - d.lastAttack > 1100) {
        d.lastAttack = now;
        nearest.hp = Math.max(0, (nearest.hp ?? 100) - 12);

        // tell that specific player
        const sid = [...players.entries()].find(([sid,pp]) => pp === nearest)?.[0];
        if (sid) io.to(sid).emit(NET.DAMAGE, { amount: 12, hp: nearest.hp, from: "dragon" });
      }
    }
  }

  io.emit(NET.DRAGONS, Array.from(dragons.values()).map(d => ({
    id:d.id, x:d.x, y:d.y, z:d.z, hp:d.hp
  })));
}, 1000/15);

function makePlayerState(id, name = "Player") {
  return {
    id,
    name,
    // pos/rot sent from client
    x: 0, y: 20, z: 0,
    yaw: 0, pitch: 0,
    hp: 100, gold: 0,
    t: Date.now(),
    weapon: 0,
    swordLevel: 1,
  };
}

io.on("connection", (socket) => {
  const id = socket.id;

  onBoth(socket, NET.JOIN, "join", (data = {}) => {
    const name = (data.name || "Player").toString().slice(0, 24);
    const desiredSeed = (data.seed || "").toString().trim();
    if (!worldSeed || worldSeed === "default") {
      if (desiredSeed) worldSeed = desiredSeed;
    }

    const st = makePlayerState(id, name);
    players.set(id, st);
    if (!dragonsSpawned) {
      dragons.clear();
      nextDragonId = 1;
      spawnDragons();
      dragonsSpawned = true;
    }


    emitBoth(socket, NET.WELCOME, "welcome", { id, seed: worldSeed });
    socket.emit(NET.WORLD_DELTAS, Array.from(worldDeltas.entries()).map(([k,t]) => {
      const [x,y,z] = k.split(",").map(Number);
      return { x,y,z,t };
    }));

    // notify everyone (including new join) about seed + full snapshot
    emitBoth(io, NET.SEED, "seed", { seed: worldSeed });
    emitBoth(io, NET.SNAPSHOT, "snapshot", { players: Array.from(players.values()) });
  });

  onBoth(socket, NET.PLAYER_STATE, "player_state", (st) => {
    const p = players.get(id);
    if (!p) return;
    // basic sanitation
    const nx = Number(st?.x), ny = Number(st?.y), nz = Number(st?.z);
    const yaw = Number(st?.yaw), pitch = Number(st?.pitch);
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) return;
    p.x = nx; p.y = ny; p.z = nz;
    p.yaw = Number.isFinite(yaw) ? yaw : 0;
    p.pitch = Number.isFinite(pitch) ? pitch : 0;
    if (Number.isFinite(Number(st?.hp))) p.hp = Math.max(0, Math.min(100, Number(st.hp)));
    if (Number.isFinite(Number(st?.gold))) p.gold = Math.max(0, Math.floor(Number(st.gold)));
    if (Number.isFinite(Number(st?.weapon))) p.weapon = Number(st.weapon);
    if (Number.isFinite(Number(st?.swordLevel))) p.swordLevel = Math.max(1, Math.floor(Number(st.swordLevel)));

    p.t = Date.now();
  });

  onBoth(socket, NET.SET_SEED, "set_seed", (data = {}) => {
    const s = (data.seed || "").toString().trim();
    if (!s) return;
    // For now: any client can change seed; later you can add "host" logic.
    worldSeed = s;
    emitBoth(io, NET.SEED, "seed", { seed: worldSeed });
  });
  
  socket.on(NET.BLOCK_SET, (m) => {
    const p = players.get(socket.id);
    if (!p || !m) return;
  
    const x = m.x|0, y = m.y|0, z = m.z|0;
    const t = m.t|0;
  
    // bounds (match your client world size)
    if (x<0 || x>=480 || y<0 || y>=48 || z<0 || z>=480) return;
  
    // basic reach check from player head position (server stores p.x,p.y,p.z as head)
    const dx = x + 0.5 - p.x;
    const dy = y + 0.5 - p.y;
    const dz = z + 0.5 - p.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > 6.5) return;
  
    // record delta (t=0 means "back to air", you can also delete it)
    const key = `${x},${y},${z}`;
    if (t === 0) worldDeltas.set(key, 0);
    else worldDeltas.set(key, t);
  
    io.emit(NET.BLOCK_SET, { x,y,z,t });
  });

  onBoth(socket, NET.SHOOT, "shoot", (data = {}) => {
    const shooter = players.get(socket.id);
    if (!shooter) return;
  
    const origin = data.origin;
    const dir = data.dir;
    if (!origin || !dir) return;
  
    // Broadcast projectile visuals to everyone except shooter
    emitBoth(socket.broadcast, NET.SHOOT, "shoot", {
      from: socket.id,
      kind: data.kind,
      origin,
      dir
    });
  
    // ---- SIMPLE PLAYER HIT DETECTION ----
    const maxDist = 45;
    const radius = 0.6;
    const damage = data.kind === "bolt" ? 16 : 18;
  
    let dx = dir.x, dy = dir.y, dz = dir.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    dx/=len; dy/=len; dz/=len;
  
    for (const [id, p] of players.entries()) {
      if (id === socket.id) continue;
  
      const vx = p.x - origin.x;
      const vy = p.y - origin.y;
      const vz = p.z - origin.z;
  
      const t = vx*dx + vy*dy + vz*dz;
      if (t < 0 || t > maxDist) continue;
  
      const cx = origin.x + dx*t;
      const cy = origin.y + dy*t;
      const cz = origin.z + dz*t;
  
      const dist = Math.hypot(p.x - cx, p.y - cy, p.z - cz);
  
      if (dist < radius) {
        p.hp = Math.max(0, p.hp - damage);
  
        emitBoth(io.to(id), NET.DAMAGE, "damage", {
          amount: damage,
          hp: p.hp
        });
  
        break;
      }
    }
  });
  
  socket.on("disconnect", () => {
    players.delete(id);
    emitBoth(io, NET.SNAPSHOT, "snapshot", { players: Array.from(players.values()) });
  });
});

// Broadcast snapshots at fixed rate (smooth remote rendering)
setInterval(() => {
  emitBoth(io, NET.SNAPSHOT, "snapshot", { players: Array.from(players.values()) });
}, 100);

server.listen(PORT, () => {
  console.log(`WebCraft MP+RPG server running on http://localhost:${PORT}`);
});
