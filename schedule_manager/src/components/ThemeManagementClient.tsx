"use client";

import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  GripVertical,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getTeamColorClasses } from "@/lib/team-colors";

type ThemeStatus = "COMPLETED" | "BOOKED" | "RETRY" | "PENDING";

interface ThemeItem {
  kind: "topic" | "pending";
  id: string;
  order: number;
  title: string;
  description: string | null;
  pro: string;
  con: string;
  status: ThemeStatus;
  recordingId?: string;
  sessionNumber?: number | null;
  position?: number;
}

interface TeamThemeSummary {
  id: string;
  name: string;
  color: string;
  completedCount: number;
  bookedCount: number;
  retryCount: number;
  pendingCount: number;
  totalCount: number;
  items: ThemeItem[];
}

interface ThemesResponse {
  teams: TeamThemeSummary[];
  summary: {
    total: number;
    completed: number;
    booked: number;
    retry: number;
    pending: number;
  };
}

const MAX_THEMES_PER_TEAM = 12;

const STATUS_BADGE: Record<
  ThemeStatus,
  { label: string; emoji: string; className: string }
> = {
  COMPLETED: {
    label: "完了",
    emoji: "🟢",
    className: "border-emerald-200 bg-emerald-50 text-emerald-700",
  },
  BOOKED: {
    label: "予約済み",
    emoji: "🔵",
    className: "border-sky-200 bg-sky-50 text-sky-700",
  },
  RETRY: {
    label: "再録音",
    emoji: "🟠",
    className: "border-amber-200 bg-amber-50 text-amber-800",
  },
  PENDING: {
    label: "待機中",
    emoji: "⚪",
    className: "border-slate-200 bg-slate-100 text-slate-600",
  },
};

function extractErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") return fallback;
  const record = payload as Record<string, unknown>;
  if (Array.isArray(record.errors) && record.errors.length > 0) {
    return record.errors.map(String).join("\n");
  }
  if (typeof record.error === "string" && record.error.trim()) {
    return record.error;
  }
  if (typeof record.message === "string" && record.message.trim()) {
    return record.message;
  }
  return fallback;
}

export function ThemeManagementClient() {
  const [data, setData] = useState<ThemesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);

  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add form state
  const [newTitle, setNewTitle] = useState("");
  const [newPro, setNewPro] = useState("");
  const [newCon, setNewCon] = useState("");
  const [newDescription, setNewDescription] = useState("");

  // Inline edit state
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editPro, setEditPro] = useState("");
  const [editCon, setEditCon] = useState("");
  const [editDescription, setEditDescription] = useState("");

  // Drag-and-drop state (pending items only)
  const [draggingPosition, setDraggingPosition] = useState<number | null>(null);
  const [dragOverPosition, setDragOverPosition] = useState<number | null>(null);

  // CSV import state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvImporting, setCsvImporting] = useState(false);

  const loadThemes = useCallback(async (isInitial = false) => {
    if (isInitial) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }
    try {
      const res = await fetch("/api/admin/themes", { cache: "no-store" });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        setErrorMsg(
          extractErrorMessage(payload, "テーマ一覧の読み込みに失敗しました。"),
        );
        return;
      }
      const typed = payload as ThemesResponse;
      setData(typed);
      setSelectedTeamId((prev) => {
        if (prev && typed.teams.some((t) => t.id === prev)) return prev;
        return typed.teams[0]?.id ?? null;
      });
    } catch {
      setErrorMsg("通信エラーが発生しました。時間をおいて再度お試しください。");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadThemes(true);
  }, [loadThemes]);

  const selectedTeam = useMemo(() => {
    if (!data || data.teams.length === 0) return null;
    return (
      data.teams.find((t) => t.id === selectedTeamId) ?? data.teams[0] ?? null
    );
  }, [data, selectedTeamId]);

  const pendingItems = useMemo(() => {
    if (!selectedTeam) return [];
    return selectedTeam.items.filter(
      (item): item is ThemeItem & { position: number } =>
        item.kind === "pending" && typeof item.position === "number",
    );
  }, [selectedTeam]);

  const clearFeedback = () => {
    setSuccessMsg(null);
    setErrorMsg(null);
  };

  const postAction = async (
    body: Record<string, unknown>,
    successText: string,
    fallbackError: string,
  ): Promise<boolean> => {
    clearFeedback();
    setBusy(true);
    try {
      const res = await fetch("/api/admin/themes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, expectedTitles: pendingItems.map(item => item.title) }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        setErrorMsg(extractErrorMessage(payload, fallbackError));
        return false;
      }
      setSuccessMsg(successText);
      await loadThemes(false);
      return true;
    } catch {
      setErrorMsg("通信エラーが発生しました。");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTeam) return;
    const title = newTitle.trim();
    if (!title) {
      setErrorMsg("テーマ名を入力してください。");
      return;
    }
    const ok = await postAction(
      {
        action: "create",
        teamId: selectedTeam.id,
        title,
        pro: newPro.trim(),
        con: newCon.trim(),
        description: newDescription.trim(),
      },
      `「${title}」を ${selectedTeam.name} の待機キューに追加しました。`,
      "テーマの追加に失敗しました。",
    );
    if (ok) {
      setNewTitle("");
      setNewPro("");
      setNewCon("");
      setNewDescription("");
    }
  };

  const startEdit = (item: ThemeItem) => {
    clearFeedback();
    setEditingKey(item.id);
    setEditTitle(item.title);
    setEditPro(item.pro ?? "");
    setEditCon(item.con ?? "");
    setEditDescription(item.description ?? "");
  };

  const cancelEdit = () => {
    setEditingKey(null);
    setEditTitle("");
    setEditPro("");
    setEditCon("");
    setEditDescription("");
  };

  const handleSaveEdit = async (item: ThemeItem) => {
    if (!selectedTeam || typeof item.position !== "number") return;
    const title = editTitle.trim();
    if (!title) {
      setErrorMsg("テーマ名を入力してください。");
      return;
    }
    const ok = await postAction(
      {
        action: "update",
        teamId: selectedTeam.id,
        position: item.position,
        title,
        pro: editPro.trim(),
        con: editCon.trim(),
        description: editDescription.trim(),
      },
      `「${title}」を更新しました。`,
      "テーマの更新に失敗しました。",
    );
    if (ok) {
      cancelEdit();
    }
  };

  const handleDelete = async (item: ThemeItem) => {
    if (!selectedTeam || typeof item.position !== "number") return;
    if (
      !window.confirm(
        `待機中のテーマ「${item.title}」を削除しますか？\n削除後、後続の順番は自動的に詰められます。`,
      )
    ) {
      return;
    }
    const ok = await postAction(
      {
        action: "delete",
        teamId: selectedTeam.id,
        position: item.position,
      },
      `「${item.title}」を削除しました。`,
      "テーマの削除に失敗しました。",
    );
    if (ok && editingKey === item.id) {
      cancelEdit();
    }
  };

  const reorderPending = async (newOrderPositions: number[]) => {
    if (!selectedTeam || !data) return;
    const currentPositions = pendingItems.map((i) => i.position);
    if (
      newOrderPositions.length !== currentPositions.length ||
      newOrderPositions.every((pos, idx) => pos === currentPositions[idx])
    ) {
      return;
    }

    // Optimistic update
    const previousData = data;
    const pendingByPos = new Map(pendingItems.map((i) => [i.position, i]));
    const assignedItems = selectedTeam.items.filter((i) => i.kind === "topic");
    const reorderedPending = newOrderPositions
      .map((pos, idx) => {
        const item = pendingByPos.get(pos);
        if (!item) return null;
        return {
          ...item,
          order: assignedItems.length + idx + 1,
        };
      })
      .filter((i): i is ThemeItem & { position: number } => i !== null);

    setData({
      ...data,
      teams: data.teams.map((t) =>
        t.id === selectedTeam.id
          ? { ...t, items: [...assignedItems, ...reorderedPending] }
          : t,
      ),
    });

    const ok = await postAction(
      {
        action: "reorder",
        teamId: selectedTeam.id,
        positions: newOrderPositions,
      },
      `${selectedTeam.name} の待機順を更新しました。`,
      "待機順の並び替えに失敗しました。",
    );
    if (!ok) {
      setData(previousData);
    }
  };

  const movePendingByOffset = (position: number, offset: -1 | 1) => {
    const positions = pendingItems.map((i) => i.position);
    const fromIdx = positions.indexOf(position);
    const toIdx = fromIdx + offset;
    if (fromIdx < 0 || toIdx < 0 || toIdx >= positions.length) return;
    const next = [...positions];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    void reorderPending(next);
  };

  const handleDropOnPending = (targetPosition: number) => {
    setDragOverPosition(null);
    if (draggingPosition === null || draggingPosition === targetPosition) {
      setDraggingPosition(null);
      return;
    }
    const positions = pendingItems.map((i) => i.position);
    const fromIdx = positions.indexOf(draggingPosition);
    const toIdx = positions.indexOf(targetPosition);
    setDraggingPosition(null);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...positions];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    void reorderPending(next);
  };

  const handleImportCsv = async () => {
    if (!csvFile) {
      setErrorMsg("取り込むCSVファイルを選択してください。");
      return;
    }
    clearFeedback();
    setCsvImporting(true);
    setBusy(true);
    try {
      const csvText = await csvFile.text();
      const res = await fetch("/api/admin/themes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "import_csv", csv: csvText }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        setErrorMsg(
          extractErrorMessage(payload, "CSVの取り込みに失敗しました。"),
        );
        return;
      }
      const resultObj =
        payload && typeof payload === "object"
          ? (payload as { result?: { importedCount?: unknown } }).result
          : undefined;
      const importedCount =
        resultObj && typeof resultObj.importedCount === "number"
          ? resultObj.importedCount
          : null;
      setSuccessMsg(
        importedCount !== null && Number.isFinite(importedCount)
          ? `CSVを取り込みました（${importedCount}件）。`
          : `CSV「${csvFile.name}」を取り込みました。`,
      );
      setCsvFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      await loadThemes(false);
    } catch {
      setErrorMsg("CSVファイルの読み込みまたは送信に失敗しました。");
    } finally {
      setCsvImporting(false);
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[240px] items-center justify-center rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-600" />
        テーマ情報を読み込んでいます...
      </div>
    );
  }

  const summary = data?.summary ?? {
    total: 0,
    completed: 0,
    booked: 0,
    retry: 0,
    pending: 0,
  };
  const overallTarget = Math.max(summary.total, 84);
  const overallPercent =
    overallTarget > 0
      ? Math.min(100, Math.round((summary.completed / overallTarget) * 100))
      : 0;

  return (
    <div className="space-y-5">
      {/* Feedback banners */}
      {successMsg && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <p className="whitespace-pre-line">{successMsg}</p>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="rounded p-0.5 text-emerald-600 hover:bg-emerald-100"
            aria-label="閉じる"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <p className="whitespace-pre-line">{errorMsg}</p>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="rounded p-0.5 text-rose-600 hover:bg-rose-100"
            aria-label="閉じる"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Summary cards */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:col-span-2 lg:col-span-1">
          <div className="text-xs font-medium text-slate-500">全体進捗</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-2xl font-bold text-slate-900">
              {summary.completed}
            </span>
            <span className="text-xs font-medium text-slate-500">
              / {overallTarget} 完了
            </span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all"
              style={{ width: `${overallPercent}%` }}
            />
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            登録済み {summary.total} 件 ({overallPercent}%)
          </div>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 shadow-2xs">
          <div className="text-xs font-medium text-emerald-700">🟢 完了</div>
          <div className="mt-1 text-2xl font-bold text-emerald-800">
            {summary.completed}
          </div>
          <div className="mt-1 text-[11px] text-emerald-700/80">録音成功済み</div>
        </div>

        <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-4 shadow-2xs">
          <div className="text-xs font-medium text-sky-700">🔵 予約済み</div>
          <div className="mt-1 text-2xl font-bold text-sky-800">
            {summary.booked}
          </div>
          <div className="mt-1 text-[11px] text-sky-700/80">テーマ割当済み</div>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 shadow-2xs">
          <div className="text-xs font-medium text-amber-800">🟠 再録音</div>
          <div className="mt-1 text-2xl font-bold text-amber-900">
            {summary.retry}
          </div>
          <div className="mt-1 text-[11px] text-amber-800/80">
            同じテーマを維持
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 shadow-2xs">
          <div className="text-xs font-medium text-slate-600">⚪ 待機中</div>
          <div className="mt-1 text-2xl font-bold text-slate-800">
            {summary.pending}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            FIFOキュー待機中
          </div>
        </div>
      </section>

      {/* Team selector */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-800">
            チームを選択
          </h2>
          <button
            type="button"
            onClick={() => void loadThemes(false)}
            disabled={refreshing || busy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
            />
            再読み込み
          </button>
        </div>

        {!data || data.teams.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            チームが登録されていません。先に「チーム管理」からチームを作成してください。
          </div>
        ) : (
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
            {data.teams.map((team) => {
              const style = getTeamColorClasses(team.color);
              const isSelected = selectedTeam?.id === team.id;
              const target = Math.max(MAX_THEMES_PER_TEAM, team.totalCount);
              const pct = Math.min(
                100,
                Math.round((team.completedCount / target) * 100),
              );
              return (
                <button
                  key={team.id}
                  type="button"
                  onClick={() => {
                    setSelectedTeamId(team.id);
                    cancelEdit();
                    setDraggingPosition(null);
                    setDragOverPosition(null);
                  }}
                  aria-pressed={isSelected}
                  className={`rounded-xl border bg-white p-3 text-left transition ${
                    isSelected
                      ? "border-indigo-500 ring-2 ring-indigo-100"
                      : "border-slate-200 hover:border-slate-300 hover:bg-slate-50/70"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${style.dot}`} />
                    <span className="truncate text-sm font-bold text-slate-900">
                      {team.name}
                    </span>
                  </div>
                  <div className="mt-1.5 text-xs font-semibold text-slate-700">
                    {team.completedCount} / {MAX_THEMES_PER_TEAM} 完了
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] text-slate-500">
                    <span>予約 {team.bookedCount}</span>
                    <span>再 {team.retryCount}</span>
                    <span>待機 {team.pendingCount}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Selected team theme queue */}
      {selectedTeam && (
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
          <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50/60 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2.5">
              <span
                className={`h-3 w-3 rounded-full ${getTeamColorClasses(selectedTeam.color).dot}`}
              />
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {selectedTeam.name} のテーマキュー
                </h2>
                <p className="text-xs text-slate-500">
                  登録 {selectedTeam.totalCount} / {MAX_THEMES_PER_TEAM} 件（完了{" "}
                  {selectedTeam.completedCount} / 予約済み{" "}
                  {selectedTeam.bookedCount} / 再録音 {selectedTeam.retryCount}{" "}
                  / 待機中 {selectedTeam.pendingCount}）
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-500">
              待機中の行はドラッグまたは ↑↓ ボタンで並び替えできます
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="w-20 px-4 py-2.5">順番</th>
                  <th className="min-w-[200px] px-4 py-2.5">テーマ名</th>
                  <th className="min-w-[200px] px-4 py-2.5">賛成</th>
                  <th className="min-w-[200px] px-4 py-2.5">反対</th>
                  <th className="w-28 px-4 py-2.5">状態</th>
                  <th className="w-40 px-4 py-2.5 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {selectedTeam.items.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-8 text-center text-sm text-slate-500"
                    >
                      このチームにはまだテーマが登録されていません。下のフォームまたはCSV取り込みから追加できます。
                    </td>
                  </tr>
                ) : (
                  selectedTeam.items.map((item) => {
                    const badge = STATUS_BADGE[item.status];
                    const isPending =
                      item.kind === "pending" &&
                      typeof item.position === "number";
                    const isEditing = editingKey === item.id;
                    const pendingIdx = isPending
                      ? pendingItems.findIndex(
                          (p) => p.position === item.position,
                        )
                      : -1;
                    const isDragging =
                      isPending && draggingPosition === item.position;
                    const isDragOver =
                      isPending &&
                      dragOverPosition === item.position &&
                      draggingPosition !== item.position;

                    return (
                      <tr
                        key={item.id}
                        draggable={isPending && !isEditing && !busy}
                        onDragStart={(e) => {
                          if (!isPending || isEditing || busy) return;
                          setDraggingPosition(item.position!);
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData(
                            "text/plain",
                            String(item.position!),
                          );
                        }}
                        onDragOver={(e) => {
                          if (
                            !isPending ||
                            draggingPosition === null ||
                            draggingPosition === item.position
                          ) {
                            return;
                          }
                          e.preventDefault();
                          e.dataTransfer.dropEffect = "move";
                          setDragOverPosition(item.position!);
                        }}
                        onDragLeave={() => {
                          if (dragOverPosition === item.position) {
                            setDragOverPosition(null);
                          }
                        }}
                        onDrop={(e) => {
                          if (!isPending) return;
                          e.preventDefault();
                          handleDropOnPending(item.position!);
                        }}
                        onDragEnd={() => {
                          setDraggingPosition(null);
                          setDragOverPosition(null);
                        }}
                        className={`align-top transition ${
                          isDragging ? "opacity-40" : ""
                        } ${
                          isDragOver
                            ? "bg-indigo-50 ring-2 ring-inset ring-indigo-300"
                            : isPending
                              ? "hover:bg-slate-50/70"
                              : "bg-slate-50/30"
                        }`}
                      >
                        <td className="px-4 py-3 font-medium text-slate-700">
                          <div className="flex items-center gap-1.5">
                            {isPending && !isEditing ? (
                              <span
                                className="cursor-grab text-slate-400 hover:text-slate-600 active:cursor-grabbing"
                                title="ドラッグして並び替え"
                                aria-hidden
                              >
                                <GripVertical className="h-4 w-4" />
                              </span>
                            ) : (
                              <span className="inline-block w-4" />
                            )}
                            <span>{item.order}</span>
                          </div>
                        </td>

                        <td className="px-4 py-3">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              className="w-full rounded-lg border border-indigo-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                              placeholder="テーマ名"
                              disabled={busy}
                              maxLength={200}
                            />
                          ) : (
                            <div className="font-medium text-slate-900">
                              {item.title}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3 text-slate-600">
                          {isEditing ? (
                            <textarea
                              value={editPro}
                              onChange={(e) => setEditPro(e.target.value)}
                              rows={2}
                              className="w-full rounded-lg border border-indigo-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                              placeholder="賛成の視点（任意）"
                              disabled={busy}
                              maxLength={2000}
                            />
                          ) : item.pro ? (
                            <p className="whitespace-pre-line text-xs leading-relaxed">
                              {item.pro}
                            </p>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>

                        <td className="px-4 py-3 text-slate-600">
                          {isEditing ? (
                            <textarea
                              value={editCon}
                              onChange={(e) => setEditCon(e.target.value)}
                              rows={2}
                              className="w-full rounded-lg border border-indigo-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                              placeholder="反対の視点（任意）"
                              disabled={busy}
                              maxLength={2000}
                            />
                          ) : item.con ? (
                            <p className="whitespace-pre-line text-xs leading-relaxed">
                              {item.con}
                            </p>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>

                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold ${badge.className}`}
                          >
                            <span aria-hidden>{badge.emoji}</span>
                            {badge.label}
                          </span>
                          {item.sessionNumber != null && (
                            <div className="mt-1 text-[11px] text-slate-500">
                              第{item.sessionNumber}回
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3 text-right">
                          {isPending ? (
                            isEditing ? (
                              <div className="flex justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleSaveEdit(item)}
                                  disabled={busy}
                                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  保存
                                </button>
                                <button
                                  type="button"
                                  onClick={cancelEdit}
                                  disabled={busy}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                                >
                                  <X className="h-3.5 w-3.5" />
                                  取消
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    movePendingByOffset(item.position!, -1)
                                  }
                                  disabled={busy || pendingIdx <= 0}
                                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-30"
                                  title="上へ移動"
                                  aria-label={`${item.title} を上へ移動`}
                                >
                                  <ArrowUp className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    movePendingByOffset(item.position!, 1)
                                  }
                                  disabled={
                                    busy ||
                                    pendingIdx < 0 ||
                                    pendingIdx >= pendingItems.length - 1
                                  }
                                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-30"
                                  title="下へ移動"
                                  aria-label={`${item.title} を下へ移動`}
                                >
                                  <ArrowDown className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => startEdit(item)}
                                  disabled={busy}
                                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:bg-slate-50 hover:text-indigo-600 disabled:opacity-50"
                                  title="編集"
                                  aria-label={`${item.title} を編集`}
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDelete(item)}
                                  disabled={busy}
                                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                                  title="削除"
                                  aria-label={`${item.title} を削除`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )
                          ) : item.recordingId ? (
                            <Link
                              href={`/recordings/${item.recordingId}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-indigo-700 transition hover:bg-indigo-50"
                            >
                              録音詳細
                              <ExternalLink className="h-3 w-3" />
                            </Link>
                          ) : (
                            <span className="text-xs text-slate-400">
                              編集不可
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Add theme form */}
          <form
            onSubmit={handleCreate}
            className="border-t border-slate-200 bg-slate-50/70 p-4"
          >
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-800">
                  {selectedTeam.name} にテーマを追加
                </h3>
                <span className="text-xs text-slate-500">
                  {selectedTeam.totalCount} / {MAX_THEMES_PER_TEAM} 件
                </span>
              </div>

              {selectedTeam.totalCount >= MAX_THEMES_PER_TEAM ? (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  このチームは上限の{MAX_THEMES_PER_TEAM}
                  件に達しているため、新しいテーマを追加できません。待機中のテーマを削除すると追加できます。
                </p>
              ) : (
                <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-[1.2fr_1fr_1fr_auto] lg:items-end">
                  <div>
                    <label
                      htmlFor="new-theme-title"
                      className="mb-1 block text-xs font-medium text-slate-600"
                    >
                      テーマ名 <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="new-theme-title"
                      type="text"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="例: 最近のAIニュースについて"
                      disabled={busy}
                      maxLength={200}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="new-theme-pro"
                      className="mb-1 block text-xs font-medium text-slate-600"
                    >
                      賛成（任意）
                    </label>
                    <input
                      id="new-theme-pro"
                      type="text"
                      value={newPro}
                      onChange={(e) => setNewPro(e.target.value)}
                      placeholder="賛成側の視点"
                      disabled={busy}
                      maxLength={2000}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="new-theme-con"
                      className="mb-1 block text-xs font-medium text-slate-600"
                    >
                      反対（任意）
                    </label>
                    <input
                      id="new-theme-con"
                      type="text"
                      value={newCon}
                      onChange={(e) => setNewCon(e.target.value)}
                      placeholder="反対側の視点"
                      disabled={busy}
                      maxLength={2000}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:opacity-50"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy || !newTitle.trim()}
                    className="inline-flex h-[38px] items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white shadow-2xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" />
                    追加
                  </button>
                </div>
              )}
            </div>
          </form>
        </section>
      )}

      {/* CSV bulk import section */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-2.5">
            <div className="rounded-lg bg-indigo-50 p-2 text-indigo-600">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 sm:text-base">
                CSV一括取り込み
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                ヘッダー <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-slate-700">team,order,title,pro,con</code>（後方互換: <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-slate-700">team,order,title,description</code>）のUTF-8形式CSVを読み込みます。team に A〜G を指定すると Team A〜Team G に対応します。同名チームがある場合は完全一致を優先します。タイトルが空の行は無視され、重複テーマや1チーム12件超過がある場合は全体がエラーとして拒否されます。
              </p>
            </div>
          </div>

          <a
            href="/themes-template.csv"
            download
            className="inline-flex w-fit shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            テンプレートCSVをダウンロード
          </a>
        </div>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            disabled={busy || csvImporting}
            onChange={(e) => {
              setCsvFile(e.target.files?.[0] ?? null);
              clearFeedback();
            }}
            className="block w-full text-xs text-slate-600 file:mr-3 file:cursor-pointer file:rounded-lg file:border file:border-slate-200 file:bg-slate-50 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-100 disabled:opacity-50"
          />

          <button
            type="button"
            onClick={() => void handleImportCsv()}
            disabled={!csvFile || busy || csvImporting}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
          >
            {csvImporting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            CSVを取り込む
          </button>
        </div>
      </section>
    </div>
  );
}
