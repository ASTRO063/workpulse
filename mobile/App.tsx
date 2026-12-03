import * as Clipboard from "expo-clipboard";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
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
  getApiBaseUrl,
  parseTasksWithAI,
  updateTask,
} from "./src/api";

type ActiveTab = "tasks" | "summary";

function formatSummaryMarkdown(summary: DailySummaryResponse): string {
  const lines: string[] = [
    `# WorkPulse Daily Summary (${summary.work_date})`,
    "",
    `- Completed: ${summary.metrics.completed_tasks}/${summary.metrics.total_tasks} (${Math.round(summary.metrics.completion_rate * 100)}%)`,
    `- Minutes Done: ${summary.metrics.total_estimated_minutes_done}m`,
    `- Source: ${summary.generation_source.toUpperCase()}`,
    "",
    summary.summary_markdown,
  ];
  if (summary.highlights.length > 0) {
    lines.push("", "## Highlights", ...summary.highlights.map((h) => `- ${h}`));
  }
  if (summary.blockers_or_carryover.length > 0) {
    lines.push(
      "",
      "## Blockers / Carryover",
      ...summary.blockers_or_carryover.map((b) => `- ${b}`)
    );
  }
  if (summary.tomorrow_priorities.length > 0) {
    lines.push(
      "",
      "## Tomorrow Priorities",
      ...summary.tomorrow_priorities.map((p) => `- ${p}`)
    );
  }
  return lines.join("\n");
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("tasks");
  const [workDate, setWorkDate] = useState<string>(() =>
    getLocalTodayDateString()
  );
  const [tasks, setTasks] = useState<Task[]>([]);
  const [prevDayIncompleteCount, setPrevDayIncompleteCount] =
    useState<number>(0);
  const [loadingTasks, setLoadingTasks] = useState<boolean>(false);

  const [quickInput, setQuickInput] = useState<string>("");
  const [quickPriority, setQuickPriority] = useState<TaskPriority>("medium");
  const [submittingTask, setSubmittingTask] = useState<boolean>(false);
  const [parsingAI, setParsingAI] = useState<boolean>(false);
  const [parseSource, setParseSource] = useState<GenerationSource | null>(null);
  const [parsedDrafts, setParsedDrafts] = useState<ParsedTaskDraft[]>([]);

  const [summary, setSummary] = useState<DailySummaryResponse | null>(null);
  const [generatingSummary, setGeneratingSummary] = useState<boolean>(false);
  const [copiedSummary, setCopiedSummary] = useState<boolean>(false);

  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const prevWorkDate = useMemo(
    () => formatWorkDateOffset(workDate, -1),
    [workDate]
  );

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
      setPrevDayIncompleteCount(
        prevTasks.filter((t) => t.status !== "done").length
      );
      setSummary(existingSummary);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Network error loading tasks.";
      setErrorBanner(`${message} (API: ${getApiBaseUrl()})`);
    } finally {
      setLoadingTasks(false);
    }
  }, [workDate, prevWorkDate]);

  useEffect(() => {
    void loadDayData();
  }, [loadDayData]);

  const completedCount = useMemo(
    () => tasks.filter((t) => t.status === "done").length,
    [tasks]
  );

  async function handleQuickAdd() {
    const trimmed = quickInput.trim();
    if (!trimmed) return;
    setSubmittingTask(true);
    setErrorBanner(null);
    try {
      await createTask({
        title: trimmed,
        priority: quickPriority,
        work_date: workDate,
      });
      setQuickInput("");
      await loadDayData();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to create task."
      );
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
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to parse with AI."
      );
    } finally {
      setParsingAI(false);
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
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to save drafts."
      );
    }
  }

  async function handleSaveSingleDraft(index: number) {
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
      setParsedDrafts((prev) => prev.filter((_, i) => i !== index));
      await loadDayData();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to save draft."
      );
    }
  }

  async function handleToggleDone(task: Task) {
    const nextStatus: TaskStatus = task.status === "done" ? "todo" : "done";
    setErrorBanner(null);
    try {
      const updated = await updateTask(task.id, { status: nextStatus });
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to update task."
      );
    }
  }

  async function handleCycleStatus(task: Task) {
    const nextStatus = getNextTaskStatus(task.status);
    setErrorBanner(null);
    try {
      const updated = await updateTask(task.id, { status: nextStatus });
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to cycle task status."
      );
    }
  }

  async function handleDeleteTask(taskId: string) {
    setErrorBanner(null);
    try {
      await deleteTask(taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to delete task."
      );
    }
  }

  async function handleCarryover() {
    setErrorBanner(null);
    try {
      await carryoverTasks({ from_date: prevWorkDate, to_date: workDate });
      await loadDayData();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to carry over tasks."
      );
    }
  }

  async function handleGenerateSummary() {
    setGeneratingSummary(true);
    setErrorBanner(null);
    try {
      const result = await generateDailySummary(workDate);
      setSummary(result);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to generate summary."
      );
    } finally {
      setGeneratingSummary(false);
    }
  }

  async function handleCopySummary() {
    if (!summary) return;
    await Clipboard.setStringAsync(formatSummaryMarkdown(summary));
    setCopiedSummary(true);
    setTimeout(() => setCopiedSummary(false), 2000);
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="dark" />
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
      >
        <View style={styles.headerCard}>
          <View style={styles.headerTopRow}>
            <View>
              <Text style={styles.brandTitle}>WorkPulse</Text>
              <Text style={styles.brandSubtitle}>Daily AI Work Tracker</Text>
            </View>
            <View style={styles.ratioPill}>
              <Text style={styles.ratioText}>
                {completedCount}/{tasks.length} done
              </Text>
            </View>
          </View>

          <View style={styles.dateRow}>
            <Pressable
              style={styles.smallBtn}
              onPress={() => setWorkDate(formatWorkDateOffset(workDate, -1))}
            >
              <Text style={styles.smallBtnText}>← Prev</Text>
            </Pressable>
            <Text style={styles.dateLabel}>{workDate}</Text>
            <Pressable
              style={styles.smallBtn}
              onPress={() => setWorkDate(formatWorkDateOffset(workDate, 1))}
            >
              <Text style={styles.smallBtnText}>Next →</Text>
            </Pressable>
            <Pressable
              style={styles.smallBtn}
              onPress={() => setWorkDate(getLocalTodayDateString())}
            >
              <Text style={styles.smallBtnText}>Today</Text>
            </Pressable>
          </View>

          <View style={styles.tabRow}>
            <Pressable
              style={[
                styles.tabBtn,
                activeTab === "tasks" && styles.tabBtnActive,
              ]}
              onPress={() => setActiveTab("tasks")}
            >
              <Text
                style={[
                  styles.tabText,
                  activeTab === "tasks" && styles.tabTextActive,
                ]}
              >
                Tasks ({tasks.length})
              </Text>
            </Pressable>
            <Pressable
              style={[
                styles.tabBtn,
                activeTab === "summary" && styles.tabBtnActive,
              ]}
              onPress={() => setActiveTab("summary")}
            >
              <Text
                style={[
                  styles.tabText,
                  activeTab === "summary" && styles.tabTextActive,
                ]}
              >
                Daily Summary
              </Text>
            </Pressable>
          </View>
        </View>

        {errorBanner && (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{errorBanner}</Text>
            <Pressable onPress={() => setErrorBanner(null)}>
              <Text style={styles.dismissText}>Dismiss</Text>
            </Pressable>
          </View>
        )}

        {prevDayIncompleteCount > 0 && (
          <View style={styles.carryoverBanner}>
            <Text style={styles.carryoverText}>
              {prevDayIncompleteCount} open task(s) from {prevWorkDate}
            </Text>
            <Pressable style={styles.primarySmBtn} onPress={handleCarryover}>
              <Text style={styles.primaryBtnText}>Carry Over</Text>
            </Pressable>
          </View>
        )}

        {activeTab === "tasks" ? (
          <>
            <View style={styles.card}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Smart Quick-Add</Text>
                {parseSource && (
                  <View
                    style={[
                      styles.sourcePill,
                      parseSource === "slm"
                        ? styles.sourceSlm
                        : styles.sourceFallback,
                    ]}
                  >
                    <Text style={styles.sourcePillText}>
                      AI: {parseSource.toUpperCase()}
                    </Text>
                  </View>
                )}
              </View>

              <TextInput
                style={styles.textArea}
                multiline
                placeholder="e.g. Finish FastAPI auth middleware tomorrow by 11am, high priority, 90m"
                value={quickInput}
                onChangeText={setQuickInput}
              />

              <View style={styles.priorityPickerRow}>
                {(["high", "medium", "low"] as TaskPriority[]).map((level) => (
                  <Pressable
                    key={level}
                    style={[
                      styles.priorityChip,
                      quickPriority === level && styles.priorityChipActive,
                    ]}
                    onPress={() => setQuickPriority(level)}
                  >
                    <Text
                      style={[
                        styles.priorityChipText,
                        quickPriority === level &&
                          styles.priorityChipTextActive,
                      ]}
                    >
                      {level.toUpperCase()}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <View style={styles.actionRow}>
                <Pressable
                  style={styles.secondaryBtn}
                  disabled={submittingTask || !quickInput.trim()}
                  onPress={handleQuickAdd}
                >
                  <Text style={styles.secondaryBtnText}>
                    {submittingTask ? "Adding..." : "Quick Add"}
                  </Text>
                </Pressable>
                <Pressable
                  style={styles.primaryBtn}
                  disabled={parsingAI || !quickInput.trim()}
                  onPress={handleAIParse}
                >
                  <Text style={styles.primaryBtnText}>
                    {parsingAI ? "Parsing..." : "AI Parse"}
                  </Text>
                </Pressable>
              </View>

              {parsedDrafts.length > 0 && (
                <View style={styles.draftsWrapper}>
                  <View style={styles.sectionHeader}>
                    <Text style={styles.subHeading}>
                      Parsed Drafts ({parsedDrafts.length})
                    </Text>
                    <Pressable
                      style={styles.primarySmBtn}
                      onPress={handleSaveAllDrafts}
                    >
                      <Text style={styles.primaryBtnText}>Save All</Text>
                    </Pressable>
                  </View>
                  {parsedDrafts.map((draft, idx) => (
                    <View
                      style={styles.draftCard}
                      key={`${draft.title}-${idx}`}
                    >
                      <Text style={styles.taskTitle}>{draft.title}</Text>
                      <View style={styles.metaRow}>
                        <Text style={styles.metaChip}>
                          {draft.priority.toUpperCase()}
                        </Text>
                        <Text style={styles.metaChip}>{draft.work_date}</Text>
                        {draft.estimated_minutes && (
                          <Text style={styles.metaChip}>
                            {draft.estimated_minutes}m
                          </Text>
                        )}
                      </View>
                      <View style={styles.draftActions}>
                        <Pressable
                          style={styles.primarySmBtn}
                          onPress={() => handleSaveSingleDraft(idx)}
                        >
                          <Text style={styles.primaryBtnText}>Save</Text>
                        </Pressable>
                        <Pressable
                          style={styles.smallBtn}
                          onPress={() =>
                            setParsedDrafts((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                        >
                          <Text style={styles.smallBtnText}>Discard</Text>
                        </Pressable>
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Tasks ({tasks.length})</Text>
              {loadingTasks ? (
                <ActivityIndicator style={{ marginVertical: 20 }} />
              ) : tasks.length === 0 ? (
                <Text style={styles.emptyText}>
                  No tasks for {workDate}. Add one above!
                </Text>
              ) : (
                tasks.map((task) => (
                  <View
                    key={task.id}
                    style={[
                      styles.taskCard,
                      task.status === "done" && styles.taskCardDone,
                    ]}
                  >
                    <Pressable onPress={() => handleToggleDone(task)}>
                      <Text
                        style={[
                          styles.taskTitle,
                          task.status === "done" && styles.taskTitleDone,
                        ]}
                      >
                        {task.status === "done" ? "☑ " : "☐ "}
                        {task.title}
                      </Text>
                    </Pressable>
                    {task.notes && (
                      <Text style={styles.taskNotes}>{task.notes}</Text>
                    )}

                    <View style={styles.metaRow}>
                      <Text style={styles.metaChip}>
                        {task.priority.toUpperCase()}
                      </Text>
                      <Pressable
                        style={styles.statusPill}
                        onPress={() => handleCycleStatus(task)}
                      >
                        <Text style={styles.statusPillText}>
                          {task.status.replace("_", " ").toUpperCase()}
                        </Text>
                      </Pressable>
                      {task.estimated_minutes && (
                        <Text style={styles.metaChip}>
                          {task.estimated_minutes}m
                        </Text>
                      )}
                      {task.tags.map((tag) => (
                        <Text style={styles.metaChip} key={tag}>
                          #{tag}
                        </Text>
                      ))}
                      <Pressable
                        style={styles.deleteBtn}
                        onPress={() => handleDeleteTask(task.id)}
                      >
                        <Text style={styles.deleteBtnText}>Delete</Text>
                      </Pressable>
                    </View>
                  </View>
                ))
              )}
            </View>
          </>
        ) : (
          <View style={styles.card}>
            <View style={styles.sectionHeader}>
              <View>
                <Text style={styles.sectionTitle}>Daily Work Summary</Text>
                {summary && (
                  <View
                    style={[
                      styles.sourcePill,
                      summary.generation_source === "slm"
                        ? styles.sourceSlm
                        : styles.sourceFallback,
                      { marginTop: 4 },
                    ]}
                  >
                    <Text style={styles.sourcePillText}>
                      Source: {summary.generation_source.toUpperCase()}
                    </Text>
                  </View>
                )}
              </View>
              <View style={styles.draftActions}>
                {summary && (
                  <Pressable style={styles.smallBtn} onPress={handleCopySummary}>
                    <Text style={styles.smallBtnText}>
                      {copiedSummary ? "Copied!" : "Copy MD"}
                    </Text>
                  </Pressable>
                )}
                <Pressable
                  style={styles.primarySmBtn}
                  disabled={generatingSummary}
                  onPress={handleGenerateSummary}
                >
                  <Text style={styles.primaryBtnText}>
                    {generatingSummary ? "Generating..." : "Generate"}
                  </Text>
                </Pressable>
              </View>
            </View>

            {!summary ? (
              <Text style={styles.emptyText}>
                Tap Generate to create the daily rollup for {workDate}.
              </Text>
            ) : (
              <View>
                <View style={styles.metricsRow}>
                  <View style={styles.metricBox}>
                    <Text style={styles.metricLabel}>Completed</Text>
                    <Text style={styles.metricValue}>
                      {summary.metrics.completed_tasks}/
                      {summary.metrics.total_tasks} (
                      {Math.round(summary.metrics.completion_rate * 100)}%)
                    </Text>
                  </View>
                  <View style={styles.metricBox}>
                    <Text style={styles.metricLabel}>Minutes Done</Text>
                    <Text style={styles.metricValue}>
                      {summary.metrics.total_estimated_minutes_done}m
                    </Text>
                  </View>
                </View>

                <Text style={styles.summaryProse}>
                  {summary.summary_markdown}
                </Text>

                <Text style={styles.listHeading}>Highlights</Text>
                {summary.highlights.length === 0 ? (
                  <Text style={styles.emptyListText}>No highlights yet.</Text>
                ) : (
                  summary.highlights.map((item, i) => (
                    <Text key={i} style={styles.bulletItem}>
                      • {item}
                    </Text>
                  ))
                )}

                <Text style={styles.listHeading}>Blockers / Carryover</Text>
                {summary.blockers_or_carryover.length === 0 ? (
                  <Text style={styles.emptyListText}>None</Text>
                ) : (
                  summary.blockers_or_carryover.map((item, i) => (
                    <Text key={i} style={styles.bulletItem}>
                      • {item}
                    </Text>
                  ))
                )}

                <Text style={styles.listHeading}>Tomorrow Priorities</Text>
                {summary.tomorrow_priorities.length === 0 ? (
                  <Text style={styles.emptyListText}>None</Text>
                ) : (
                  summary.tomorrow_priorities.map((item, i) => (
                    <Text key={i} style={styles.bulletItem}>
                      • {item}
                    </Text>
                  ))
                )}
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: "#f5f7fb" },
  container: { flex: 1 },
  content: { padding: 16, paddingBottom: 40, gap: 14 },
  headerCard: {
    backgroundColor: "#ffffff",
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    gap: 12,
  },
  headerTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  brandTitle: { fontSize: 22, fontWeight: "700", color: "#0f172a" },
  brandSubtitle: { fontSize: 13, color: "#475569" },
  ratioPill: {
    backgroundColor: "#eff6ff",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  ratioText: { color: "#2563eb", fontWeight: "700", fontSize: 13 },
  dateRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  dateLabel: { fontSize: 15, fontWeight: "600", color: "#0f172a" },
  tabRow: { flexDirection: "row", gap: 8 },
  tabBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: "#f1f5f9",
    alignItems: "center",
  },
  tabBtnActive: { backgroundColor: "#2563eb" },
  tabText: { fontSize: 14, fontWeight: "600", color: "#334155" },
  tabTextActive: { color: "#ffffff" },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    gap: 10,
  },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  sectionTitle: { fontSize: 17, fontWeight: "700", color: "#0f172a" },
  subHeading: { fontSize: 14, fontWeight: "700", color: "#0f172a" },
  textArea: {
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 10,
    padding: 12,
    minHeight: 74,
    textAlignVertical: "top",
    fontSize: 15,
    color: "#0f172a",
  },
  priorityPickerRow: { flexDirection: "row", gap: 8 },
  priorityChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#ffffff",
  },
  priorityChipActive: { backgroundColor: "#0f172a", borderColor: "#0f172a" },
  priorityChipText: { fontSize: 12, fontWeight: "600", color: "#334155" },
  priorityChipTextActive: { color: "#ffffff" },
  actionRow: { flexDirection: "row", gap: 10 },
  primaryBtn: {
    flex: 1,
    backgroundColor: "#2563eb",
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: "center",
  },
  secondaryBtn: {
    flex: 1,
    backgroundColor: "#f1f5f9",
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#cbd5e1",
  },
  primaryBtnText: { color: "#ffffff", fontWeight: "700", fontSize: 14 },
  secondaryBtnText: { color: "#0f172a", fontWeight: "600", fontSize: 14 },
  smallBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#ffffff",
  },
  smallBtnText: { fontSize: 12, fontWeight: "600", color: "#334155" },
  primarySmBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: "#2563eb",
  },
  errorBanner: {
    backgroundColor: "#fef2f2",
    borderColor: "#fecaca",
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 10,
  },
  errorText: { flex: 1, color: "#991b1b", fontSize: 13 },
  dismissText: { color: "#b91c1c", fontWeight: "700", fontSize: 13 },
  carryoverBanner: {
    backgroundColor: "#eff6ff",
    borderColor: "#bfdbfe",
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  carryoverText: { color: "#1e40af", fontWeight: "600", fontSize: 13 },
  sourcePill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  sourceSlm: { backgroundColor: "#ecfdf5" },
  sourceFallback: { backgroundColor: "#fff7ed" },
  sourcePillText: { fontSize: 11, fontWeight: "700", color: "#0f172a" },
  draftsWrapper: { marginTop: 8, gap: 8 },
  draftCard: {
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: "#93c5fd",
    backgroundColor: "#f8fbff",
    borderRadius: 10,
    padding: 12,
    gap: 8,
  },
  draftActions: { flexDirection: "row", gap: 8 },
  taskCard: {
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 10,
    padding: 12,
    gap: 6,
  },
  taskCardDone: { backgroundColor: "#f8fafc" },
  taskTitle: { fontSize: 15, fontWeight: "600", color: "#0f172a" },
  taskTitleDone: { textDecorationLine: "line-through", color: "#64748b" },
  taskNotes: { fontSize: 13, color: "#475569" },
  metaRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" },
  metaChip: {
    backgroundColor: "#f1f5f9",
    color: "#334155",
    fontSize: 11,
    fontWeight: "600",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  statusPill: {
    backgroundColor: "#eff6ff",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  statusPillText: { fontSize: 11, fontWeight: "700", color: "#1d4ed8" },
  deleteBtn: { marginLeft: "auto" },
  deleteBtnText: { color: "#b91c1c", fontSize: 12, fontWeight: "600" },
  emptyText: {
    textAlign: "center",
    color: "#64748b",
    paddingVertical: 20,
    fontSize: 14,
  },
  metricsRow: { flexDirection: "row", gap: 10 },
  metricBox: {
    flex: 1,
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 10,
    padding: 10,
  },
  metricLabel: { fontSize: 11, color: "#64748b", fontWeight: "600" },
  metricValue: { fontSize: 16, fontWeight: "700", color: "#0f172a", marginTop: 2 },
  summaryProse: {
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#e2e8f0",
    borderRadius: 10,
    padding: 12,
    fontSize: 14,
    color: "#0f172a",
    marginTop: 8,
  },
  listHeading: {
    fontSize: 13,
    fontWeight: "700",
    color: "#475569",
    marginTop: 10,
    textTransform: "uppercase",
  },
  bulletItem: { fontSize: 14, color: "#0f172a", marginTop: 3 },
  emptyListText: { fontSize: 13, color: "#64748b", marginTop: 2 },
});
