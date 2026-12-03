# WorkPulse

AI-Assisted Daily Work & To-Do Tracker across Web (React + Vite), Mobile (Expo + React Native), and a modular monolith FastAPI backend backed by PostgreSQL 16 and a local OpenAI-compatible Small Language Model (SLM).

## Monorepo Layout

- `packages/shared` — Shared TypeScript types, API contracts, and workday date/status helpers (`@workpulse/shared`)
- `backend` — FastAPI service, SQLAlchemy 2.x models (`tasks`, `daily_logs`), Pydantic v2 validation, SLM client + deterministic fallback, and `pytest` suite
- `web` — React + TypeScript + Vite web application
- `mobile` — Expo + React Native + TypeScript mobile application

## Quick Start (`Makefile`)

Run each service in its own terminal from the repository root:

```bash
make db        # Start PostgreSQL 16 and create the workpulse DB if missing
make backend   # Start FastAPI backend on http://localhost:8000
make web       # Start Vite web app on http://localhost:5173
make mobile    # Start Expo mobile app
```

Other useful targets (`make help` to list all):

```bash
make setup     # Install backend + npm dependencies, build @workpulse/shared, and create missing .env files
make test      # Run backend pytest suite
make typecheck # Typecheck web and mobile workspaces
make build     # Build @workpulse/shared and web production bundle
```

## Manual Startup Commands

### 1. PostgreSQL 16 (Homebrew on macOS)

```bash
brew services start postgresql@16
createdb workpulse
```

Optional explicit schema check (tables are also auto-created on FastAPI startup):

```bash
psql -d workpulse -f backend/sql/schema.sql
```

> **Note:** Homebrew PostgreSQL uses your macOS username with local trust authentication (no `postgres` role is created by default), which matches the default `DATABASE_URL=postgresql+psycopg://localhost:5432/workpulse` in `backend/.env.example`. If you run PostgreSQL via Docker or Linux with a `postgres` user/password, set `DATABASE_URL=postgresql+psycopg://postgres:postgres@localhost:5432/workpulse` in `backend/.env`.

### 2. Local SLM Server (Optional — `llama-server` or Ollama)

If no local SLM server is running, the backend automatically uses its deterministic rule-based fallback.

Using `llama.cpp` `llama-server` (matches the default `SLM_*` values in `backend/.env.example`):

```bash
llama-server -m /path/to/qwen2.5-3b-instruct-q4_k_m.gguf --host 0.0.0.0 --port 8080 -c 4096
```

Or using Ollama (OpenAI-compatible endpoint on port 11434; update `backend/.env` with `SLM_BASE_URL=http://localhost:11434/v1` and `SLM_MODEL_NAME=qwen2.5:3b`):

```bash
brew services start ollama   # or: ollama serve (skip if Ollama is already running)
ollama pull qwen2.5:3b
```

### 3. FastAPI Backend

Run from the repository root:

```bash
cd backend
cp .env.example .env
uv sync --extra dev
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

Verify the backend is running at `http://localhost:8000/health` (expected: `{"status":"ok"}`).

Run backend tests (from `backend/`):

```bash
.venv/bin/pytest -v
```

### 4. Web App (Vite)

Open a new terminal at the repository root (or `cd ..` if you are still in `backend/`):

```bash
npm install
npm run build:shared
cd web
cp .env.example .env
npm run dev
```

Open `http://localhost:5173` in your browser.

### 5. Mobile App (Expo)

Open a new terminal at the repository root (ensure `npm install` and `npm run build:shared` have already been run):

```bash
cd mobile
cp .env.example .env
# Edit mobile/.env with your LAN IP when testing on a physical device
npx expo start
```
