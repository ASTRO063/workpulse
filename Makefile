.DEFAULT_GOAL := help

.PHONY: help setup setup-backend setup-js db backend web mobile test typecheck build

help: ## Show available Make targets
	@echo "WorkPulse Makefile targets:"
	@grep -E '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  make %-15s %s\n", $$1, $$2}'

setup: setup-backend setup-js ## Install dependencies, build shared package, and create missing .env files
	@[ -f backend/.env ] || cp backend/.env.example backend/.env
	@[ -f web/.env ] || cp web/.env.example web/.env
	@[ -f mobile/.env ] || cp mobile/.env.example mobile/.env

setup-backend: ## Sync Python backend dependencies (including dev tools)
	cd backend && uv sync --extra dev

setup-js: ## Install npm workspace dependencies and build @workpulse/shared
	npm install
	npm run build:shared

db: ## Start PostgreSQL 16 via Homebrew and create the workpulse database if needed
	brew services start postgresql@16
	@psql -lqt | cut -d \| -f 1 | grep -qw workpulse || createdb workpulse

backend: ## Start the FastAPI backend server (port 8000)
	@[ -f backend/.env ] || cp backend/.env.example backend/.env
	@[ -x backend/.venv/bin/uvicorn ] || (cd backend && uv sync --extra dev)
	cd backend && .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload

web: ## Start the Vite web application (port 5173)
	@[ -f web/.env ] || cp web/.env.example web/.env
	@[ -d node_modules ] || npm install
	npm run build:shared
	cd web && npm run dev

mobile: ## Start the Expo mobile application
	@[ -f mobile/.env ] || cp mobile/.env.example mobile/.env
	@[ -d node_modules ] || npm install
	npm run build:shared
	cd mobile && npx expo start

test: ## Run backend pytest suite
	@[ -x backend/.venv/bin/pytest ] || (cd backend && uv sync --extra dev)
	cd backend && .venv/bin/pytest -v

typecheck: ## Run TypeScript checks for web and mobile
	npm run build:shared
	npm run typecheck:web
	npm run typecheck:mobile

build: ## Build @workpulse/shared and production web bundle
	npm run build:web
