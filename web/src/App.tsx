import { useCallback, useEffect, useMemo, useState } from "react";
import {
  formatWorkDateOffset,
  getLocalTodayDateString,
  getNextTaskStatus,
  type DailySummaryResponse,
  type GenerationSource,
  type ParsedTaskDraft,
  type Task,
  type TaskPriority,
  type TaskStatus,
} from "@workpulse/shared";
import {
  carryoverTasks,
  createTask,
  deleteTask,
  fetchDailySummary,
  fetchTasks,
  generateDailySummary,
  parseTasksWithAI,
  updateTask,
} from "./api";

function formatSummaryMarkdownForCopy(summary: DailySummaryResponse): string {
  const lines: string[] = [
    `# WorkPulse Daily Summary (${summary.work_date})`,
    "",
    `- **Completed**: ${summary.metrics.completed_tasks}/${summary.metrics.total_tasks} (${Math.round(summary.metrics.completion_rate * 100)}%)`,
    `- **Estimated Minutes Done**: ${summary.metrics.total_estimated_minutes_done}m`,
    `- **Source**: ${summary.generation_source.toUpperCase()}`,
    "",
    summary.summary_markdown,
  ];
  if (summary.highlights.length > 0) {
    lines.push("", "## Highlights", ...summary.highlights.map((item) => `- ${item}`));
  }
  if (summary.blockers_or_carryover.length > 0) {
    lines.push(
      "",
      "## Blockers / Carryover",
      ...summary.blockers_or_carryover.map((item) => `- ${item}`)
    );
  }
  if (summary.tomorrow_priorities.length > 0) {
    lines.push(
      "",
      "## Tomorrow Priorities",
      ...summary.tomorrow_priorities.map((item) => `- ${item}`)
    );
  }
  return lines.join("\n");
}

function formatDueTime(dueAt: string | null): string | null {
  if (!dueAt) return null;
  const parsed = new Date(dueAt);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function App() {
  const [workDate, setWorkDate] = useState<string>(() => getLocalTodayDateString());
  const [tasks, setTasks] = useState<Task[]>([]);
  const [prevDayIncompleteCount, setPrevDayIncompleteCount] = useState<number>(0);
  const [loadingTasks, setLoadingTasks] = useState<boolean>(false);

  const [statusFilter, setStatusFilter] = useState<TaskStatus | "all">("all");
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | "all">("all");

  // Quick Add & AI Parse state
  const [quickInput, setQuickInput] = useState<string>("");
  const [quickPriority, setQuickPriority] = useState<TaskPriority>("medium");
  const [quickMinutes, setQuickMinutes] = useState<string>("");
  const [submittingTask, setSubmittingTask] = useState<boolean>(false);
  const [parsingAI, setParsingAI] = useState<boolean>(false);
  const [parseSource, setParseSource] = useState<GenerationSource | null>(null);
  const [parsedDrafts, setParsedDrafts] = useState<ParsedTaskDraft[]>([]);

  // Inline task editing
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState<string>("");
  const [editNotes, setEditNotes] = useState<string>("");
  const [editPriority, setEditPriority] = useState<TaskPriority>("medium");

  // Daily Summary state
  const [summary, setSummary] = useState<DailySummaryResponse | null>(null);
  const [generatingSummary, setGeneratingSummary] = useState<boolean>(false);
  const [copiedMarkdown, setCopiedMarkdown] = useState<boolean>(false);

  // Error banner
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const prevWorkDate = useMemo(() => formatWorkDateOffset(workDate, -1), [workDate]);

  const loadDayData = useCallback(async () => {
    setLoadingTasks(true);
    setErrorBanner(null);
    try {
      const [dayTasks, prevTasks, existingSummary] = await Promise.all([
        fetchTasks({ work_date: workDate }),
        fetchTasks({ work_date: prevWorkDate }),
        fetchDailySummary(workDate),
      ]);
      setTasks(dayTasks);
      setPrevDayIncompleteCount(prevTasks.filter((t) => t.status !== "done").length);
      setSummary(existingSummary);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to load workday data.");
    } finally {
      setLoadingTasks(false);
    }
  }, [workDate, prevWorkDate]);

  useEffect(() => {
    void loadDayData();
  }, [loadDayData]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((task) => {
      if (statusFilter !== "all" && task.status !== statusFilter) return false;
      if (priorityFilter !== "all" && task.priority !== priorityFilter) return false;
      return true;
    });
  }, [tasks, statusFilter, priorityFilter]);

  const completedCount = useMemo(
    () => tasks.filter((task) => task.status === "done").length,
    [tasks]
  );

  async function handleQuickAdd() {
    const trimmed = quickInput.trim();
    if (!trimmed) return;
    setSubmittingTask(true);
    setErrorBanner(null);
    try {
      const parsedMinutes = quickMinutes.trim() ? Number(quickMinutes.trim()) : null;
      const estimated =
        parsedMinutes !== null && !Number.isNaN(parsedMinutes)
          ? Math.max(5, Math.min(480, Math.round(parsedMinutes)))
          : null;
      await createTask({
        title: trimmed,
        priority: quickPriority,
        estimated_minutes: estimated,
        work_date: workDate,
      });
      setQuickInput("");
      setQuickMinutes("");
      await loadDayData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to create task.");
    } finally {
      setSubmittingTask(false);
    }
  }

  async function handleAIParse() {
    const trimmed = quickInput.trim();
    if (!trimmed) return;
    setParsingAI(true);
    setErrorBanner(null);
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const response = await parseTasksWithAI({
        raw_text: trimmed,
        reference_date: workDate,
        timezone: tz,
        auto_save: false,
      });
      setParseSource(response.source);
      setParsedDrafts(response.tasks);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to parse tasks with AI.");
    } finally {
      setParsingAI(false);
    }
  }

  async function handleSaveDraft(index: number) {
    const draft = parsedDrafts[index];
    if (!draft) return;
    setErrorBanner(null);
    try {
      await createTask({
        title: draft.title,
        notes: draft.notes,
        priority: draft.priority,
        tags: draft.tags,
        estimated_minutes: draft.estimated_minutes,
        due_at: draft.due_at,
        work_date: draft.work_date,
      });
      setParsedDrafts((prev) => prev.filter((_, idx) => idx !== index));
      await loadDayData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to save draft.");
    }
  }

  async function handleSaveAllDrafts() {
    if (parsedDrafts.length === 0) return;
    setErrorBanner(null);
    try {
      await Promise.all(
        parsedDrafts.map((draft) =>
          createTask({
            title: draft.title,
            notes: draft.notes,
            priority: draft.priority,
            tags: draft.tags,
            estimated_minutes: draft.estimated_minutes,
            due_at: draft.due_at,
            work_date: draft.work_date,
          })
        )
      );
      setParsedDrafts([]);
      setQuickInput("");
      await loadDayData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to save parsed tasks.");
    }
  }

  async function handleToggleDone(task: Task) {
    const nextStatus: TaskStatus = task.status === "done" ? "todo" : "done";
    setErrorBanner(null);
    try {
      const updated = await updateTask(task.id, { status: nextStatus });
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to update task.");
    }
  }

  async function handleCycleStatus(task: Task) {
    const nextStatus = getNextTaskStatus(task.status);
    setErrorBanner(null);
    try {
      const updated = await updateTask(task.id, { status: nextStatus });
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to update task status.");
    }
  }

  function startEditing(task: Task) {
    setEditingId(task.id);
    setEditTitle(task.title);
    setEditNotes(task.notes ?? "");
    setEditPriority(task.priority);
  }

  async function handleSaveEdit(taskId: string) {
    const trimmedTitle = editTitle.trim();
    if (!trimmedTitle) return;
    setErrorBanner(null);
    try {
      await updateTask(taskId, {
        title: trimmedTitle,
        notes: editNotes.trim() || null,
        priority: editPriority,
      });
      setEditingId(null);
      await loadDayData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to save task changes.");
    }
  }

  async function handleDelete(taskId: string) {
    setErrorBanner(null);
    try {
      await deleteTask(taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to delete task.");
    }
  }

  async function handleCarryoverFromPreviousDay() {
    setErrorBanner(null);
    try {
      await carryoverTasks({ from_date: prevWorkDate, to_date: workDate });
      await loadDayData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to carry over tasks.");
    }
  }

  async function handleGenerateSummary() {
    setGeneratingSummary(true);
    setErrorBanner(null);
    try {
      const result = await generateDailySummary(workDate);
      setSummary(result);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to generate daily summary.");
    } finally {
      setGeneratingSummary(false);
    }
  }

  async function handleCopyMarkdown() {
    if (!summary) return;
    try {
      await navigator.clipboard.writeText(formatSummaryMarkdownForCopy(summary));
      setCopiedMarkdown(true);
      setTimeout(() => setCopiedMarkdown(false), 2000);
    } catch {
      setErrorBanner("Clipboard access is unavailable in this browser context.");
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <h1>WorkPulse</h1>
          <p>AI-assisted daily execution &amp; end-of-day standup tracker</p>
        </div>

        <div className="date-controls">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setWorkDate(formatWorkDateOffset(workDate, -1))}
          >
            ← Prev
          </button>
          <input
            type="date"
            className="date-input"
            aria-label="Work date"
            value={workDate}
            onChange={(e) => {
              if (e.target.value) setWorkDate(e.target.value);
            }}
          />
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setWorkDate(formatWorkDateOffset(workDate, 1))}
          >
            Next →
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setWorkDate(getLocalTodayDateString())}
          >
            Today
          </button>
          <span className="ratio-pill">
            {completedCount} / {tasks.length} done
          </span>
        </div>
      </header>

      {errorBanner && (
        <div className="banner banner-error" role="alert">
          <span>{errorBanner}</span>
          <button type="button" className="btn btn-sm" onClick={() => setErrorBanner(null)}>
            Dismiss
          </button>
        </div>
      )}

      {prevDayIncompleteCount > 0 && (
        <div className="banner banner-carryover">
          <span>
            {prevDayIncompleteCount} unfinished task(s) from <strong>{prevWorkDate}</strong>.
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleCarryoverFromPreviousDay}
          >
            Carry Over to {workDate}
          </button>
        </div>
      )}

      <div className="layout-grid">
        <main>
          <section className="card">
            <div className="card-header">
              <h2 className="card-title">Smart Quick-Add</h2>
              {parseSource && (
                <span className={`badge badge-${parseSource}`}>
                  AI Source: {parseSource}
                </span>
              )}
            </div>

            <textarea
              className="quick-add-textarea"
              placeholder='Type a task or natural note, e.g. "Finish FastAPI auth middleware tomorrow by 11am, high priority, 90m"'
              value={quickInput}
              onChange={(e) => setQuickInput(e.target.value)}
            />

            <div className="quick-add-controls">
              <div className="quick-add-meta">
                <select
                  className="select"
                  aria-label="Task priority"
                  value={quickPriority}
                  onChange={(e) => setQuickPriority(e.target.value as TaskPriority)}
                >
                  <option value="high">High priority</option>
                  <option value="medium">Medium priority</option>
                  <option value="low">Low priority</option>
                </select>
                <input
                  type="number"
                  min={5}
                  max={480}
                  className="input-sm"
                  placeholder="Mins"
                  aria-label="Estimated minutes"
                  value={quickMinutes}
                  onChange={(e) => setQuickMinutes(e.target.value)}
                />
              </div>

              <div className="task-actions">
                <button
                  type="button"
                  className="btn"
                  disabled={submittingTask || !quickInput.trim()}
                  onClick={handleQuickAdd}
                >
                  {submittingTask ? "Adding..." : "Quick Add"}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={parsingAI || !quickInput.trim()}
                  onClick={handleAIParse}
                >
                  {parsingAI ? "Parsing..." : "AI Parse"}
                </button>
              </div>
            </div>

            {parsedDrafts.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <div className="card-header">
                  <strong>Extracted Drafts ({parsedDrafts.length})</strong>
                  <div className="task-actions">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setParsedDrafts([])}
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={handleSaveAllDrafts}
                    >
                      Save All
                    </button>
                  </div>
                </div>
                <div className="draft-list">
                  {parsedDrafts.map((draft, idx) => (
                    <div className="draft-card" key={`${draft.title}-${idx}`}>
                      <div className="draft-header">
                        <div style={{ flex: 1 }}>
                          <input
                            className="date-input"
                            style={{ width: "100%", fontWeight: 600 }}
                            value={draft.title}
                            onChange={(e) => {
                              const nextTitle = e.target.value;
                              setParsedDrafts((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, title: nextTitle } : item
                                )
                              );
                            }}
                          />
                          <div className="task-meta">
                            <span className={`badge badge-${draft.priority}`}>{draft.priority}</span>
                            <span className="tag-chip">Date: {draft.work_date}</span>
                            {draft.estimated_minutes && (
                              <span className="tag-chip">{draft.estimated_minutes}m</span>
                            )}
                            {draft.tags.map((tag) => (
                              <span className="tag-chip" key={tag}>
                                #{tag}
                              </span>
                            ))}
                          </div>
                        </div>
                        <div className="task-actions">
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => handleSaveDraft(idx)}
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              setParsedDrafts((prev) => prev.filter((_, i) => i !== idx))
                            }
                          >
                            Discard
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-header">
              <h2 className="card-title">Tasks for {workDate}</h2>
              <div className="filters-row">
                <select
                  className="select"
                  aria-label="Filter by status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as TaskStatus | "all")}
                >
                  <option value="all">All statuses</option>
                  <option value="todo">Todo</option>
                  <option value="in_progress">In Progress</option>
                  <option value="done">Done</option>
                </select>
                <select
                  className="select"
                  aria-label="Filter by priority"
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value as TaskPriority | "all")}
                >
                  <option value="all">All priorities</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </div>
            </div>

            {loadingTasks ? (
              <div className="empty-state">Loading tasks...</div>
            ) : filteredTasks.length === 0 ? (
              <div className="empty-state">
                No tasks match this view. Add one above or switch workdays.
              </div>
            ) : (
              <div className="task-list">
                {filteredTasks.map((task) => {
                  const dueTime = formatDueTime(task.due_at);
                  const isEditing = editingId === task.id;
                  return (
                    <div
                      key={task.id}
                      className={`task-item ${task.status === "done" ? "done" : ""}`}
                    >
                      <div className="task-row">
                        <input
                          type="checkbox"
                          className="task-checkbox"
                          checked={task.status === "done"}
                          onChange={() => handleToggleDone(task)}
                          aria-label={`Mark ${task.title} as done`}
                        />

                        <div className="task-body">
                          {isEditing ? (
                            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                              <input
                                className="date-input"
                                value={editTitle}
                                onChange={(e) => setEditTitle(e.target.value)}
                              />
                              <input
                                className="date-input"
                                placeholder="Notes (optional)"
                                value={editNotes}
                                onChange={(e) => setEditNotes(e.target.value)}
                              />
                              <div className="task-actions">
                                <select
                                  className="select"
                                  value={editPriority}
                                  onChange={(e) =>
                                    setEditPriority(e.target.value as TaskPriority)
                                  }
                                >
                                  <option value="high">High</option>
                                  <option value="medium">Medium</option>
                                  <option value="low">Low</option>
                                </select>
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={() => handleSaveEdit(task.id)}
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => setEditingId(null)}
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <p className="task-title">{task.title}</p>
                              {task.notes && <p className="task-notes">{task.notes}</p>}
                              <div className="task-meta">
                                <span className={`badge badge-${task.priority}`}>
                                  {task.priority}
                                </span>
                                <button
                                  type="button"
                                  className={`badge badge-${task.status}`}
                                  style={{ border: "none", cursor: "pointer" }}
                                  onClick={() => handleCycleStatus(task)}
                                  title="Click to cycle status: todo → in_progress → done"
                                >
                                  {task.status.replace("_", " ")}
                                </button>
                                {task.estimated_minutes && (
                                  <span className="tag-chip">{task.estimated_minutes}m</span>
                                )}
                                {dueTime && <span className="tag-chip">Due {dueTime}</span>}
                                {task.tags.map((tag) => (
                                  <span className="tag-chip" key={tag}>
                                    #{tag}
                                  </span>
                                ))}
                              </div>
                            </>
                          )}
                        </div>

                        {!isEditing && (
                          <div className="task-actions">
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => startEditing(task)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => handleDelete(task.id)}
                            >
                              Delete
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </main>

        <aside>
          <section className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Daily Work Summary</h2>
                {summary && (
                  <span
                    className={`badge badge-${summary.generation_source}`}
                    style={{ marginTop: 4 }}
                  >
                    Source: {summary.generation_source}
                  </span>
                )}
              </div>

              <div className="task-actions">
                {summary && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={handleCopyMarkdown}
                  >
                    {copiedMarkdown ? "Copied!" : "Copy MD"}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={generatingSummary}
                  onClick={handleGenerateSummary}
                >
                  {generatingSummary ? "Generating..." : summary ? "Refresh Summary" : "Generate Summary"}
                </button>
              </div>
            </div>

            {!summary ? (
              <div className="empty-state">
                Generate an end-of-day rollup for <strong>{workDate}</strong> to see metrics,
                highlights, carryover items, and tomorrow&apos;s priorities.
              </div>
            ) : (
              <div>
                <div className="metrics-grid">
                  <div className="metric-box">
                    <div className="metric-label">Completion</div>
                    <div className="metric-value">
                      {summary.metrics.completed_tasks}/{summary.metrics.total_tasks} (
                      {Math.round(summary.metrics.completion_rate * 100)}%)
                    </div>
                  </div>
                  <div className="metric-box">
                    <div className="metric-label">Minutes Done</div>
                    <div className="metric-value">
                      {summary.metrics.total_estimated_minutes_done}m
                    </div>
                  </div>
                </div>

                <div className="summary-prose">{summary.summary_markdown}</div>

                <div className="summary-section">
                  <h4>Highlights</h4>
                  {summary.highlights.length === 0 ? (
                    <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--text-muted)" }}>
                      No completed highlights yet.
                    </p>
                  ) : (
                    <ul>
                      {summary.highlights.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="summary-section">
                  <h4>Blockers / Carryover</h4>
                  {summary.blockers_or_carryover.length === 0 ? (
                    <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--text-muted)" }}>
                      Nothing carried over.
                    </p>
                  ) : (
                    <ul>
                      {summary.blockers_or_carryover.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="summary-section">
                  <h4>Tomorrow Priorities</h4>
                  {summary.tomorrow_priorities.length === 0 ? (
                    <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--text-muted)" }}>
                      No carryover priorities queued.
                    </p>
                  ) : (
                    <ul>
                      {summary.tomorrow_priorities.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

export default App;
