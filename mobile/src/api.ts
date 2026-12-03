import type {
  DailySummaryResponse,
  ParseTaskRequest,
  ParseTaskResponse,
  Task,
  TaskCarryoverRequest,
  TaskCarryoverResponse,
  TaskCreate,
  TaskPriority,
  TaskStatus,
  TaskUpdate,
} from "@workpulse/shared";

const API_BASE_URL = (
  process.env.EXPO_PUBLIC_API_URL || "http://localhost:8000"
).replace(/\/+$/, "");

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });

  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const data = await response.json();
      if (typeof data?.detail === "string") {
        detail = data.detail;
      }
    } catch {
      // Ignore error JSON parse failure
    }
    throw new Error(detail);
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export function getApiBaseUrl(): string {
  return API_BASE_URL;
}

export function fetchTasks(params: {
  work_date?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
}): Promise<Task[]> {
  const search = new URLSearchParams();
  if (params.work_date) search.set("work_date", params.work_date);
  if (params.status) search.set("status", params.status);
  if (params.priority) search.set("priority", params.priority);
  const query = search.toString();
  return request<Task[]>(`/tasks${query ? `?${query}` : ""}`);
}

export function createTask(payload: TaskCreate): Promise<Task> {
  return request<Task>("/tasks", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateTask(taskId: string, payload: TaskUpdate): Promise<Task> {
  return request<Task>(`/tasks/${encodeURIComponent(taskId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteTask(taskId: string): Promise<void> {
  return request<void>(`/tasks/${encodeURIComponent(taskId)}`, {
    method: "DELETE",
  });
}

export function carryoverTasks(
  payload: TaskCarryoverRequest
): Promise<TaskCarryoverResponse> {
  return request<TaskCarryoverResponse>("/tasks/carryover", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function parseTasksWithAI(
  payload: ParseTaskRequest
): Promise<ParseTaskResponse> {
  return request<ParseTaskResponse>("/ai/parse-task", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function generateDailySummary(
  workDate: string
): Promise<DailySummaryResponse> {
  return request<DailySummaryResponse>("/ai/daily-summary", {
    method: "POST",
    body: JSON.stringify({ work_date: workDate }),
  });
}

export async function fetchDailySummary(
  workDate: string
): Promise<DailySummaryResponse | null> {
  const response = await fetch(
    `${API_BASE_URL}/ai/daily-summary/${encodeURIComponent(workDate)}`
  );
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Failed to fetch daily summary (${response.status})`);
  }
  return (await response.json()) as DailySummaryResponse;
}
