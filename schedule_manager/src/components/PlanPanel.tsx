"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useEffect } from "react";

interface Row {
  id: string;
  title: string;
  team?: string;
  state: string;
  at: string;
  proposal: string | null;
  supervisors: string;
  resultStart?: string | null;
  titleText: string;
  description: string;
  history: string[];
}
const input = "min-w-0 rounded-lg border border-slate-300 bg-white p-2";
const button =
  "rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50";
export function PlanPanel({
  rows,
  project,
}: {
  rows: Row[];
  project: { name: string; start: string; end: string } | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [filter, setFilter] = useState("すべて");
  useEffect(() => {
    const timer = setInterval(() => {
      if (
        !document.hidden &&
        !busy &&
        !document.querySelector("details[open],input:focus,textarea:focus")
      )
        router.refresh();
    }, 30000);
    return () => clearInterval(timer);
  }, [busy, router]);
  async function save(payload: object, url = "/api/admin/plan") {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok)
        throw new Error((await res.json()).error ?? "保存に失敗しました。");
      setMessage("保存しました。");
      router.refresh();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "通信に失敗しました。");
    } finally {
      setBusy(false);
    }
  }
  const visible = rows.filter(
    (r) =>
      filter === "すべて" ||
      (filter === "承認待ち"
        ? r.proposal
        : filter === "結果未入力"
          ? r.resultStart
          : r.state === filter),
  );
  return (
    <>
      <form
        className="flex flex-wrap items-end gap-3 rounded-xl bg-indigo-50 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save({
            action: "project",
            ...Object.fromEntries(new FormData(e.currentTarget)),
          });
        }}
      >
        <label className="grid flex-1 gap-1">
          プロジェクト名
          <input
            className={input}
            name="name"
            required
            maxLength={120}
            defaultValue={project?.name}
          />
        </label>
        <label className="grid gap-1">
          開始日
          <input
            className={input}
            type="date"
            name="start"
            required
            defaultValue={project?.start}
          />
        </label>
        <label className="grid gap-1">
          終了日
          <input
            className={input}
            type="date"
            name="end"
            required
            defaultValue={project?.end}
          />
        </label>
        <button className={button} disabled={busy}>
          期間を保存
        </button>
      </form>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-bold">セッション一覧 · JST</h2>
        <select
          className={input}
          aria-label="表示対象"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          {[
            "すべて",
            "承認待ち",
            "未確定",
            "確定",
            "結果未入力",
            "再収録",
            "完了",
            "中止",
          ].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <button className="text-indigo-700" onClick={() => router.refresh()}>
          日程案を更新
        </button>
        <Link href="/recordings/new" className="ml-auto text-indigo-700">
          ＋ セッション作成
        </Link>
      </div>
      {message && (
        <p
          role="status"
          className="sticky top-16 z-10 md:top-28 rounded-lg bg-slate-900 p-3 text-white"
        >
          {message}
        </p>
      )}
      {!project && (
        <p>録音対象期間を保存すると、12時間以上先の候補を提案します。</p>
      )}
      {!visible.length && <p>該当するセッションはありません。</p>}
      {visible.map((r) => (
        <article
          key={r.id}
          className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="flex flex-wrap items-center gap-3">
            <Link
              className="font-bold text-indigo-700"
              href={"/recordings/" + r.id}
            >
              {r.team} · {r.title}
            </Link>
            <span>
              {r.proposal ? "承認待ち" : r.state}　{r.at}
            </span>
            {r.supervisors && <span>立ち会い　{r.supervisors}</span>}
            {r.proposal && (
              <button
                disabled={busy}
                className={button + " ml-auto"}
                onClick={() =>
                  void save(
                    { startAt: r.proposal, proposalOnly: true },
                    "/api/recordings/" + r.id + "/booking",
                  )
                }
              >
                この日時で確定
              </button>
            )}
          </div>
          <details>
            <summary className="cursor-pointer text-slate-600">
              トピック · {r.titleText || "未登録"} ／ 録音結果{" "}
              {r.history.length}件
            </summary>
            <form
              className="mt-3 grid gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void save({
                  action: "topic",
                  id: r.id,
                  ...Object.fromEntries(new FormData(e.currentTarget)),
                });
              }}
            >
              <input
                className={input}
                aria-label="トピック名"
                name="title"
                placeholder="トピック名"
                required
                maxLength={200}
                defaultValue={r.titleText}
                readOnly={!!r.history.length}
              />
              <textarea
                className={input}
                name="description"
                aria-label="説明"
                placeholder="説明"
                maxLength={4000}
                defaultValue={r.description}
                readOnly={!!r.history.length}
              />
              {!r.history.length && (
                <button
                  disabled={busy}
                  className={button + " justify-self-start"}
                >
                  トピックを保存
                </button>
              )}
            </form>
            {r.history.map((text) => (
              <p key={text} className="mt-2 whitespace-pre-wrap">
                {text}
              </p>
            ))}
            {r.resultStart && (
              <form
                className="mt-4 grid gap-2 border-t pt-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  const data = new FormData(e.currentTarget);
                  if (window.confirm("この結果で記録しますか？"))
                    void save({
                      action: "result",
                      id: r.id,
                      start: r.resultStart,
                      success: data.get("result") === "done",
                      memo: data.get("memo"),
                    });
                }}
              >
                <select
                  className={input}
                  aria-label="録音結果"
                  name="result"
                  required
                  defaultValue=""
                >
                  <option value="">結果を選択</option>
                  <option value="done">完了</option>
                  <option value="retry">再収録</option>
                </select>
                <textarea
                  className={input}
                  name="memo"
                  placeholder="メモ（任意）"
                  maxLength={2000}
                />
                <button className={button} disabled={busy}>
                  結果を記録
                </button>
              </form>
            )}
          </details>
        </article>
      ))}
    </>
  );
}
