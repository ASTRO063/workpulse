export type TaskStatus = "todo" | "in_progress" | "done";

export type TaskPriority = "low" | "medium" | "high";

export type GenerationSource = "slm" | "fallback";

export interface Task {
  id: string;
  title: string;
  notes: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  tags: string[];
  estimated_minutes: number | null;
  due_at: string | null;
  work_date: string; // YYYY-MM-DD
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskCreate {
  title: string;
  notes?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  tags?: string[];
  estimated_minutes?: number | null;
  due_at?: string | null;
  work_date: string; // YYYY-MM-DD
}

export interface TaskUpdate {
  title?: string;
  notes?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  tags?: string[];
  estimated_minutes?: number | null;
  due_at?: string | null;
  work_date?: string; // YYYY-MM-DD
}

export interface TaskCarryoverRequest {
  from_date: string; // YYYY-MM-DD
  to_date: string; // YYYY-MM-DD
}

export interface TaskCarryoverResponse {
  moved_count: number;
  task_ids: string[];
}

export interface ParseTaskRequest {
  raw_text: string;
  reference_date: string; // YYYY-MM-DD
  timezone?: string;
  auto_save?: boolean;
}

export interface ParsedTaskDraft {
  title: string;
  notes: string | null;
  priority: TaskPriority;
  tags: string[];
  estimated_minutes: number | null;
  due_at: string | null;
  work_date: string; // YYYY-MM-DD
}

export interface ParseTaskResponse {
  source: GenerationSource;
  tasks: ParsedTaskDraft[];
  saved_tasks: Task[];
}

export interface DailySummaryRequest {
  work_date: string; // YYYY-MM-DD
}

export interface DailySummaryMetrics {
  total_tasks: number;
  completed_tasks: number;
  completion_rate: number;
  total_estimated_minutes_done: number;
}

export interface DailySummaryResponse {
  id?: string;
  work_date: string;
  metrics: DailySummaryMetrics;
  summary_markdown: string;
  highlights: string[];
  blockers_or_carryover: string[];
  tomorrow_priorities: string[];
  generation_source: GenerationSource;
  updated_at?: string;
}

export function getNextTaskStatus(status: TaskStatus): TaskStatus {
  if (status === "todo") return "in_progress";
  if (status === "in_progress") return "done";
  return "todo";
}

export function formatWorkDateOffset(workDate: string, deltaDays: number): string {
  const [y, m, d] = workDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const year = dt.getUTCFullYear();
  const month = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const day = String(dt.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getLocalTodayDateString(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
