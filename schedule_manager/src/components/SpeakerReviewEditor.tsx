"use client";

import Link from "next/link";
import { useState, useEffect } from "react";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import { saveReview } from "@/app/reviews/actions";

type Segment = {
  id: string;
  startMs: number;
  endMs: number;
  asrText: string;
  correctedText: string | null;
  reviewedAt: Date | null;
};
function timestamp(ms: number) {
  return [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}

function Clip({ id }: { id: string }) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = "";
    fetch("/api/reviews/" + id + "/audio", {
      signal: controller.signal,
      cache: "no-store",
    })
      .then((res) => {
        if (!res.ok || !res.headers.get("content-type")?.startsWith("audio/"))
          throw Error();
        return res.blob();
      })
      .then((blob) => {
        if (!controller.signal.aborted) {
          objectUrl = URL.createObjectURL(blob);
          setUrl(objectUrl);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, retry]);
  if (failed)
    return (
      <button
        className="text-sm text-red-700 underline"
        onClick={() => {
          setFailed(false);
          setUrl("");
          setRetry(retry + 1);
        }}
      >
        音声を読み込めません。再試行
      </button>
    );
  return url ? (
    <audio
      aria-label="自分の発話"
      controls
      src={url}
      className="w-full"
      onError={() => setFailed(true)}
    />
  ) : (
    <p className="text-sm text-slate-500">音声を読み込み中…</p>
  );
}

export function SpeakerReviewEditor({
  id,
  title,
  initial,
  version,
  submitted,
}: {
  id: string;
  title: string;
  initial: Segment[];
  version: number;
  submitted: boolean;
}) {
  const [rows, setRows] = useState(initial);
  const [index, setIndex] = useState(
    Math.max(
      0,
      initial.findIndex((r) => !r.reviewedAt),
    ),
  );
  const [rev, setRev] = useState(version);
  const [locked, setLocked] = useState(submitted);
  const row = rows[index];
  const saved = row.correctedText ?? row.asrText;
  const [text, setText] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = text !== saved;
  const done = rows.filter((r) => r.reviewedAt).length;
  const complete = done === rows.length;
  const button =
    "rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold disabled:opacity-40";
  const primary =
    "rounded-xl bg-indigo-600 px-5 py-3 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-40";

  useEffect(() => {
    if (!dirty) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function jump(i: number, list = rows) {
    setIndex(i);
    setText(list[i].correctedText ?? list[i].asrText);
  }
  async function save(submit: boolean) {
    if (busy || locked) return;
    if (submit && !window.confirm("提出後は編集できません。提出しますか？"))
      return;
    setBusy(true);
    setError("");
    try {
      const ok = await saveReview(
        id,
        submit
          ? { action: "submit", version: rev }
          : { action: "confirm", version: rev, segmentId: row.id, text },
      );
      if (!ok) {
        setError(
          "保存できませんでした。別の画面で更新された可能性があります。入力内容を控えて再読み込みしてください。",
        );
        return;
      }
      setRev(rev + 1);
      if (submit) {
        setLocked(true);
        return;
      }
      const updated = rows.map((r, i) =>
        i === index
          ? { ...r, correctedText: text.trim(), reviewedAt: new Date() }
          : r,
      );
      setRows(updated);
      let next = updated.findIndex((r, i) => i > index && !r.reviewedAt);
      if (next < 0) next = updated.findIndex((r) => !r.reviewedAt);
      jump(next < 0 ? index : next, updated);
    } catch {
      setError("通信に失敗しました。接続を確認して再試行してください。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link
        className="inline-flex items-center gap-2 text-sm font-semibold text-indigo-700"
        href="/reviews"
        onClick={(e) => {
          if (dirty && !confirm("未保存の修正を破棄しますか？"))
            e.preventDefault();
        }}
      >
        <ArrowLeft size={16} />
        文字起こしレビュー
      </Link>
      <h1 className="text-xl font-bold">{title}</h1>
      <div className="flex items-center gap-4 text-sm" aria-live="polite">
        <progress
          className="h-2 min-w-0 flex-1 accent-indigo-600"
          value={done}
          max={rows.length}
        />
        {done} / {rows.length} 発話を確認
      </div>
      {locked && (
        <p className="flex items-center gap-2 rounded-xl bg-emerald-50 p-4 font-semibold text-emerald-800">
          <CheckCircle2 size={20} />
          提出済みです。ご協力ありがとうございました。
        </p>
      )}
      <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
        <div className="flex items-center justify-between text-sm">
          <select
            aria-label="発話を選択"
            className="rounded-lg border border-slate-200 p-2"
            disabled={dirty || busy}
            value={index}
            onChange={(e) => jump(Number(e.target.value))}
          >
            {rows.map((r, i) => (
              <option key={r.id} value={i}>
                発話 {i + 1} ・ {r.reviewedAt ? "確認済み" : "未確認"}
              </option>
            ))}
          </select>
          <span className="tabular-nums text-slate-500">
            {timestamp(row.startMs)} – {timestamp(row.endMs)}
          </span>
        </div>
        <Clip key={row.id} id={row.id} />
        <div className="rounded-xl bg-slate-50 p-4">
          <h2 className="mb-2 text-xs font-semibold text-slate-500">
            自動文字起こし（原文）
          </h2>
          <p className="whitespace-pre-wrap break-words">
            {row.asrText || "（認識結果なし）"}
          </p>
        </div>
        <label className="block text-sm font-bold">
          {locked ? "提出した内容" : "音声と違う箇所を修正してください"}
          <textarea
            className="mt-2 block w-full rounded-xl border border-slate-300 p-3 text-base font-normal focus:outline-indigo-500"
            rows={4}
            value={text}
            readOnly={locked || busy}
            maxLength={10000}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        {!locked && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            {dirty ? (
              <button
                disabled={busy}
                className={button}
                onClick={() => setText(saved)}
              >
                変更を取り消す
              </button>
            ) : (
              <span className="text-xs text-slate-500">
                確認するたびに保存されます
              </span>
            )}
            <button
              className={primary}
              disabled={busy || (!dirty && !!row.reviewedAt)}
              onClick={() => save(false)}
            >
              {dirty
                ? "修正を保存して確認"
                : row.reviewedAt
                  ? "確認済み"
                  : "この内容で確認"}
            </button>
          </div>
        )}
      </section>
      <div className="flex justify-between">
        <button
          className={button}
          disabled={busy || dirty || index === 0}
          onClick={() => jump(index - 1)}
        >
          前の発話
        </button>
        <button
          className={button}
          disabled={busy || dirty || index === rows.length - 1}
          onClick={() => jump(index + 1)}
        >
          次の発話
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {complete && !locked && (
        <button
          disabled={busy || dirty}
          onClick={() => save(true)}
          className={primary + " w-full"}
        >
          すべての確認を終えて提出
        </button>
      )}
    </div>
  );
}
