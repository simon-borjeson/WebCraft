# 🐉 WebCraft
Open world 3D RPG multiplayer running in browser.

WebCraft MP+RPG is a browser-based multiplayer voxel RPG inspired by
Minecraft-style sandbox gameplay combined with RPG mechanics and
real-time multiplayer synchronization.

The project runs entirely in the browser using **Three.js** for
rendering and **Socket.IO** for real-time multiplayer communication. The
server is built with **Node.js**.

------------------------------------------------------------------------

## 🚀 Features

### 🌍 World

-   Seeded procedural world generation
-   Multiple biomes
-   Block breaking and placing
-   Shared world state across players (server-authoritative block
    updates)

### 👥 Multiplayer

-   Real-time player movement synchronization
-   Player rotation + weapon syncing
-   Shared dragon entities
-   Server-authoritative combat system
-   Shared coin drops and pickups

### 🐉 Dragons

-   Server-side AI movement
-   Player chasing behavior
-   Ground-clamped positioning
-   Smooth client interpolation
-   Direction-based facing

### ⚔ Weapons

-   Axe
-   Pickaxe
-   Sword (upgradeable)
-   Bow
-   Staff

Weapon switching via scroll wheel.

### 💰 RPG System

-   Gold collection
-   Sword upgrades
-   Health system
-   Dragon combat
-   Death & respawn

### 🏪 Merchant System

-   Sword upgrades
-   Quest system (Kill X dragons → reward)

------------------------------------------------------------------------

## 🏗 Architecture

### Client (Three.js)

-   Rendering engine
-   Input handling (WASD + mouse look)
-   Interpolation of remote players and dragons
-   Block mesh rebuilding
-   UI overlay + HUD

### Server (Node.js + Socket.IO)

-   Authoritative game state
-   Player synchronization
-   Dragon AI and movement
-   Combat resolution
-   Coin spawning and removal
-   Block validation and broadcasting

------------------------------------------------------------------------

## 📡 Networking Model

### Client Sends:

-   JOIN
-   PLAYER_STATE
-   BLOCK_SET
-   SHOOT
-   SET_SEED

### Server Broadcasts:

-   WELCOME
-   SNAPSHOT
-   BLOCK_SET
-   DRAGONS
-   DAMAGE
-   WORLD_DELTAS

The server is authoritative for: - Dragon HP - Player damage - Coin
drops - Block edits

------------------------------------------------------------------------

## 🧠 Multiplayer Philosophy

-   The server controls game truth.
-   Clients render and interpolate.
-   Combat and world changes are validated server-side.
-   Visual smoothness handled client-side.

------------------------------------------------------------------------

## 🛠 Running the Project

### 🖥 Local Node Run

cd server\
npm install\
npm run start

Open:\
http://localhost:3000

------------------------------------------------------------------------

### 🐳 Docker Run

docker compose up --build

Open:\
http://localhost:3000


------------------------------------------------------------------------

