import * as THREE from "three";
import { NET } from "/shared/protocol.js";

/* global io */

// =============== UI ===============
const msg = document.getElementById("msg");
const overlay = document.getElementById("overlay");
const nameInput = document.getElementById("name");
const seedInput = document.getElementById("seed");
const joinBtn = document.getElementById("join");

const seedRow = document.getElementById("seedRow");
const seed2Input = document.getElementById("seed2");
const regenBtn  = document.getElementById("regen");
const playBtn   = document.getElementById("play");
const statsEl   = document.getElementById("stats");

const shopEl = document.getElementById("shop");
const shopTextEl = document.getElementById("shopText");
const buyUpgradeBtn = document.getElementById("buySword");
const acceptQuestBtn = document.getElementById("acceptQuest");
const claimQuestBtn = document.getElementById("claimQuest");
const closeShopBtn = document.getElementById("closeShop");

function setMsg(t) { msg.textContent = t || ""; }

// =============== World config (from WebCraft RPG Big) ===============
const WORLD_W = 480;
const WORLD_H = 48;
const WORLD_D = 480;

const CHUNK = 16;
const CHUNKS_X = Math.ceil(WORLD_W / CHUNK);
const CHUNKS_Z = Math.ceil(WORLD_D / CHUNK);

const SEA_LEVEL = 13;

const BLOCK = { AIR:0, GRASS:1, DIRT:2, STONE:3, SAND:4, SNOW:5, WATER:6 };

// =============== RPG config ===============
const WEAPON = { AXE:0, PICKAXE:1, SWORD:2, BOW:3, STAFF:4 };
const WEAPON_LIST = [WEAPON.AXE, WEAPON.PICKAXE, WEAPON.SWORD, WEAPON.BOW, WEAPON.STAFF];

const netDragons = new Map(); // id -> {mesh, tx,ty,tz,hp,last}
const dragonCount = 24;
const coinSpinSpeed = 3.5;


// =============== Three.js ===============
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x87ceeb, 35, 240);

const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.1, 900);
camera.position.set(WORLD_W / 2, 26, WORLD_D / 2);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x87ceeb, 1);
document.body.appendChild(renderer.domElement);

renderer.domElement.addEventListener("mousedown", async () => {
  if (!gameStarted) return;
  if (shopEl.style.display === "grid") return;
  if (document.pointerLockElement === renderer.domElement) return;

  try {
    await renderer.domElement.requestPointerLock();
  } catch (e) {
    console.warn("Pointer lock failed:", e);
  }
});

const sun = new THREE.DirectionalLight(0xffffff, 1.0);
sun.position.set(220, 260, 140);
scene.add(sun);
scene.add(new THREE.AmbientLight(0xffffff, 0.35));

// =============== Pointer lock ===============
let isLocked = false;
let gameStarted = false;
let suppressOverlayOnce = false;

let yaw = 0, pitch = 0;

playBtn.addEventListener("click", async () => {
  try {
    await renderer.domElement.requestPointerLock();
    setMsg("");
  } catch (e) {
    setMsg("Pointer lock failed. Click the page first, then Play.");
    console.error(e);
  }
});

document.addEventListener("pointerlockchange", () => {
  isLocked = (document.pointerLockElement === renderer.domElement);

  if (isLocked) {
    overlay.style.display = "none";
    return;
  }

  if (suppressOverlayOnce) {
    suppressOverlayOnce = false;
    overlay.style.display = "none";
    return;
  }

  if (shopEl.style.display === "grid") {
    overlay.style.display = "none";
    return;
  }

  // Never show a pause menu; just keep rendering.
  // (Pointer lock may still drop on alt-tab, but the game won't dim.)
  overlay.style.display = gameStarted ? "none" : "grid";
  seedRow.style.display = "none";
  playBtn.style.display = gameStarted ? "inline-block" : "none";
  setMsg(gameStarted ? "" : "Join the server first.");
});

document.addEventListener("mousemove", (e) => {
  if (!isLocked) return;
  const sens = 0.0022;
  yaw   -= e.movementX * sens;
  pitch -= e.movementY * sens;
  const lim = Math.PI / 2 - 0.01;
  pitch = Math.max(-lim, Math.min(lim, pitch));
});

const keys = new Set();
addEventListener("keydown", (e) => keys.add(e.code));
addEventListener("keyup", (e) => keys.delete(e.code));

// =============== Player (local) ===============
const player = {
  pos: camera.position.clone(),
  vel: new THREE.Vector3(),
  onGround: false,
  height: 1.7,
  radius: 0.35,
  spawn: new THREE.Vector3(WORLD_W/2 + 0.5, 30, WORLD_D/2 + 0.5),
  dead: false,
  respawnAt: 0,
};

const rpg = {
  weaponIndex: 0,
  gold: 0,
  hpMax: 100,
  hp: 100,
  swordLevel: 1,

  lastMeleeAt: 0,
  meleeCooldown: 0.25,
  lastShotAt: 0,
  shotCooldown: 0.35,

  swordDamageBase: 10,
  staffDamage: 12,
  arrowDamage: 18,
  meleeRange: 2.35,
};

const quest = {
  active: false,
  completed: false,
  kills: 0,
  needed: 5,
  reward: 120,
};

function currentWeapon() { return WEAPON_LIST[rpg.weaponIndex]; }
function weaponName(w) {
  switch (w) {
    case WEAPON.AXE: return "Axe";
    case WEAPON.PICKAXE: return "Pickaxe";
    case WEAPON.SWORD: return "Sword";
    case WEAPON.BOW: return "Bow";
    case WEAPON.STAFF: return "Staff";
  }
  return "???";
}
function swordDamage() { return Math.floor(rpg.swordDamageBase + (rpg.swordLevel - 1) * 6); }
function upgradeCost() { return 30 + (rpg.swordLevel - 1) * 45; }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function updateHUD(extra="") {
  const w = currentWeapon();
  const hpPct = Math.round((rpg.hp / rpg.hpMax) * 100);
  const qLine = quest.active
    ? (quest.completed ? `Quest: <b>Complete!</b> (Claim ${quest.reward})` : `Quest: Kill ${quest.needed} dragons (${quest.kills}/${quest.needed})`)
    : `Quest: <span style="opacity:.85;">not accepted</span>`;
  statsEl.innerHTML =
    `HP: <b>${rpg.hp}</b>/${rpg.hpMax} (${hpPct}%) • Gold: <b>${rpg.gold}</b> • Weapon: <b>${weaponName(w)}</b> • Sword Lv: <b>${rpg.swordLevel}</b> (DMG ${swordDamage()})<br>` +
    `${qLine}` +
    (extra ? `<br>${extra}` : "");
}

function takeDamage(amount, reason="") {
  if (player.dead) return;
  rpg.hp = clamp(rpg.hp - amount, 0, rpg.hpMax);
  updateHUD(reason ? `You take ${amount} dmg (${reason}).` : `You take ${amount} dmg.`);
  if (rpg.hp <= 0) dieAndRespawn();
}

function dieAndRespawn() {
  player.dead = true;
  player.respawnAt = performance.now() + 1800;
  updateHUD("You died... respawning soon.");
  if (document.pointerLockElement) document.exitPointerLock();
  overlay.style.display = "grid";
  setMsg("You died. Respawning...");
}

function respawnNow() {
  player.dead = false;
  rpg.hp = rpg.hpMax;
  player.pos.copy(player.spawn);
  camera.position.copy(player.pos);
  updateHUD("Respawned!");
  setMsg("Respawned. Click Play.");
}

// Weapon cycling
addEventListener("wheel", () => {
  if (!isLocked) return;
  rpg.weaponIndex = (rpg.weaponIndex + 1) % WEAPON_LIST.length;
  setWeaponVisible();
  updateHUD();
}, { passive: true });

// =============== World storage ===============
const world = new Uint8Array(WORLD_W * WORLD_H * WORLD_D);
const idx = (x, y, z) => x + WORLD_W * (z + WORLD_D * y);
const inBounds = (x, y, z) =>
  x >= 0 && x < WORLD_W && y >= 0 && y < WORLD_H && z >= 0 && z < WORLD_D;

function getBlock(x, y, z) {
  if (!inBounds(x, y, z)) return BLOCK.AIR;
  return world[idx(x, y, z)];
}
function setBlock(x, y, z, t) {
  if (!inBounds(x, y, z)) return;
  world[idx(x, y, z)] = t;
}

// =============== Seeded noise (from previous WebCraft) ===============
function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function mulberry32(a) {
  return function () {
    let t = (a += 0x6D2B79F5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function smoothstep(t) { return t * t * (3 - 2 * t); }
function lerp(a, b, t) { return a + (b - a) * t; }

function makeNoise2D(seedInt) {
  const rand = mulberry32(seedInt);
  const table = new Float32Array(4096);
  for (let i = 0; i < table.length; i++) table[i] = rand();

  function randGrid(ix, iz) {
    let h = ix * 374761393 + iz * 668265263 + seedInt * 1442695041;
    h = (h ^ (h >>> 13)) >>> 0;
    return table[h % table.length];
  }
  return function noise(x, z) {
    const x0 = Math.floor(x), z0 = Math.floor(z);
    const x1 = x0 + 1, z1 = z0 + 1;
    const sx = smoothstep(x - x0);
    const sz = smoothstep(z - z0);

    const n00 = randGrid(x0, z0);
    const n10 = randGrid(x1, z0);
    const n01 = randGrid(x0, z1);
    const n11 = randGrid(x1, z1);

    const ix0 = lerp(n00, n10, sx);
    const ix1 = lerp(n01, n11, sx);
    return lerp(ix0, ix1, sz);
  };
}
function fbm2(noise, x, z, octaves = 5, lacunarity = 2.0, gain = 0.5) {
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise(x * freq, z * freq);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

let currentSeedStr = "default";
let currentSeedInt = hashSeed(currentSeedStr);
let noiseA = makeNoise2D(currentSeedInt);
let noiseB = makeNoise2D(currentSeedInt ^ 0x9E3779B9);

function biomeAt(x, z) {
  const m = fbm2(noiseA, x * 0.015, z * 0.015, 4);
  const t = fbm2(noiseB, x * 0.013, z * 0.013, 4);
  if (t < 0.33) return "snow";
  if (m < 0.30) return "desert";
  if (m > 0.65) return "forest";
  return "plains";
}

function heightAtSeeded(x, z) {
  const h1 = fbm2(noiseA, x * 0.010, z * 0.010, 5);
  const h2 = fbm2(noiseB, x * 0.032, z * 0.032, 3);
  return Math.floor(10 + h1 * 16 + h2 * 5);
}

// =============== Chunk meshing (exposed faces) ===============
const faces = [
  { dir: [ 1, 0, 0], corners: [[1,0,0],[1,1,0],[1,1,1],[1,0,1]] },
  { dir: [-1, 0, 0], corners: [[0,0,1],[0,1,1],[0,1,0],[0,0,0]] },
  { dir: [ 0, 1, 0], corners: [[0,1,1],[1,1,1],[1,1,0],[0,1,0]] },
  { dir: [ 0,-1, 0], corners: [[0,0,0],[1,0,0],[1,0,1],[0,0,1]] },
  { dir: [ 0, 0, 1], corners: [[1,0,1],[1,1,1],[0,1,1],[0,0,1]] },
  { dir: [ 0, 0,-1], corners: [[0,0,0],[0,1,0],[1,1,0],[1,0,0]] },
];

function colorFor(t) {
  switch (t) {
    case BLOCK.GRASS: return new THREE.Color(0x4caf50);
    case BLOCK.DIRT:  return new THREE.Color(0x8d6e63);
    case BLOCK.STONE: return new THREE.Color(0x9e9e9e);
    case BLOCK.SAND:  return new THREE.Color(0xE2C27A);
    case BLOCK.SNOW:  return new THREE.Color(0xF5F7FF);
    case BLOCK.WATER: return new THREE.Color(0x2E6BE6);
    default:          return new THREE.Color(0xffffff);
  }
}

const chunkMeshes = new Array(CHUNKS_X * CHUNKS_Z).fill(null);
const chunkDirty = new Uint8Array(CHUNKS_X * CHUNKS_Z);
const worldMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.0 });

function chunkIndex(cx, cz) { return cx + CHUNKS_X * cz; }
function markChunkDirty(cx, cz) {
  if (cx < 0 || cz < 0 || cx >= CHUNKS_X || cz >= CHUNKS_Z) return;
  chunkDirty[chunkIndex(cx, cz)] = 1;
}
function markDirtyAroundBlock(x, z) {
  const cx = Math.floor(x / CHUNK);
  const cz = Math.floor(z / CHUNK);
  markChunkDirty(cx, cz);
  if (x % CHUNK === 0) markChunkDirty(cx - 1, cz);
  if (x % CHUNK === CHUNK - 1) markChunkDirty(cx + 1, cz);
  if (z % CHUNK === 0) markChunkDirty(cx, cz - 1);
  if (z % CHUNK === CHUNK - 1) markChunkDirty(cx, cz + 1);
}

function rebuildChunk(cx, cz) {
  const i = chunkIndex(cx, cz);

  if (chunkMeshes[i]) {
    scene.remove(chunkMeshes[i]);
    chunkMeshes[i].geometry.dispose();
    chunkMeshes[i] = null;
  }

  const x0 = cx * CHUNK;
  const z0 = cz * CHUNK;
  const x1 = Math.min(x0 + CHUNK, WORLD_W);
  const z1 = Math.min(z0 + CHUNK, WORLD_D);

  const positions = [];
  const normals = [];
  const colors = [];
  const indices = [];
  let vertCount = 0;

  for (let x = x0; x < x1; x++) {
    for (let y = 0; y < WORLD_H; y++) {
      for (let z = z0; z < z1; z++) {
        const t = getBlock(x, y, z);
        if (t === BLOCK.AIR) continue;

        const col = colorFor(t);

        for (const f of faces) {
          const nx = x + f.dir[0];
          const ny = y + f.dir[1];
          const nz = z + f.dir[2];
          if (getBlock(nx, ny, nz) !== BLOCK.AIR) continue;

          const normal = new THREE.Vector3(...f.dir);

          for (const c of f.corners) {
            positions.push(x + c[0], y + c[1], z + c[2]);
            normals.push(normal.x, normal.y, normal.z);
            colors.push(col.r, col.g, col.b);
          }

          indices.push(
            vertCount + 0, vertCount + 1, vertCount + 2,
            vertCount + 0, vertCount + 2, vertCount + 3
          );
          vertCount += 4;
        }
      }
    }
  }

  if (positions.length === 0) {
    chunkDirty[i] = 0;
    return;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geom.setIndex(indices);
  geom.computeBoundingSphere();

  const mesh = new THREE.Mesh(geom, worldMat);
  chunkMeshes[i] = mesh;
  scene.add(mesh);
  chunkDirty[i] = 0;
}

function rebuildSomeDirtyChunks(limit = 3) {
  let built = 0;
  for (let cz = 0; cz < CHUNKS_Z; cz++) {
    for (let cx = 0; cx < CHUNKS_X; cx++) {
      if (built >= limit) return;
      const i = chunkIndex(cx, cz);
      if (chunkDirty[i]) { rebuildChunk(cx, cz); built++; }
    }
  }
}

// =============== World generation ===============
function generateWorld(seedStr) {
  currentSeedStr = seedStr || "default";
  currentSeedInt = hashSeed(currentSeedStr);
  noiseA = makeNoise2D(currentSeedInt);
  noiseB = makeNoise2D(currentSeedInt ^ 0x9E3779B9);

  world.fill(BLOCK.AIR);

  for (let x = 0; x < WORLD_W; x++) {
    for (let z = 0; z < WORLD_D; z++) {
      const biome = biomeAt(x, z);
      const h = Math.min(WORLD_H - 2, heightAtSeeded(x, z));

      for (let y = 0; y < WORLD_H; y++) {
        if (y > h) {
          if (y <= SEA_LEVEL) setBlock(x, y, z, BLOCK.WATER);
          continue;
        }

        if (y < h - 5) { setBlock(x, y, z, BLOCK.STONE); continue; }

        if (biome === "desert") {
          setBlock(x, y, z, BLOCK.SAND);
        } else if (biome === "snow") {
          setBlock(x, y, z, (y === h) ? BLOCK.SNOW : BLOCK.DIRT);
        } else {
          setBlock(x, y, z, (y === h) ? BLOCK.GRASS : BLOCK.DIRT);
        }
      }
    }
  }

  chunkDirty.fill(1);
}

// =============== Collision ===============
function aabbIntersects(ax0, ay0, az0, ax1, ay1, az1, bx0, by0, bz0, bx1, by1, bz1) {
  return ax0 < bx1 && ax1 > bx0 && ay0 < by1 && ay1 > by0 && az0 < bz1 && az1 > bz0;
}


function playerAABBAt(pos) {
  return {
    minX: pos.x - player.radius, maxX: pos.x + player.radius,
    minY: pos.y - player.height, maxY: pos.y,
    minZ: pos.z - player.radius, maxZ: pos.z + player.radius,
  };
}
function blockAABB(x, y, z) {
  return { minX:x, maxX:x+1, minY:y, maxY:y+1, minZ:z, maxZ:z+1 };
}
function aabbOverlap(a, b) {
  return (
    a.minX < b.maxX && a.maxX > b.minX &&
    a.minY < b.maxY && a.maxY > b.minY &&
    a.minZ < b.maxZ && a.maxZ > b.minZ
  );
}
function wouldPlaceIntersectPlayer(x, y, z) {
  return aabbOverlap(playerAABBAt(player.pos), blockAABB(x, y, z));
}

function collidesAt(pos) {
  const ax0 = pos.x - player.radius;
  const ax1 = pos.x + player.radius;
  const ay0 = pos.y - player.height;
  const ay1 = pos.y;
  const az0 = pos.z - player.radius;
  const az1 = pos.z + player.radius;

  const minX = Math.floor(ax0) - 1, maxX = Math.floor(ax1) + 1;
  const minY = Math.floor(ay0) - 1, maxY = Math.floor(ay1) + 1;
  const minZ = Math.floor(az0) - 1, maxZ = Math.floor(az1) + 1;

  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        const b = getBlock(x, y, z);
        if (b === BLOCK.AIR || b === BLOCK.WATER) continue;
        if (aabbIntersects(ax0, ay0, az0, ax1, ay1, az1, x, y, z, x+1, y+1, z+1)) return true;
      }
    }
  }
  return false;
}

// =============== Raycast against chunk meshes ===============
const raycaster = new THREE.Raycaster();
const mouseNDC = new THREE.Vector2(0, 0);

function getLookHit(maxDist = 6) {
  raycaster.setFromCamera(mouseNDC, camera);
  raycaster.far = maxDist;
  const objs = [];
  for (const m of chunkMeshes) if (m) objs.push(m);
  const hits = objs.length ? raycaster.intersectObjects(objs, false) : [];
  return hits[0] || null;
}
function worldPosToBlock(p) {
  return { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) };
}

// =============== Helpers ===============
function groundYAt(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  if (ix < 0 || ix >= WORLD_W || iz < 0 || iz >= WORLD_D) return SEA_LEVEL + 3;
  for (let y = WORLD_H - 1; y >= 0; y--) {
    const b = getBlock(ix, y, iz);
    if (b !== BLOCK.AIR && b !== BLOCK.WATER) return y + 1;
  }
  return SEA_LEVEL + 3;
}

function lookDir3D() {
  const d = new THREE.Vector3();
  camera.getWorldDirection(d);
  return d.normalize();
}
function lookDirFlat() {
  const d = new THREE.Vector3();
  camera.getWorldDirection(d);
  d.y = 0;
  return d.normalize();
}

// =============== Weapon models ===============
const weaponGroup = new THREE.Group();
camera.add(weaponGroup);
scene.add(camera);

function matColor(hex) { return new THREE.MeshStandardMaterial({ color: hex, roughness: 0.85, metalness: 0.08 }); }

function buildSword() {
  const g = new THREE.Group();
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.58, 0.02), matColor(0xD7DBE0));
  blade.position.set(0.18, -0.18, -0.55);
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.03, 0.06), matColor(0xB08D57));
  guard.position.set(0.18, -0.46, -0.55);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.05), matColor(0x3B2A1F));
  grip.position.set(0.18, -0.55, -0.55);
  const pommel = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, 0.07), matColor(0xB08D57));
  pommel.position.set(0.18, -0.64, -0.55);
  g.add(blade, guard, grip, pommel);
  g.rotation.set(0.1, -0.3, 0.1);
  g.position.set(0.20, -0.12, -0.25);
  return g;
}

function buildAxe() {
  const g = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.55, 0.05), matColor(0x6D4C41));
  handle.position.set(0.22, -0.38, -0.55);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.04), matColor(0xC0C6CE));
  head.position.set(0.22, -0.13, -0.55);
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 0.03), matColor(0xD7DBE0));
  blade.position.set(0.33, -0.13, -0.55);
  g.add(handle, head, blade);
  g.rotation.set(0.2, -0.2, 0.2);
  g.position.set(0.18, -0.10, -0.20);
  return g;
}

function buildPickaxe() {
  const g = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.60, 0.05), matColor(0x6D4C41));
  handle.position.set(0.22, -0.40, -0.55);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, 0.05), matColor(0x9DA7B1));
  head.position.set(0.22, -0.10, -0.55);
  const tipL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, 0.05), matColor(0xC0C6CE));
  tipL.position.set(0.02, -0.10, -0.55);
  const tipR = tipL.clone();
  tipR.position.x = 0.42;
  g.add(handle, head, tipL, tipR);
  g.rotation.set(0.25, -0.2, 0.15);
  g.position.set(0.18, -0.10, -0.20);
  return g;
}

function buildBow() {
  const g = new THREE.Group();
  const wood = matColor(0x7A4A2A);
  const stringMat = matColor(0xE6E6E6);
  const limb1 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.50, 0.05), wood);
  limb1.position.set(0.18, -0.30, -0.55);
  limb1.rotation.z = 0.35;
  const limb2 = limb1.clone();
  limb2.rotation.z = -0.35;
  limb2.position.y = -0.10;
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 0.06), wood);
  grip.position.set(0.18, -0.26, -0.55);
  const string = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.58, 0.01), stringMat);
  string.position.set(0.12, -0.26, -0.55);
  g.add(limb1, limb2, grip, string);
  g.rotation.set(0.05, -0.4, 0.0);
  g.position.set(0.20, -0.10, -0.25);
  return g;
}

function buildStaff() {
  const g = new THREE.Group();
  const stick = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.68, 0.05), matColor(0x5D4037));
  stick.position.set(0.22, -0.42, -0.55);
  const gem = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.12), matColor(0x7C4DFF));
  gem.position.set(0.22, -0.06, -0.55);
  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.05, 0.10), matColor(0xB08D57));
  cap.position.set(0.22, -0.14, -0.55);
  g.add(stick, cap, gem);
  g.rotation.set(0.08, -0.25, 0.05);
  g.position.set(0.20, -0.12, -0.25);
  return g;
}

const weaponModels = new Map([
  [WEAPON.AXE, buildAxe()],
  [WEAPON.PICKAXE, buildPickaxe()],
  [WEAPON.SWORD, buildSword()],
  [WEAPON.BOW, buildBow()],
  [WEAPON.STAFF, buildStaff()],
]);
for (const m of weaponModels.values()) weaponGroup.add(m);

function setWeaponVisible() {
  const w = currentWeapon();
  for (const [k, m] of weaponModels.entries()) m.visible = (k === w);
}
setWeaponVisible();

// =============== Entities: Merchant + Dragons + Coins + Projectiles ===============
let merchant = null;
const dragons = [];
const coins = [];
const projectiles = [];

function makeDragonModel() {
  const g = new THREE.Group();
  const bodyMat = matColor(0xC62828);
  const darkMat = matColor(0x7F1D1D);
  const wingMat = matColor(0x9B1C1C);
  const boneMat = matColor(0xE6E6E6);

  const body = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.9, 2.2), bodyMat);
  body.position.set(0, 0.55, 0);

  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.6, 0.8), bodyMat);
  neck.position.set(0, 0.85, 1.25);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.6, 1.0), darkMat);
  head.position.set(0, 0.95, 1.95);

  const snout = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.35, 0.6), darkMat);
  snout.position.set(0, 0.85, 2.25);

  const hornL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.25, 0.12), boneMat);
  hornL.position.set(-0.3, 1.25, 1.75);
  hornL.rotation.x = -0.4;

  const hornR = hornL.clone();
  hornR.position.x = 0.3;

  const tail1 = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.5, 0.9), bodyMat);
  tail1.position.set(0, 0.55, -1.55);

  const tail2 = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.4, 0.8), darkMat);
  tail2.position.set(0, 0.55, -2.25);

  const wingL = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.08, 1.2), wingMat);
  wingL.position.set(-1.2, 0.95, 0.2);
  wingL.rotation.z = 0.45;

  const wingR = wingL.clone();
  wingR.position.x = 1.2;
  wingR.rotation.z = -0.45;

  const legGeom = new THREE.BoxGeometry(0.25, 0.55, 0.25);
  const leg1 = new THREE.Mesh(legGeom, darkMat); leg1.position.set(-0.55, 0.25,  0.7);
  const leg2 = new THREE.Mesh(legGeom, darkMat); leg2.position.set( 0.55, 0.25,  0.7);
  const leg3 = new THREE.Mesh(legGeom, darkMat); leg3.position.set(-0.55, 0.25, -0.7);
  const leg4 = new THREE.Mesh(legGeom, darkMat); leg4.position.set( 0.55, 0.25, -0.7);

  g.add(body, neck, head, snout, hornL, hornR, tail1, tail2, wingL, wingR, leg1, leg2, leg3, leg4);
  g.scale.set(0.9, 0.9, 0.9);
  
  // Compute how far the lowest vertex is below the group's origin
  const box = new THREE.Box3().setFromObject(g);
  g.userData.feetOffset = -box.min.y;  // how much to lift so feet sit on ground
  return g;
}

function makeMerchantModel() {
  const g = new THREE.Group();
  const robeMat = matColor(0xF1E2C8);
  const sashMat = matColor(0x8D6E63);
  const scarfMat = matColor(0xFFFFFF);
  const bandMat  = matColor(0x263238);
  const skinMat  = matColor(0xC68642);
  const clothMat = matColor(0xD84315);

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.5, 0.7), robeMat);
  body.position.set(0, 0.75, 0);

  const sash = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.18, 0.72), sashMat);
  sash.position.set(0, 0.55, 0);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.55, 0.55), skinMat);
  head.position.set(0, 1.55, 0);

  const scarf = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.35, 0.7), scarfMat);
  scarf.position.set(0, 1.75, 0);

  const band = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.12, 0.72), bandMat);
  band.position.set(0, 1.86, 0);

  const stall = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.5, 0.12), clothMat);
  stall.position.set(0, 0.35, 0.42);

  g.add(body, sash, head, scarf, band, stall);
  return g;
}

function spawnMerchant() {
  if (merchant) scene.remove(merchant.model);
  const model = makeMerchantModel();
  const x = WORLD_W / 2 + 6;
  const z = WORLD_D / 2 + 6;
  const y = groundYAt(x, z);
  model.position.set(Math.floor(x)+0.5, y, Math.floor(z)+0.5);
  scene.add(model);
  merchant = { model, radius: 3.0 };
}

function spawnDragons() {
  for (const d of dragons) scene.remove(d.model);
  dragons.length = 0;

  const rand = mulberry32(currentSeedInt ^ 0xBADC0FFE);
  for (let i = 0; i < dragonCount; i++) {
    const model = makeDragonModel();
    const x = 30 + rand() * (WORLD_W - 60);
    const z = 30 + rand() * (WORLD_D - 60);
    const y = groundYAt(x, z);
    model.position.set(Math.floor(x)+0.5, y, Math.floor(z)+0.5);
    scene.add(model);

    dragons.push({
      model,
      hp: 60,
      maxHp: 60,
      speed: 1.2,
      dir: new THREE.Vector3(rand()*2-1, 0, rand()*2-1).normalize(),
      wanderT: rand()*4,
      flap: rand()*10,
      chaseRadius: 14,
      attackRadius: 2.2,
      lastAttackAt: 0,
      attackCooldown: 1.1,
      attackDamage: 12,
    });
  }
}

function spawnCoin(pos, value=1) {
  const geom = new THREE.CylinderGeometry(0.18, 0.18, 0.06, 14);
  const mat = new THREE.MeshStandardMaterial({ color: 0xFFD54F, roughness: 0.5, metalness: 0.7 });
  const mesh = new THREE.Mesh(geom, mat);

  const gx = pos.x, gz = pos.z;
  const gy = groundYAt(gx, gz);
  const y = gy + 0.35;

  mesh.position.set(gx, y, gz);
  scene.add(mesh);

  coins.push({
    mesh, value,
    bornAt: performance.now(),
    ttl: 45000,
    baseY: y,
    bobPhase: Math.random() * Math.PI * 2
  });
}

function spawnCoinBurst(center, minCount, maxCount, valueEach=1) {
  const count = Math.floor(minCount + Math.random() * (maxCount - minCount + 1));
  for (let i = 0; i < count; i++) {
    const p = center.clone();
    p.x += (Math.random()*2-1) * 0.9;
    p.z += (Math.random()*2-1) * 0.9;
    spawnCoin(p, valueEach);
  }
}

function spawnProjectile(kind, origin, dir) {
  const isArrow = (kind === "arrow");
  const geom = isArrow ? new THREE.BoxGeometry(0.05, 0.05, 0.55) : new THREE.BoxGeometry(0.14, 0.14, 0.14);

  const mat = new THREE.MeshStandardMaterial({
    color: isArrow ? 0xC0C6CE : 0x7C4DFF,
    roughness: 0.5,
    metalness: isArrow ? 0.2 : 0.1,
    emissive: isArrow ? 0x000000 : 0x2A136A,
    emissiveIntensity: isArrow ? 0 : 0.8,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.position.copy(origin);
  mesh.position.y -= 0.15;

  if (isArrow) {
    mesh.up.set(0, 1, 0);
    mesh.lookAt(origin.clone().add(dir));
  }

  scene.add(mesh);

  projectiles.push({
    kind, mesh,
    vel: dir.clone().multiplyScalar(isArrow ? 28 : 18),
    gravity: isArrow ? 18 : 0,
    bornAt: performance.now(),
    ttl: 2200,
    damage: isArrow ? rpg.arrowDamage : rpg.staffDamage,
  });
}

// =============== Combat / mining ===============
function tryMelee(nowSec) {
  if (player.dead) return;
  if (nowSec - rpg.lastMeleeAt < rpg.meleeCooldown) return;
  rpg.lastMeleeAt = nowSec;

  const w = currentWeapon();
  const origin = player.pos.clone();
  const fwd = lookDirFlat();

  if (w === WEAPON.SWORD) {
    let hitAny = false;
    for (let i = dragons.length - 1; i >= 0; i--) {
      const d = dragons[i];
      const to = d.model.position.clone().sub(origin);
      const dist = to.length();
      if (dist > rpg.meleeRange) continue;

      to.y = 0;
      const dir = to.normalize();
      const dot = fwd.dot(dir);
      if (dot < 0.55) continue;

      hitAny = true;
      d.hp -= swordDamage();
      d.model.position.addScaledVector(dir, 0.18);
      spawnCoin(d.model.position, 1);

      if (d.hp <= 0) {
        handleDragonKilled(d);
        dragons.splice(i, 1);
      }
    }
    updateHUD(hitAny ? `Sword hit! (-${swordDamage()} HP)` : "Sword swing... miss.");
    return;
  }

  if (w === WEAPON.AXE || w === WEAPON.PICKAXE) {
    const hit = getLookHit();
    if (!hit || !hit.face) return;
    const n = hit.face.normal.clone();
    const p = hit.point.clone().addScaledVector(n, -0.01);
    const b = worldPosToBlock(p);
    const cur = getBlock(b.x, b.y, b.z);

    if (cur !== BLOCK.AIR) {
      if (cur === BLOCK.WATER) return;
      emitBoth(NET.BLOCK_SET, "block_set", { x: b.x, y: b.y, z: b.z, t: 0 });


      if (cur === BLOCK.STONE && Math.random() < 0.08) {
        spawnCoin(new THREE.Vector3(b.x + 0.5, b.y + 0.1, b.z + 0.5), 1);
        updateHUD("You mined stone and found a coin!");
      }
    }
    return;
  }
}

function tryShoot(nowSec) {
  if (player.dead) return;
  if (nowSec - rpg.lastShotAt < rpg.shotCooldown) return;

  const w = currentWeapon();
  if (w !== WEAPON.BOW && w !== WEAPON.STAFF) return;

  rpg.lastShotAt = nowSec;
  const dir = lookDir3D();
  const origin = player.pos.clone().add(new THREE.Vector3(0, -0.2, 0)).add(dir.clone().multiplyScalar(0.8));
  spawnProjectile(w === WEAPON.BOW ? "arrow" : "bolt", origin, dir);
  socket.emit("shoot", {
    kind: (w === WEAPON.BOW ? "arrow" : "bolt"),
    origin: { x: origin.x, y: origin.y, z: origin.z },
    dir: { x: dir.x, y: dir.y, z: dir.z }
  });
  
  updateHUD(w === WEAPON.BOW ? "Arrow fired." : "Magic bolt fired.");
}

function handleDragonKilled(d) {
  scene.remove(d.model);
  spawnCoinBurst(d.model.position, 8, 14, 1);

  if (quest.active && !quest.completed) {
    quest.kills++;
    if (quest.kills >= quest.needed) quest.completed = true;
  }
  updateHUD("Dragon defeated! Coins dropped.");
}

// =============== Place blocks ===============
function placeStone() {
  const hit = getLookHit();
  if (!hit || !hit.face) return;
  const n = hit.face.normal.clone();
  const p = hit.point.clone().addScaledVector(n, 0.01);
  const b = worldPosToBlock(p);
  if (getBlock(b.x, b.y, b.z) !== BLOCK.AIR) return;
  if (wouldPlaceIntersectPlayer(b.x, b.y, b.z)) return;
  emitBoth(NET.BLOCK_SET, "block_set", { x: b.x, y: b.y, z: b.z, t: BLOCK.STONE });
}

// Mouse input
addEventListener("mousedown", (e) => {
  if (!isLocked) return;
  if (player.dead) return;

  const now = performance.now() / 1000;
  if (e.button === 0) {
    const w = currentWeapon();
    if (w === WEAPON.BOW || w === WEAPON.STAFF) tryShoot(now);
    else tryMelee(now);
  }
  if (e.button === 2) placeStone();
});
addEventListener("contextmenu", (e) => e.preventDefault());

// Coins pickup
function updateCoins(dtMs) {
  const now = performance.now();
  const px = player.pos.x;
  const py = player.pos.y - player.height * 0.9;
  const pz = player.pos.z;

  for (let i = coins.length - 1; i >= 0; i--) {
    const c = coins[i];
    const age = (now - c.bornAt) / 1000;
    c.mesh.rotation.y += (dtMs/1000) * coinSpinSpeed;
    c.mesh.position.y = c.baseY + Math.sin(age * 3.0 + c.bobPhase) * 0.06;

    const dx = c.mesh.position.x - px;
    const dz = c.mesh.position.z - pz;
    const horizontal = Math.hypot(dx, dz);
    const vertical = Math.abs(c.mesh.position.y - py);

    if (!player.dead && horizontal < 1.05 && vertical < 1.35) {
      rpg.gold += c.value;
      scene.remove(c.mesh);
      coins.splice(i, 1);
      continue;
    }

    if (now - c.bornAt > c.ttl) {
      scene.remove(c.mesh);
      coins.splice(i, 1);
    }
  }
}

// Projectiles
function updateProjectiles(dtMs) {
  const now = performance.now();
  const dt = dtMs / 1000;

  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i];

    p.vel.y -= (p.gravity || 0) * dt;
    p.mesh.position.addScaledVector(p.vel, dt);

    if (p.kind === "arrow") {
      const v = p.vel.clone().normalize();
      p.mesh.lookAt(p.mesh.position.clone().add(v));
    }

    let hitDragon = false;
    for (let j = dragons.length - 1; j >= 0; j--) {
      const d = dragons[j];
      const dist = d.model.position.distanceTo(p.mesh.position);
      if (dist < 1.1) {
        d.hp -= p.damage;
        spawnCoin(d.model.position, 1);
        if (d.hp <= 0) {
          handleDragonKilled(d);
          dragons.splice(j, 1);
        }
        hitDragon = true;
        break;
      }
    }

    if (hitDragon || (now - p.bornAt > p.ttl)) {
      scene.remove(p.mesh);
      projectiles.splice(i, 1);
    }
  }
}

// Dragon AI
function updateNetDragons(dtMs) {
  const dt = dtMs / 1000;
  const followSpeed = 35;
  const rotSpeed = 14; // higher = faster turning

  for (const r of netDragons.values()) {
    const p = r.mesh.position;

    const t = 1 - Math.exp(-followSpeed * dt);

    const prevX = p.x, prevZ = p.z;

    // move toward target
    p.x += (r.tx - p.x) * t;
    p.z += (r.tz - p.z) * t;

    // stick to ground (feet offset already computed in makeDragonModel)
    const foot = (r.mesh.userData.feetOffset ?? 0);
    const targetY = groundYAt(r.tx, r.tz) + foot + 0.02;
    p.y += (targetY - p.y) * t;

    // face movement direction (based on actual movement this frame)
    const mx = p.x - prevX;
    const mz = p.z - prevZ;
    const ms = Math.hypot(mx, mz);

    if (ms > 0.0005) {
      const desiredYaw = Math.atan2(mx, mz);
      r.yaw = (typeof r.yaw === "number") ? r.yaw : desiredYaw;

      // smooth yaw
      const rt = 1 - Math.exp(-rotSpeed * dt);
      r.yaw = lerpAngle(r.yaw, desiredYaw, rt);
      r.mesh.rotation.y = r.yaw;
    }
  }
}




// =============== Merchant + Shop + Quest ===============
function renderShop() {
  const lines = [];
  lines.push(`<div>Gold: <b>${rpg.gold}</b> • Sword Lv: <b>${rpg.swordLevel}</b> (DMG ${swordDamage()})</div>`);
  lines.push(`<hr>`);
  lines.push(`<div><b>Sword upgrade</b>: Cost <b>${upgradeCost()}</b> gold</div>`);
  lines.push(`<div class="sub">Upgrades increase sword damage.</div>`);
  lines.push(`<hr>`);
  if (!quest.active) {
    lines.push(`<div><b>Quest</b>: Kill ${quest.needed} dragons. Reward: ${quest.reward} coins.</div>`);
  } else if (quest.completed) {
    lines.push(`<div><b>Quest</b>: Complete! Claim reward: ${quest.reward} coins.</div>`);
  } else {
    lines.push(`<div><b>Quest</b>: Progress ${quest.kills}/${quest.needed}</div>`);
  }
  shopTextEl.innerHTML = lines.join("");
  buyUpgradeBtn.disabled = rpg.gold < upgradeCost();
  acceptQuestBtn.disabled = quest.active;
  claimQuestBtn.disabled = !(quest.active && quest.completed);
}

function openShop() {
  suppressOverlayOnce = true;
  if (document.pointerLockElement) document.exitPointerLock();
  shopEl.style.display = "grid";
  renderShop();
}
function closeShop() {
  shopEl.style.display = "none";
  overlay.style.display = "grid";
  setMsg("Shop closed. Click Play to lock mouse.");
}

buyUpgradeBtn.onclick = () => {
  const cost = upgradeCost();
  if (rpg.gold < cost) return;
  rpg.gold -= cost;
  rpg.swordLevel++;
  renderShop();
  updateHUD("Upgraded sword!");
};

acceptQuestBtn.onclick = () => {
  quest.active = true;
  quest.completed = false;
  quest.kills = 0;
  renderShop();
  updateHUD("Quest accepted!");
};

claimQuestBtn.onclick = () => {
  if (!(quest.active && quest.completed)) return;
  rpg.gold += quest.reward;
  quest.active = false;
  quest.completed = false;
  quest.kills = 0;
  renderShop();
  updateHUD("Quest reward claimed!");
};

closeShopBtn.onclick = () => closeShop();

addEventListener("keydown", (e) => {
  if (e.code !== "KeyE") return;
  if (!gameStarted) return;
  if (player.dead) return;
  if (!merchant) return;

  const s = merchant.model.position;
  const dist = new THREE.Vector3(player.pos.x - s.x, 0, player.pos.z - s.z).length();
  if (dist < merchant.radius) openShop();
});

// =============== Reset / apply seed ===============
function resetWorld(seed) {
  // clear old meshes
  for (const m of chunkMeshes) {
    if (m) { scene.remove(m); m.geometry.dispose(); }
  }
  for (let i=0;i<chunkMeshes.length;i++) chunkMeshes[i]=null;

  // clear entities
  for (const d of dragons) scene.remove(d.model);
  dragons.length = 0;
  for (const c of coins) scene.remove(c.mesh);
  coins.length = 0;
  for (const p of projectiles) scene.remove(p.mesh);
  projectiles.length = 0;

  generateWorld(seed);
  chunkDirty.fill(1);

  spawnMerchant();
  spawnDragons();

  const px = WORLD_W/2, pz = WORLD_D/2;
  const py = groundYAt(px, pz) + player.height + 0.01;
  player.spawn.set(px + 0.5, py, pz + 0.5);
  player.pos.copy(player.spawn);
  camera.position.copy(player.pos);
  player.dead = false;
  rpg.hp = rpg.hpMax;

  updateHUD(`World seed: "${seed}"`);
}

// =============== Multiplayer: remote players ===============
const socket = io();

// ---- Event compatibility helpers (NET constants vs string literals) ----
function onBoth(primary, fallback, handler) {
  const a = primary || fallback;
  socket.on(a, handler);
  if (fallback && fallback !== a) socket.on(fallback, handler);
}
function emitBoth(primary, fallback, payload) {
  const a = primary || fallback;
  socket.emit(a, payload);
  if (fallback && fallback !== a) socket.emit(fallback, payload);
}

let myId = null;

const remotePlayers = new Map(); // id -> {mesh, nameSprite?, last}

function makeNameSprite(name) {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 64;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "white";
  ctx.font = "28px system-ui";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(name || "Player", c.width/2, c.height/2);

  const tex = new THREE.CanvasTexture(c);
  const mat = new THREE.SpriteMaterial({ map: tex });
  const spr = new THREE.Sprite(mat);
  spr.scale.set(2.2, 0.55, 1);
  spr.position.set(0, 2.5, 0);
  return spr;
}

function makeRemoteMesh() {
  const g = new THREE.Group();

  const matBody = new THREE.MeshStandardMaterial({ color: 0x4FC3F7, roughness: 0.9 });
  const matSkin = new THREE.MeshStandardMaterial({ color: 0xFFD54F, roughness: 0.95 });
  const matDark = new THREE.MeshStandardMaterial({ color: 0x263238, roughness: 1.0 });
  const matSteel = new THREE.MeshStandardMaterial({ color: 0xD7DBE0, roughness: 0.6, metalness: 0.2 });
  const matWood = new THREE.MeshStandardMaterial({ color: 0x6D4C41, roughness: 0.95 });

  // legs
  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.8, 0.22), matDark);
  legL.position.set(-0.18, 0.4, 0);
  const legR = legL.clone();
  legR.position.set(0.18, 0.4, 0);

  // torso
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.9, 0.35), matBody);
  torso.position.set(0, 1.15, 0);

  // head
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.55, 0.55), matSkin);
  head.position.set(0, 1.75, 0);

  // arms
  const armL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.75, 0.18), matBody);
  armL.position.set(-0.5, 1.15, 0);
  const armR = armL.clone();
  armR.position.set(0.5, 1.15, 0);

  // weapon group (right hand)
  const weapon = new THREE.Group();
  weapon.position.set(0.55, 1.0, -0.15); // near right hand
  g.userData.weapon = weapon;

  // build simple weapon meshes and store on weapon group
  const weapons = [];

  // Axe
  const axe = new THREE.Group();
  axe.add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.55, 0.05), matWood));
  const axeHead = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.04), matSteel);
  axeHead.position.set(0.12, 0.18, 0);
  axe.add(axeHead);
  axe.rotation.set(0.2, 0, 0.2);
  weapons[WEAPON.AXE] = axe;

  // Pickaxe
  const pick = new THREE.Group();
  pick.add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.6, 0.05), matWood));
  const pickHead = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.08, 0.05), matSteel);
  pickHead.position.set(0.12, 0.22, 0);
  pick.add(pickHead);
  pick.rotation.set(0.25, 0, 0.15);
  weapons[WEAPON.PICKAXE] = pick;

  // Sword
  const sword = new THREE.Group();
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.58, 0.02), matSteel);
  blade.position.set(0.0, 0.32, 0);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.05), matWood);
  grip.position.set(0.0, 0.05, 0);
  sword.add(blade, grip);
  sword.rotation.set(0.1, 0, 0.1);
  weapons[WEAPON.SWORD] = sword;

  // Bow
  const bow = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.65, 0.06), matWood);
  bow.rotation.set(0, 0, 0.2);
  weapons[WEAPON.BOW] = bow;

  // Staff
  const staff = new THREE.Group();
  const stick = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.75, 0.05), matWood);
  stick.position.set(0, 0.35, 0);
  const gem = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.12), new THREE.MeshStandardMaterial({ color: 0x7C4DFF, roughness: 0.6 }));
  gem.position.set(0, 0.75, 0);
  staff.add(stick, gem);
  staff.rotation.set(0.05, 0, 0.05);
  weapons[WEAPON.STAFF] = staff;

  for (const w of weapons) if (w) { w.visible = false; weapon.add(w); }
  g.userData.weaponModels = weapons;
  g.userData.setWeapon = (wid) => {
    for (let i = 0; i < weapons.length; i++) if (weapons[i]) weapons[i].visible = (i === wid);
  };

  g.add(legL, legR, torso, head, armL, armR, weapon);
  return g;
}



function upsertRemote(p) {
  if (!p?.id || p.id === myId) return;

  let rp = remotePlayers.get(p.id);
  if (!rp) {
    const mesh = makeRemoteMesh(p.name || "Player");
    scene.add(mesh);
    rp = { mesh, tx: p.x, ty: p.y, tz: p.z, weapon: p.weapon ?? 0, last: performance.now() };
    remotePlayers.set(p.id, rp);
  }

  rp.tx = p.x; rp.ty = p.y; rp.tz = p.z;
  rp.tyaw = (typeof p.yaw === "number") ? p.yaw : (rp.tyaw || 0);
  rp.weapon = (typeof p.weapon === "number") ? p.weapon : (rp.weapon ?? 0);
  rp.last = performance.now();
  
}


function removeRemote(id) {
  const rp = remotePlayers.get(id);
  if (!rp) return;
  scene.remove(rp.mesh);
  remotePlayers.delete(id);
}

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function updateRemotes(dtMs) {
  const now = performance.now();
  for (const [id, rp] of remotePlayers.entries()) {
    if (now - rp.last > 5000) { removeRemote(id); continue; }
    const m = rp.mesh.position;
    m.x = THREE.MathUtils.lerp(m.x, rp.tx, 0.15);
    m.y = THREE.MathUtils.lerp(m.y, rp.ty - player.height, 0.15); // head -> feet
    rp.mesh.userData.setWeapon?.(rp.weapon);

    m.z = THREE.MathUtils.lerp(m.z, rp.tz, 0.15);

    rp.mesh.rotation.y = lerpAngle(rp.mesh.rotation.y, rp.tyaw, 0.2);
  }
}

function sendMyState() {
  if (!myId) return;
  emitBoth(NET.PLAYER_STATE, "player_state", {
    x: player.pos.x, y: player.pos.y, z: player.pos.z,
    yaw, pitch,
    hp: rpg.hp,
    gold: rpg.gold,
    weapon: currentWeapon(),        // <--- ADD THIS
    swordLevel: rpg.swordLevel ?? 1 // optional (for visuals later)
  });
}


function handleWelcome(data) {
  myId = data.id ?? data.you?.id ?? myId;
  const seed = (data.seed || "default").toString();

  gameStarted = true;
  resetWorld(seed);

  // IMPORTANT: keep overlay visible so user can click Play and lock mouse
  overlay.style.display = "grid";
  playBtn.style.display = "inline-block";
  seedRow.style.display = "none";
  setMsg('Joined. Click "Play" to lock mouse.');
}


onBoth(NET.WELCOME, "welcome", handleWelcome);


onBoth(NET.SEED, "seed", (data) => {
  const s = (data?.seed || "default").toString();
  seed2Input.value = s;
  if (gameStarted) resetWorld(s);
});

onBoth(NET.SNAPSHOT, "snapshot", (snap) => {
  const list = snap?.players || [];
  const alive = new Set();
  for (const p of list) {
    alive.add(p.id);
    upsertRemote(p);
  }
  for (const id of Array.from(remotePlayers.keys())) {
    if (!alive.has(id)) removeRemote(id);
  }
});

onBoth(NET.WORLD_DELTAS, "world_deltas", (deltas) => {
  for (const b of (deltas || [])) {
    emitBoth(NET.BLOCK_SET, "block_set", { x: b.x, y: b.y, z: b.z, t: 0 });
  }
});

onBoth(NET.WORLD_DELTAS, "world_deltas", (deltas) => {
  for (const b of (deltas || [])) {
    setBlock(b.x, b.y, b.z, b.t);
    markDirtyAroundBlock(b.x, b.z);
  }
});
onBoth(NET.BLOCK_SET, "block_set", (b) => {
  if (!b) return;
  setBlock(b.x, b.y, b.z, b.t);     // t=0 means AIR
  markDirtyAroundBlock(b.x, b.z);
});
onBoth(NET.WORLD_DELTAS, "world_deltas", (deltas) => {
  for (const b of (deltas || [])) {
    setBlock(b.x, b.y, b.z, b.t);
    markDirtyAroundBlock(b.x, b.z);
  }
});


onBoth(NET.DRAGONS, "dragons", (list) => {
  const now = performance.now();
  const alive = new Set();

  for (const d of (list||[])) {
    alive.add(d.id);

    let r = netDragons.get(d.id);
    if (!r) {
      const mesh = makeDragonModel(); // reuse your existing dragon model builder
      scene.add(mesh);
      r = { mesh, tx:d.x, ty:d.y, tz:d.z, hp:d.hp, last: now };
      netDragons.set(d.id, r);
    }
    const foot = (r.mesh.userData.feetOffset ?? 0);
    r.tx = d.x; r.ty = groundYAt(d.x, d.z) + foot + 0.02; r.tz = d.z; r.hp = d.hp; r.last = now;
  }

  // remove missing
  for (const [id,r] of netDragons.entries()) {
    if (!alive.has(id)) { scene.remove(r.mesh); netDragons.delete(id); }
  }
});


socket.on("shoot", (m) => {
  if (!m?.origin || !m?.dir) return;

  const origin = new THREE.Vector3(m.origin.x, m.origin.y, m.origin.z);
  const dir = new THREE.Vector3(m.dir.x, m.dir.y, m.dir.z).normalize();

  spawnProjectile(m.kind, origin, dir);
});
socket.on("damage", (m) => {
  if (!m) return;
  rpg.hp = m.hp ?? clamp(rpg.hp - m.amount, 0, rpg.hpMax);
  updateHUD(`Hit by player for ${m.amount} dmg`);
  if (rpg.hp <= 0) dieAndRespawn();
});
socket.on("dragons", (list) => console.log("dragon[0]", list?.[0]));
// UI: join + regen
// UI: join + regen (guarded so missing DOM doesn't crash the whole game)
if (joinBtn) {
  joinBtn.addEventListener("click", () => {
    const name = (nameInput?.value?.trim() || "Player");
    const seed = (seedInput?.value?.trim() || "default");
    setMsg("Joining...");
    emitBoth(NET.JOIN, "join", { name, seed });
  });
} else {
  console.warn("Missing #join button in HTML");
}

if (regenBtn) {
  regenBtn.addEventListener("click", () => {
    const s = seed2Input?.value?.trim() || "default";
    socket.emit(NET.SET_SEED, { seed: s });
  });
} else {
  console.warn("Missing #regen button in HTML");
}


// =============== Main loop ===============
let last = performance.now();
let netAcc = 0;

function tick(nowMs) {

  

  const dtMs = Math.min(33, nowMs - last);
  const dt = dtMs / 1000;
  last = nowMs;

  if (player.dead && nowMs >= player.respawnAt) respawnNow();

  camera.rotation.set(pitch, yaw, 0, "YXZ");

  // movement (W forward / S backward)
  if (!player.dead && gameStarted) {
    const forward = new THREE.Vector3(0,0,-1).applyEuler(camera.rotation);
    forward.y = 0; forward.normalize();
    const right = new THREE.Vector3(1,0,0).applyEuler(camera.rotation);
    right.y = 0; right.normalize();

    const move = new THREE.Vector3();
    if (keys.has("KeyW")) move.add(forward);
    if (keys.has("KeyS")) move.sub(forward);
    if (keys.has("KeyD")) move.add(right);
    if (keys.has("KeyA")) move.sub(right);
    if (move.lengthSq() > 0) move.normalize();

    const sprint = keys.has("ShiftLeft") || keys.has("ShiftRight");
    const speed = sprint ? 10.0 : 6.6;

    player.vel.x = move.x * speed;
    player.vel.z = move.z * speed;

    player.vel.y -= 22 * dt;
    if (player.onGround && keys.has("Space")) {
      player.vel.y = 9.0;
      player.onGround = false;
    }

    const next = player.pos.clone();

    next.x += player.vel.x * dt;
    if (collidesAt(next)) next.x = player.pos.x;

    next.z += player.vel.z * dt;
    if (collidesAt(next)) next.z = player.pos.z;

    next.y += player.vel.y * dt;
    if (collidesAt(next)) {
      if (player.vel.y < 0) player.onGround = true;
      player.vel.y = 0;
      next.y = player.pos.y;
    } else {
      player.onGround = false;
    }

    player.pos.copy(next);
    camera.position.copy(player.pos);
  }

  // merchant faces player
  if (merchant) {
    const s = merchant.model.position;
    const dx = player.pos.x - s.x;
    const dz = player.pos.z - s.z;
    merchant.model.rotation.y = Math.atan2(dx, dz);
  }

  if (gameStarted) {
    updateNetDragons(dtMs);
    updateProjectiles(dtMs);
    updateCoins(dtMs);
    updateRemotes(dtMs);
    rebuildSomeDirtyChunks(3);

    // networking: send state ~10Hz
    netAcc += dtMs;
    if (netAcc > 100) { netAcc = 0; sendMyState(); }
  }

  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// Start UI message
setMsg("Enter name + seed, click Join. Then click Play.");

// Note: world is generated when server sends WELCOME/SEED.
