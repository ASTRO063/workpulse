CREATE TABLE IF NOT EXISTS tasks (
    id VARCHAR(36) PRIMARY KEY,
    title VARCHAR(240) NOT NULL,
    notes TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'todo',
    priority VARCHAR(20) NOT NULL DEFAULT 'medium',
    tags JSONB NOT NULL DEFAULT '[]'::jsonb,
    estimated_minutes INTEGER,
    due_at TIMESTAMPTZ,
    work_date DATE NOT NULL,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_tasks_work_date ON tasks (work_date);

CREATE TABLE IF NOT EXISTS daily_logs (
    id VARCHAR(36) PRIMARY KEY,
    work_date DATE UNIQUE NOT NULL,
    summary_markdown TEXT NOT NULL,
    highlights JSONB NOT NULL DEFAULT '[]'::jsonb,
    blockers_or_carryover JSONB NOT NULL DEFAULT '[]'::jsonb,
    tomorrow_priorities JSONB NOT NULL DEFAULT '[]'::jsonb,
    generation_source VARCHAR(20) NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
