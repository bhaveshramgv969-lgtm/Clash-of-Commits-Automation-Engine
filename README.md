# Clash Automation Studio

A local-first, crash-proof visual workflow automation studio integrated with a playable **Clash of Clans** web game testbed (`game-testbed/`).

Built with **React 18 + ReactFlow v11**, **Node.js + Express 4**, an independent **PostgreSQL 16**-backed durable execution worker with lease fencing and idempotent reconciliation, and the open-source **Crown & Clan** (`web-coc`) Phaser 4 game testbed.

---

## Open-Source Game Testbed (`game-testbed/`)

> **Note on Repository Size:** The `game-testbed/` directory (~220+ MB of textures, audio, and game assets) is **excluded via `.gitignore`** to keep this repository lightweight and within submission size limits.

The playable game testbed is powered by the open-source **Crown & Clan** (`web-coc`) project:

- **Upstream Repository:** [https://github.com/Sir-Teo/web-coc](https://github.com/Sir-Teo/web-coc)
- **Live Upstream Demo:** [https://coc.teozeng.dev](https://coc.teozeng.dev)

### Setting Up `game-testbed/` Locally

Clone the upstream repository into `game-testbed/` and build it once so the backend API can serve it at `/game`:

```bash
git clone https://github.com/Sir-Teo/web-coc.git game-testbed
cd game-testbed
npm install
npm run build
cd ..
```

When `game-testbed/dist` exists, `backend/src/index.js` automatically serves the built game at `http://localhost:3001/game/` and its assets at `/assets/`.

---

## System Architecture

```mermaid
flowchart LR
  subgraph Client["Frontend (React 18, Port 3000)"]
    VH["/ Village Home\n(Live Game + Chaos Controls)"]
    WS["/create-workflow\n(ReactFlow Studio + Timeline)"]
  end

  subgraph API["API Process (Express 4, Port 3001)"]
    REST["REST Routes\n/api/game, /api/player, /api/chaos\n/api/workflows, /api/runs, /api/nodes"]
    SSE["SSE Streams\n/api/game/events\n/api/runs/:runId/events"]
    STATIC["Static Game Host\n/game -> game-testbed/dist"]
  end

  subgraph WorkerProc["Durable Execution Runtime"]
    SUP["worker-supervisor.js\n(Monitors worker_control)"]
    WRK["worker.js\n(Lease Claim + Recovery + Ticks)"]
  end

  subgraph DB["PostgreSQL 16 (Port 5433 -> 5432)"]
    T1["player_state"]
    T2["workflows & workflow_versions"]
    T3["workflow_runs & node_executions"]
    T4["action_intents & run_events"]
    T5["worker_status & worker_control"]
  end

  VH <-->|"REST + SSE"| REST
  VH -->|"iframe /game/"| STATIC
  WS <-->|"REST + SSE"| REST
  SSE <-->|"LISTEN / EventBus"| DB
  REST <--> DB
  SUP -->|"spawns / restarts"| WRK
  WRK <-->|"SKIP LOCKED + Checkpoints"| DB
```

### Core Components

1. **Frontend (`frontend/`, port `3000`)**
   - **`/` (`VillageHome.js`):** Embeds the Clash game testbed synchronized live with PostgreSQL `player_state` over Server-Sent Events (`/api/game/events`). Includes **Go Offline / Go Online** simulation (locks manual taps while background automation keeps harvesting), **Pro Commander** subscription gating (`ProPaywallModal.js`), and **Chaos Demo** controls (**Cut Wi-Fi**, **Kill Worker**, **Restart Worker**).
   - **`/create-workflow` (`WorkflowStudio.js`):** ReactFlow v11 visual workflow editor pre-loaded with the **Auto Elixir Collector Harvester** loop, live SSE node status highlighting, and a **Step & Recovery Timeline Drawer** backed by `run_events`.

2. **API Server (`backend/src/index.js`, `npm run start:api`, port `3001`)**
   - Serves game state synchronization, player subscription state, workflow CRUD/versioning, run control, chaos simulation endpoints, SSE streams, and the built `game-testbed/dist` bundle at `/game/`.

3. **Worker Supervisor & Durable Worker (`backend/src/worker-supervisor.js` & `backend/src/worker.js`, `npm run start:worker`)**
   - **`worker-supervisor.js`:** Polls `worker_control.desired_state` (`running` vs `killed`) so the Chaos Demo can simulate a hard worker crash and cleanly restart the worker process on demand.
   - **`worker.js`:** Emits heartbeats to `worker_status`, ticks collector Elixir generation (`PRODUCTION_TICK_MS`), arms/enqueues interval-based Pro workflows (`workflows.interval_armed`), recovers interrupted runs, and claims queued runs atomically.

4. **PostgreSQL 16 (`postgres`, host port `5433`)**
   - Stores authoritative state across `player_state`, `workflows`, `workflow_versions`, `workflow_runs`, `node_executions`, `action_intents`, `run_events`, `worker_status`, and `worker_control`.

---

## Durable Execution & Crash Recovery Design

- **Immutable Workflow Snapshots (`workflow_versions`):** Every published/run workflow freezes its graph into `graph_json` with a 16-char `graph_hash` so active runs are insulated from mid-flight canvas edits.
- **Atomic Claiming & Fencing (`workflow_runs`):** Workers claim runs using `SELECT ... FOR UPDATE SKIP LOCKED`, acquire a time-bounded lease (`RUN_LEASE_SECONDS`, default `10s`), and increment a monotonic `lease_version` fencing token to prevent split-brain writes.
- **Per-Node Checkpointing (`node_executions`):** Every step records `status`, `input_json`, `output_json`, `iteration_index`, and `attempt` (`UNIQUE (run_id, node_id, iteration_index, attempt)`). After a crash, completed steps are preserved and execution resumes directly at `current_node_id`.
- **Idempotent Side-Effect Reconciliation (`action_intents`):** Before mutating game resources (such as harvesting collectors in `coc_harvest_elixir`), the worker writes an `INTENT_CREATED` record with a unique `idempotency_key`. During crash recovery (`reconcileActionIntents` in `backend/src/engine/recovery.js`), unresolved intents are checked against live `player_state.collectors`:
  - If the collectors were already emptied before the crash, the intent and step are marked `RECONCILED` / `SUCCEEDED` without double-harvesting.
  - Otherwise, the step is reset to `PENDING` for safe execution.
- **Non-Blocking Durable Timers (`WAITING_TIMER`):** `coc_delay` persists `resume_at` in PostgreSQL rather than holding an in-memory sleep, allowing timers to survive process restarts.
- **Replayable SSE Timeline (`run_events`):** Events are stored with a monotonic per-run `sequence`; reconnecting clients pass `afterSequence` / `Last-Event-ID` to replay any missed events before streaming live updates.
- **Zero-Gem-Spend Lock:** `coc_harvest_elixir` and workflow validation reject any action with `gemCost > 0` (`SAFETY_POLICY_VIOLATION`, non-retryable).

---

## Default Automation Workflow (`Auto Elixir Collector Harvester`)

Defined in `backend/src/engine/defaultWorkflow.js`:

1. **`coc_trigger` (`Trigger (Manual / Interval)`):** Supports manual launch or Pro Commander interval monitoring.
2. **`coc_locate_collectors` (`Locate Elixir Miners`):** Reads collector positions and levels from `player_state`.
3. **`coc_check_collector_full` (`Check if Elixir Miners Full`):** Branches on collector fill percentage (default `>= 90%`):
   - **`true` branch:** Runs **`coc_harvest_elixir`** (`Collect Elixir to Storage`) with Zero-Gem-Spend Lock enforced.
   - **`false` branch:** Runs **`coc_delay`** (`Wait 5s (Durable Timer)`) -> **`coc_repeat`** (`Repeat Loop`), looping back to `coc_locate_collectors` up to `maxIterations` (`MAX_RUN_ITERATIONS`).

---

## API Endpoints Overview

| Prefix | Purpose |
| --- | --- |
| `GET /api/health` | API health, DB connectivity, and active worker count |
| `/api/game/*` | Village snapshot, collector presets, manual collect, offline toggle, `/api/game/events` SSE |
| `/api/player/*` | Player profile and Pro Commander subscription state |
| `/api/chaos/*` | Chaos demo triggers (`POST /wifi`, `POST /kill-worker`, worker restart) |
| `/api/workflows/*` | Workflow CRUD, versioning, and run dispatch |
| `/api/runs/*` | Run inspection, step history, pause/resume, and `/api/runs/:runId/events` SSE |
| `/api/nodes/*` | Node plugin registry schemas |

---

## Repository Structure

```text
raidforge/
├── backend/
│   ├── Dockerfile
│   ├── package.json
│   ├── src/
│   │   ├── index.js                 # Express API server & static /game host
│   │   ├── worker-supervisor.js     # Supervised worker lifecycle manager
│   │   ├── worker.js                # Durable polling, heartbeat, recovery & ticks
│   │   ├── db/                      # PostgreSQL pool, schema.sql & migrations (001–011)
│   │   ├── engine/                  # Runner, recovery, eventBus, defaultWorkflow, nodes/
│   │   └── routes/                  # game, player, chaos, workflows, runs, nodes
│   └── tests/
│       └── durable-engine.test.js   # Unit tests for CoC nodes & durable invariants
├── frontend/
│   ├── Dockerfile
│   ├── package.json
│   └── src/
│       ├── pages/                   # VillageHome.js, WorkflowStudio.js
│       ├── components/              # Navbar, WorkflowCanvas, ProPaywallModal, etc.
│       └── context/                 # StudioContext.js, AuthContext.js
├── game-testbed/                    # (Gitignored) Clone Sir-Teo/web-coc here & build
├── docker-compose.yml               # Postgres 16 + API + Worker + Frontend stack
├── Clash_Automation_Studio_Technical_Blueprint.docx
└── README.md
```

---

## Quick Start

### Option 1: Docker Compose

First clone and build `game-testbed/` (see [Setting Up `game-testbed/` Locally](#setting-up-game-testbed-locally)) so `./game-testbed/dist` can be mounted into the API container, then run:

```bash
docker compose up --build
```

- **App / Village Home:** http://localhost:3000/
- **Workflow Studio:** http://localhost:3000/create-workflow
- **API Health:** http://localhost:3001/api/health
- **Game Testbed (via API):** http://localhost:3001/game/

### Option 2: Local Development (Without Docker for App Processes)

1. Start PostgreSQL (e.g., via Docker Compose):
   ```bash
   docker compose up -d postgres
   ```
2. Clone and build the game testbed once:
   ```bash
   git clone https://github.com/Sir-Teo/web-coc.git game-testbed
   cd game-testbed
   npm install
   npm run build
   cd ..
   ```
3. Configure `backend/.env.local` (copy from `backend/.env.example`) and start the API and Worker in separate terminals:
   ```bash
   cd backend
   npm install
   npm run start:api
   ```
   ```bash
   cd backend
   npm run start:worker
   ```
4. Start the React frontend:
   ```bash
   cd frontend
   npm install
   npm start
   ```

### Running Backend Tests

```bash
cd backend
npm test
```

---

## Proving Mid-Step Crash Recovery

1. Open `/` and click **Pro Commander** in the top navbar (or click **Run Workflow** to unlock via the paywall modal).
2. Navigate to `/create-workflow` (pre-loaded with **Auto Elixir Collector Harvester**).
3. Click **Run Workflow** and toggle **Go Offline**.
4. Once **Step 1 (`coc_locate_collectors`)** completes and persists miner coordinates in PostgreSQL, click **Kill Worker** (or **Cut Wi-Fi**) before/during **Step 2 (`coc_check_collector_full`)**.
5. Click **Restart Worker** (or **Restore Wi-Fi**).
6. Open the **Step & Recovery Timeline Drawer** and verify `run.recovery_started` increments `lease_version`, leaves Step 1 marked **Persisted in PostgreSQL (not re-executed)**, and resumes directly at **Step 2 (`coc_check_collector_full`)** to harvest Elixir into storage.
