# AGENTS.md

研究チーム内で使う「Recording」日程調整Webアプリ。要件の詳細は `README.md` を参照（正）。

## 技術スタック

- Next.js 15 (App Router) / TypeScript (strict)
- Prisma + PostgreSQL（`prisma/schema.prisma`）
- 認証: Auth.js v5 (Google OAuth)（`src/auth.ts`）
- スタイル: Tailwind CSS v4
- テスト: Vitest（`src/**/*.test.ts`）

## 主要コマンド

```bash
docker compose up -d        # PostgreSQL 起動
npm run db:migrate          # マイグレーション適用（開発）
npm run dev                 # 開発サーバー
npm run lint
npm run test
npm run build               # 変更後は型・ビルドも確認する
```

## ディレクトリ

- `src/app/` … ページ（App Router）と `api/` 配下のRoute Handlers
- `src/components/` … UIコンポーネント
- `src/lib/` … ビジネスロジック（日程抽出 `scheduling.ts`、予約 `booking.ts`、ICS生成 `ics.ts` など）
- `src/lib/__tests__/` … 単体テスト
- `prisma/` … スキーマ・マイグレーション・シード

## 実装上のルール

- タイムゾーンは **JST（Asia/Tokyo）固定**。日時計算は `src/lib/jst.ts` の関数を使い、独自にオフセットを扱わない。
- 今回は単一プロジェクト。7名の話者から固定7チーム（各4名）を手動登録し、順不同で各12セッション、計84件の完了を目指す。詳細は `docs/workflow.md` を参照する。
- 参加可能日時は **10分刻み・1枠20分以上・同じ日の09:00〜22:00のみ**（判定は `src/lib/jst.ts` の `isWithinAvailabilityHours`）。録音は **開始5分刻み・本番20分**。準備・片付けのバッファは計算に含めない。
- 話者4名とは別に、管理者が常時1名以上立ち会う。交代可。全チームで同時録音を禁止し、録音間に最低5分の休憩を確保する。
- 話者ごとに全チーム合計で1日最大6セッション。失敗した回も含める。再収録は同一チーム・番号・トピックで調整し、成功時のみ進捗に1件加算する。
- 確定済みの予約は維持し、予定変更時に未確定分を再計算する。総セッション数の最大化、延べ参加日数の最小化、完了日時の早さ、待機時間の短さの順に優先する。
- 開始まで12時間未満の枠は自動提案しない。参加者全員に直接確認した管理者だけが期限を例外扱いできる。候補承認・手動確定・日時変更のいずれでも、APIで全制約を再検証する。
- トピック名・説明と結果管理は管理者専用。参加者向けの画面・API・通知にトピックを含めない。初回公開でメール配信やリマインダー設定を必須にしない。Slack自動通知は対象外。
- 管理者専用操作（Recordingの作成・編集・確定・変更・キャンセル・中止、権限付与、管理画面）は **APIルート側で必ず権限チェック** する。UIの非表示だけに頼らない。
- 入力値は `src/lib/validation.ts`（zod）で検証する。
- DBスキーマを変えたら `prisma/migrations/` にマイグレーションを作成し、コミットに含める。
- `.md`ファイルに記述するときに，記述が長くなるときには<description></description>を用いてトグル形式にすること

## 秘密情報

- `.env` は Git 管理外。APIキー・`AUTH_SECRET`・SMTPパスワード等をコード・コミット・ログに含めない。
- 新しい環境変数は `.env.example` に追記する（値はダミーにする）。

## Git 運用

- ブランチ
  - `main`: 安定版。直接コミットしない。
  - `dev`: 統合ブランチ。作業の基点。
  - 作業は `dev` から `feature/<内容>`（修正は `fix/<内容>`）を切り、完了後に `dev` へマージする。
- コミットメッセージは既存履歴に合わせ、`type: 日本語の要約` 形式にする（例: `fix: 要件定義`）。
  - type: `feat` / `fix` / `docs` / `refactor` / `test` / `chore`
- 1コミットには1つの論理的な変更だけを含める。
- 共有ブランチ（`main` / `dev`）への force push は禁止。
- `.env`・`node_modules/`・`.next/` などは `git add` しない（`.gitignore` で除外済みか確認してからステージする）。
- コミット・push は、ユーザーが依頼したときだけ行う。

## 作業の進め方

- 変更後は少なくとも `npm run lint` と `npm run test` を実行し、結果を報告する。実行できなかった場合は理由を書く。
- 生成物（`.next/`、`node_modules/`、`next-env.d.ts`）は手で編集しない。
- 既存の要件（README.md）と矛盾する実装を見つけたら、勝手に仕様を変えず報告する。
