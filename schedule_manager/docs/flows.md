# 処理フロー（フロントエンドからバックエンドまで）

参加者と管理者の操作ごとに、画面からデータベースまでの処理の流れを図で示す。機能要件は [README](../README.md)、運用は [Recording の日程調整と録音の流れ](workflow.md) を参照。

図は Mermaid で記述する（GitHub 上でそのまま描画される）。用途ごとに次の記法を使う。

| 記法 | 用途 |
| --- | --- |
| フローチャート（`flowchart`） | 構成の概要と、画面遷移（ユーザージャーニー）。ひし形は権限チェックや入力エラーの分岐 |
| シーケンス図（`sequenceDiagram`） | 1つの操作について、ブラウザ → Route Handler → 認可 → zod → `src/lib` → Prisma/PostgreSQL の呼び出し順。`alt` / `opt` はエラー分岐 |
| 状態遷移図（`stateDiagram-v2`） | Recording（セッション）のステータスの変化 |

図中のファイルは `schedule_manager/src/` からの相対パス、時刻はすべて日本時間（Asia/Tokyo）で扱う。

## 1. 構成の概要

```mermaid
flowchart LR
  subgraph Client["ブラウザ（PC・スマートフォン）"]
    SC["Server Component のページ<br>app/**/page.tsx"]
    CC["Client Component<br>components/*.tsx"]
  end
  subgraph Next["Next.js 15 App Router（Vercel）"]
    PG["ページ描画<br>requireAuth / requireAdmin"]
    RH["Route Handlers<br>app/api/**/route.ts"]
    AU["Auth.js v5<br>auth.ts"]
    LIB["ビジネスロジック<br>lib/plan.ts・lib/recorder.ts など"]
  end
  G["Google OAuth"]
  DB[("PostgreSQL（Neon）<br>Prisma")]
  REC["録音サーバー<br>（収録用 Mac）"]
  SMTP["SMTP（任意）"]

  SC -- "HTML" --> PG
  CC -- "fetch JSON" --> RH
  PG --> AU
  RH --> AU
  AU <-- "OAuth 2.0" --> G
  AU -- "User・Account" --> DB
  PG --> LIB
  RH --> LIB
  LIB --> DB
  REC -- "Bearer RECORDER_API_TOKEN" --> RH
  LIB -. "リマインダー送信時のみ" .-> SMTP
```

- `src/middleware.ts` は無い。ページは Server Component 内の `requireAuth()` / `requireAdmin()`（`lib/auth-helpers.ts`）で、API は Route Handler 冒頭の `requireApiAuth()` / `requireApiAdmin()` で毎回確認する。
- セッションは JWT。`session` コールバックで毎回 DB からロールを読み直すため、権限変更は次のリクエストから反映される。
- 画面の更新は、Client Component が API を呼んだ後に `router.refresh()` で Server Component を再描画する方式で統一している。

## 2. ロールと権限

| 種別 | 判定 | 主な対象 | 失敗時 |
| --- | --- | --- | --- |
| 未ログイン | なし | `/login`、`/api/auth/*`、`/api/health` | — |
| 参加者（`PARTICIPANT`） | `requireAuth` / `requireApiAuth` | `/`、`/availability`、`/recordings/[id]`、`GET /api/recordings*`、`/api/availabilities*`（本人の枠のみ） | ページは `/login` へリダイレクト、API は 401 |
| 管理者（`ADMIN`） | `requireAdmin` / `requireApiAdmin` | `/admin/*`、`/recordings/new`、`/recordings/[id]/edit`、`/api/admin/*`、Recording の作成・編集・削除・確定・キャンセル・中止 | ページは `/` へリダイレクト、API は 403 |
| 録音サーバー | `requireRecorder`（`lib/recorder.ts`）。`Authorization: Bearer <RECORDER_API_TOKEN>` を定数時間比較。トークンは32文字以上 | `/api/recorder/sessions`、`/api/recorder/sessions/[id]/result` | 401 |
| 定期実行 | `CRON_SECRET`（`Authorization: Bearer` または `x-cron-secret`）、または管理者セッション | `/api/cron/reminders` | 401 |

- 初回ログインで `PARTICIPANT` として登録される。`ADMIN_EMAILS` に含まれるメールは `createUser` イベントと `signIn` コールバックで `ADMIN` に昇格する。
- トピック名・説明は管理者用の `/admin/plan` と録音サーバー API だけが読む。参加者が使う画面・API（ダッシュボード、録音詳細、`/api/recordings*`、`/api/availabilities*`）は `Topic` テーブルを参照しない。

## 3. 共通：ログイン

<details>
<summary>シーケンス図：Google ログインとセッション確立</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor U as 利用者
  participant B as ブラウザ（app/login/page.tsx）
  participant AU as Auth.js（/api/auth/[...nextauth]）
  participant G as Google OAuth
  participant DB as PostgreSQL（Prisma）

  U->>B: /login を開く
  opt すでにログイン済み
    B-->>U: / へリダイレクト
  end
  U->>B: 「Google でログイン」
  B->>AU: signIn("google", redirectTo "/")
  AU->>G: 認可リクエスト
  G-->>U: 同意画面
  U->>G: 同意
  G-->>AU: /api/auth/callback/google（認可コード）
  AU->>G: トークン・プロフィール取得
  AU->>DB: PrismaAdapter で Account・User を検索
  alt 初回ログイン
    AU->>DB: User 作成（role PARTICIPANT）
    opt ADMIN_EMAILS に含まれる
      AU->>DB: role を ADMIN に更新（createUser イベント）
    end
  else 管理者がメールで事前登録済み
    AU->>DB: 既存 User に Account を紐づけ（allowDangerousEmailAccountLinking）
  end
  AU->>DB: signIn コールバック：名前・画像・emailVerified を補完、ADMIN_EMAILS なら ADMIN に昇格
  AU-->>B: JWT セッション Cookie を発行して / へ
  B->>AU: 以降のリクエストごとに auth()
  AU->>DB: session コールバックで id・role・name・email を再取得
  alt DB に接続できない
    AU-->>B: error=Configuration（HTTP 500）
  end
```

</description>
</details>

## 4. 参加者のフロー

### 4.1 画面遷移

<details>
<summary>フローチャート：参加者のユーザージャーニー</summary>
<description>

```mermaid
flowchart TD
  S(["URL を開く"]) --> A{"ログイン済み？<br>requireAuth"}
  A -- "いいえ" --> L["/login<br>Google でログイン"]
  L --> A
  A -- "はい" --> D["/ ダッシュボード<br>DashboardClient<br>録音一覧・件数・自分の予定"]

  D --> AV["/availability<br>AvailabilityCalendar（週表示）"]
  D --> RD["/recordings/[id] 録音詳細<br>参加者・候補日時・確定日時"]
  D -. "URL を直接入力" .-> ADM["/admin/* ・ /recordings/new"]
  ADM --> R{"ADMIN？<br>requireAdmin"}
  R -- "いいえ" --> D

  AV --> OP{"操作"}
  OP -- "ドラッグ・タップで新規" --> C["POST /api/availabilities"]
  OP -- "枠を選んで変更" --> E["PATCH /api/availabilities/[id]"]
  OP -- "枠を選んで削除" --> X["DELETE /api/availabilities/[id]"]
  OP -- "前後の週へ移動" --> F["GET /api/availabilities?from&to"]

  C --> V{"zod 検証<br>10分刻み・20分以上<br>同日 09:00〜22:00"}
  E --> V
  V -- "NG" --> ERR["400 エラーメッセージを表示"]
  ERR --> AV
  V -- "OK" --> M["重なる・接する枠を結合して保存"]
  X --> W
  M --> W{"確定済みの録音・立ち会いを<br>カバーできなくなった？"}
  W -- "はい（PATCH・DELETE のみ判定）" --> WARN["警告を表示<br>管理者へ直接連絡を促す<br>予約は取り消さない"]
  W -- "いいえ" --> RF["カレンダーを再取得"]
  WARN --> RF
  F --> RF
  RF --> AV
```

</description>
</details>

### 4.2 参加可能日時の登録

参加可能日時はユーザー単位で保存し、所属する全チームで再利用する。カレンダーは 09:00〜22:00 の行だけを描画し、ブラウザ側でも終了が開始より後か・20分以上かを確認するが、正の判定はサーバーの zod で行う。

<details>
<summary>シーケンス図：参加可能日時の取得と新規登録（POST /api/availabilities）</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor U as 参加者
  participant B as ブラウザ（AvailabilityCalendar）
  participant RH as Route Handler<br>/api/availabilities
  participant AH as requireApiAuth
  participant Z as availabilityPayloadSchema（lib/validation.ts）
  participant J as lib/jst.ts
  participant DB as PostgreSQL（Prisma）

  Note over B: 初回表示は /availability の Server Component が今週分を取得して渡す
  U->>B: 週を移動
  B->>RH: GET ?from=YYYY-MM-DD&to=YYYY-MM-DD
  RH->>AH: セッション確認
  alt 未ログイン
    RH-->>B: 401
  end
  RH->>DB: 本人の Availability と、本人が話者または立ち会いの CONFIRMED 録音
  RH-->>B: 200 availabilities, confirmedRecordings（トピックは含まない）

  U->>B: ドラッグ・タップまたはモーダルで時刻を指定
  B->>B: jstDateTimeToUtc で JST の日付・時刻を UTC ISO 文字列に変換
  B->>RH: POST startAt, endAt
  RH->>AH: セッション確認
  alt 未ログイン
    RH-->>B: 401
  end
  RH->>Z: safeParse(body)
  Z->>J: isTenMinuteTick(start・end)
  Z->>J: isWithinAvailabilityHours(start, end)
  alt JSON 不正・10分刻みでない・終了が開始以前・20分未満・同日 09:00〜22:00 外
    RH-->>B: 400 最初の issue のメッセージ
    B-->>U: エラー表示
  end
  RH->>DB: BEGIN
  RH->>DB: 本人の枠のうち新しい枠と重なる・接するものを検索
  RH->>DB: それらを削除し、結合した1枠を作成
  RH->>DB: COMMIT
  RH-->>B: 201 availability
  B->>RH: GET（表示中の範囲を再取得）
```

</description>
</details>

### 4.3 参加可能日時の変更・削除と確定枠への影響

<details>
<summary>シーケンス図：変更（PATCH）・削除（DELETE /api/availabilities/[id]）</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor U as 参加者
  participant B as ブラウザ（AvailabilityCalendar のモーダル）
  participant RH as Route Handler<br>/api/availabilities/[id]
  participant AH as requireApiAuth
  participant Z as availabilityPayloadSchema
  participant BK as lib/booking.ts
  participant DB as PostgreSQL（Prisma）

  U->>B: 枠を選び「保存」または「削除」
  B->>RH: PATCH startAt, endAt ／ DELETE
  RH->>AH: セッション確認
  alt 未ログイン
    RH-->>B: 401
  end
  RH->>DB: Availability を id で取得
  alt 存在しない、または本人の枠ではない
    RH-->>B: 404
  end
  opt PATCH の場合
    RH->>Z: safeParse(body)
    alt 検証エラー
      RH-->>B: 400
    end
  end
  RH->>DB: 変更前の本人の全枠と、終了前の確定済み録音（話者または立ち会い）を取得
  alt PATCH
    RH->>DB: トランザクション内で重なる他の枠と結合して更新
  else DELETE
    RH->>DB: 枠を削除
  end
  RH->>DB: 変更後の本人の全枠を取得
  RH->>BK: findAvailabilityEditWarnings（変更範囲に掛かり、カバーされなくなった確定録音）
  RH-->>B: 200 availability または ok, warnings[]
  opt warnings がある
    B-->>U: 「確定枠をカバーできなくなりました。管理者に連絡してください」
  end
  Note over RH,DB: 予約は自動で取り消さない。管理者が変更・キャンセルする
```

</description>
</details>

### 4.4 録音一覧・詳細の閲覧

<details>
<summary>シーケンス図：ダッシュボードと録音詳細の表示</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor U as 参加者
  participant P as Server Component<br>app/page.tsx ・ app/recordings/[id]/page.tsx
  participant AH as requireAuth
  participant RS as lib/recording-service.ts
  participant PL as lib/plan.ts
  participant DB as PostgreSQL（Prisma）

  U->>P: / を開く
  P->>AH: セッション確認
  alt 未ログイン
    AH-->>U: /login へリダイレクト
  end
  P->>RS: getAllRecordingsSummary()
  RS->>DB: Recording・Team・参加者
  P-->>U: DashboardClient（件数、一覧、自分が参加する録音）

  U->>P: /recordings/[id] を開く
  P->>AH: セッション確認
  P->>RS: getRecordingDetailWithCandidates(id)
  RS->>DB: Recording・Team・参加者
  alt 見つからない
    P-->>U: 404
  end
  RS->>PL: loadContext(prisma, id)
  PL->>DB: Project・全 User の空き時間・他の CONFIRMED・Attempt
  RS->>PL: options(ctx, rec, now + 12時間)
  RS-->>P: 基本情報、参加者ごとの未来の空き枠数、候補日時
  P-->>U: 詳細（トピックなし）。ADMIN でなければ BookingControls と確定ボタンは表示しない
```

</description>
</details>

- 参加者向けの通知は初回公開では必須ではない。アプリ上の確定日時を確認する。

## 5. 管理者のフロー

### 5.1 画面遷移

<details>
<summary>フローチャート：管理者のユーザージャーニー</summary>
<description>

```mermaid
flowchart TD
  S(["ログイン"]) --> R{"role = ADMIN？<br>requireAdmin"}
  R -- "いいえ" --> PD["/ 参加者のダッシュボード"]
  R -- "はい" --> D["/ ダッシュボード"]

  D --> U["/admin 権限管理<br>AdminUsersTable"]
  D --> T["/admin/teams チーム管理<br>TeamManagementClient"]
  D --> N["/recordings/new セッション作成<br>RecordingForm"]
  D --> P["/admin/plan 録音計画<br>PlanPanel"]
  D --> BM["/admin/bookings 予約管理<br>BookingManagementClient"]
  D --> CAL["/admin/calendar カレンダー<br>AdminCalendar"]
  D --> NT["/admin/notifications 通知<br>NotificationsClient"]
  D --> AV["/availability 自分の空き時間"]

  U -- "昇格・解除" --> U1["PATCH /api/admin/users/[id]/role"]
  T -- "作成・編集・削除" --> T1["POST /api/admin/teams<br>PATCH・DELETE /api/admin/teams/[id]"]
  N -- "1〜12件まとめて作成" --> N1["POST /api/recordings"]
  P -- "対象期間・トピック・結果" --> P1["POST /api/admin/plan"]
  P -- "この日時で確定（日程案）" --> BK["POST /api/recordings/[id]/booking"]
  BM -- "手動確定・日時変更" --> BK
  BM -- "予約キャンセル" --> BD["DELETE /api/recordings/[id]/booking"]
  BM -- "中止・再開" --> ST["POST /api/recordings/[id]/status"]
  CAL --> C1["GET /api/admin/calendar"]
  NT -- "今すぐ実行" --> CR["POST /api/cron/reminders"]

  U1 --> CHK{"API 側で<br>requireApiAdmin"}
  T1 --> CHK
  N1 --> CHK
  P1 --> CHK
  BK --> CHK
  BD --> CHK
  ST --> CHK
  C1 --> CHK
  CHK -- "未ログイン" --> E401["401"]
  CHK -- "ADMIN 以外" --> E403["403"]
  CHK -- "OK" --> VAL{"zod 検証"}
  VAL -- "NG" --> E400["400"]
  VAL -- "OK" --> TX{"制約・競合チェック<br>（多くは Serializable トランザクション）"}
  TX -- "違反・競合" --> E409["409 画面を更新して再操作"]
  TX -- "OK" --> OK["200 / 201 → router.refresh()"]
```

</description>
</details>

日常の操作順は次のとおり。

1. `/admin` で立ち会い担当になるユーザーを管理者に昇格する。
2. `/admin/plan` で録音対象期間を保存する（未設定の間は日程案が出ない）。
3. `/admin/teams` で固定7チーム（各4名）を登録する。
4. `/recordings/new` でチームごとにセッションを作成し、`/admin/plan` の各行でトピックを登録する。
5. 話者と立ち会い管理者が空き時間を登録したら、`/admin/plan` の日程案を確認して確定する。
6. 録音後、`/admin/plan` で結果（完了・再収録）を記録する。録音サーバーから自動登録することもできる。

### 5.2 権限管理

<details>
<summary>シーケンス図：管理者への昇格と解除（PATCH /api/admin/users/[id]/role）</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as 管理者
  participant B as ブラウザ（AdminUsersTable）
  participant RH as Route Handler<br>/api/admin/users/[id]/role
  participant AH as requireApiAdmin
  participant Z as updateUserRoleSchema
  participant DB as PostgreSQL（Prisma）

  A->>B: 「管理者にする」または「参加者に戻す」
  B->>RH: PATCH role = ADMIN または PARTICIPANT
  RH->>AH: セッションとロール確認
  alt 未ログイン
    RH-->>B: 401
  else ADMIN 以外
    RH-->>B: 403
  end
  RH->>DB: 対象 User を取得
  alt 存在しない
    RH-->>B: 404
  end
  RH->>Z: safeParse(body)
  alt ロール指定が不正
    RH-->>B: 400
  end
  alt 自分自身の解除
    RH-->>B: 400
  else ADMIN_EMAILS の初期管理者の解除
    RH-->>B: 400
  end
  alt 昇格（ADMIN）
    RH->>DB: role を更新
  else 解除（PARTICIPANT）
    RH->>DB: BEGIN（Serializable）
    RH->>DB: 終了前の CONFIRMED 録音で supervisorIds に対象を含む件数
    alt 1件以上
      RH->>DB: ROLLBACK
      RH-->>B: 409 立ち会い予定を変更してから解除
    end
    RH->>DB: role を更新
    RH->>DB: COMMIT
    alt 直列化失敗（P2034）
      RH-->>B: 409 再読み込みして再操作
    end
  end
  RH-->>B: 200 user
  Note over RH,DB: 解除の確認と更新を同じトランザクションで行い、同時に確定された立ち会いを取りこぼさない
```

</description>
</details>

### 5.3 チーム登録

<details>
<summary>シーケンス図：チームの作成・編集（POST /api/admin/teams、PATCH /api/admin/teams/[id]）</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as 管理者
  participant B as ブラウザ（TeamManagementClient）
  participant RH as Route Handler<br>/api/admin/teams
  participant AH as requireApiAdmin
  participant Z as teamPayloadSchema
  participant TS as lib/team-service.ts
  participant DB as PostgreSQL（Prisma）

  A->>B: チーム名・色・既存メンバー・招待メール（未ログインの人）を入力
  B->>RH: POST（編集は PATCH /[id]）
  RH->>AH: セッションとロール確認
  alt 未ログイン・ADMIN 以外
    RH-->>B: 401 ・ 403
  end
  RH->>Z: safeParse(body)
  alt 検証エラー
    RH-->>B: 400
  end
  RH->>DB: BEGIN
  RH->>DB: 同名チームの有無
  alt 同名あり
    RH-->>B: 409
  end
  RH->>TS: resolveTeamMemberIds（招待メールは User を事前作成し、初回ログイン時に自動で紐づく）
  RH->>TS: checkFixedTeam（advisory lock 742016）
  alt 4名でない・7チーム超・話者7名超・既存チームとの共通話者が2名でない・所属4チーム超・録音のあるチームの話者変更
    RH-->>B: 409 TeamConstraintError のメッセージ
  end
  RH->>DB: Team と TeamMember を作成・更新
  RH->>DB: COMMIT
  RH-->>B: 201 ・ 200
  Note over B,RH: DELETE /[id] は録音が登録されていないチームのみ（それ以外は 409）
```

</description>
</details>

### 5.4 セッション作成

<details>
<summary>シーケンス図：セッションの一括作成（POST /api/recordings）</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as 管理者
  participant B as ブラウザ（RecordingForm）
  participant RH as Route Handler<br>/api/recordings
  participant AH as requireApiAdmin
  participant Z as recordingPayloadSchema
  participant PL as lib/plan.ts
  participant DB as PostgreSQL（Prisma）

  A->>B: タイトル・チーム・話者4名・作成数（1〜12）・場所・メモ
  B->>RH: POST durationMinutes 20, バッファ 0, teamId, participantIds, sessionCount
  RH->>AH: セッションとロール確認
  alt 未ログイン・ADMIN 以外
    RH-->>B: 401 ・ 403
  end
  RH->>Z: safeParse(body)
  alt 話者が4名でない・20分以外・対象期間の終了が開始より前など
    RH-->>B: 400
  end
  RH->>DB: チームと参加者の存在確認
  alt 見つからない
    RH-->>B: 400
  end
  RH->>DB: BEGIN + pg_advisory_xact_lock(742016)
  RH->>DB: チームメンバー、チーム内の使用済み sessionNumber、全件数
  RH->>PL: nextSessionNumbers(used, count)（1〜12 の空き番号を小さい順に）
  alt メンバーと話者が不一致・空き番号不足・全体84件超
    RH-->>B: 409 固定チーム4名、各12件・全体84件の上限を確認
  end
  loop 番号ごと
    RH->>DB: Recording（status DRAFT, sessionNumber）と RecordingParticipant を作成
  end
  RH->>DB: COMMIT
  RH-->>B: 201 id, ids, count
  B->>B: 複数件なら /admin/bookings、1件なら /recordings/[id] へ移動
  Note over RH,DB: 番号は作成時に保存し、下書きを削除しても他の番号は振り直さない
```

</description>
</details>

- 編集（`PATCH /api/recordings/[id]`）は Serializable トランザクションで固定チームの一致を確認する。確定済みの回はタイトル・場所・メモのみ変更でき、対象期間の変更は 409。
- 削除（`DELETE /api/recordings/[id]`）は未確定かつ録音履歴の無い回のみ。それ以外は 409。

### 5.5 録音計画と日程案

`/admin/plan` はページを開くたびに Server Component がサーバー側で日程案を計算する。`PlanPanel` は表示中30秒ごとに `router.refresh()` で再計算し、タブが非表示のとき、送信中、`details` を開いているとき、入力欄にフォーカスがあるときは止める。「日程案を更新」ボタンでも再計算する。

<details>
<summary>シーケンス図：録音計画の表示と日程案の計算（/admin/plan）</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as 管理者
  participant P as Server Component<br>app/admin/plan/page.tsx
  participant AH as requireAdmin
  participant PL as lib/plan.ts
  participant SC as lib/scheduling.ts
  participant DB as PostgreSQL（Prisma）
  participant UI as PlanPanel

  A->>P: /admin/plan を開く（または30秒ごと・「日程案を更新」）
  P->>AH: セッションとロール確認
  alt ADMIN 以外
    AH-->>A: / へリダイレクト
  end
  P->>PL: loadContext(prisma)
  PL->>DB: Project・全 User と空き時間・CONFIRMED 録音・Attempt
  PL-->>P: ctx（09:00〜22:00 に切り詰めた空き時間、ADMIN 一覧、確定・失敗回の占有区間、完了済み）
  P->>DB: Team・Recording（topic・attempts を含む）
  loop DRAFT のセッションを（チーム・話者・対象期間）でグループ化
    P->>PL: options(ctx, rec, now + 12時間)
    PL->>SC: extractCandidates（話者4名と話者以外の ADMIN の共通空き、確定枠の前後5分を除外、5分刻み・20分）
    PL-->>P: 候補（話者の1日6回上限を超える日は除外）
    P->>PL: coverage(ctx, 話者, 開始, 終了)（交代を含めて立ち会い ADMIN を貪欲に割り当て）
  end
  P->>PL: propose(groups, ctx.fixed)
  Note over PL: ビームサーチ。総件数最大 → 延べ参加日数最小 → 最終録音が早い → 待機が短い の順に比較
  PL-->>P: 各セッションの日程案
  P-->>UI: 指標（完了数・正味時間・確定未実施・未確定・再収録・結果未入力）と行一覧（トピック・日程案・立ち会い・履歴）
  opt 対象期間が未設定
    UI-->>A: 「録音対象期間を保存すると候補を提案します」
  end
```

</description>
</details>

<details>
<summary>シーケンス図：対象期間・トピックの保存（POST /api/admin/plan）</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as 管理者
  participant UI as PlanPanel
  participant RH as Route Handler<br>/api/admin/plan
  participant AH as requireApiAdmin
  participant Z as planActionSchema
  participant DB as PostgreSQL（Prisma）

  A->>UI: 対象期間フォーム、または行のトピック欄を保存
  UI->>RH: POST action project（name, start, end）／ action topic（id, title, description）
  RH->>AH: セッションとロール確認
  alt 未ログイン・ADMIN 以外
    RH-->>UI: 401 ・ 403
  end
  RH->>Z: safeParse(body)
  alt 検証エラー
    RH-->>UI: 400
  end
  RH->>DB: BEGIN（Serializable）
  alt action project
    alt 終了日が開始日より前
      RH-->>UI: 409
    else 確定済み録音が新しい期間の外に出る
      RH-->>UI: 409
    end
    RH->>DB: Project（id 1）を upsert
  else action topic
    alt すでに録音結果（Attempt）がある
      RH-->>UI: 409 録音後のトピックは変更できない
    end
    RH->>DB: Topic を upsert（recordingId が主キー）
  end
  RH->>DB: COMMIT
  alt 直列化失敗・トピック名の重複など（P2034・P2002・P2003・P2025）
    RH-->>UI: 409
  end
  RH-->>UI: 200 ok
  UI->>UI: router.refresh()
```

</description>
</details>

### 5.6 日程の確定・変更

確定の入口は3つあり、いずれも同じ `POST /api/recordings/[id]/booking` を呼ぶ。

| 入口 | 送る値 | 用途 |
| --- | --- | --- |
| `/admin/plan` の「この日時で確定」（`PlanPanel`） | `startAt`、`proposalOnly: true` | 自動提案の承認。DRAFT のみ、12時間未満は不可 |
| 録音詳細の候補一覧（`CandidateList`） | `startAt`、`expectedStatus` | 候補からの確定・日時変更 |
| 録音詳細の手動確定（`BookingControls`）、予約管理のモーダル（`BookingManagementClient`） | `startAt`、`expectedStatus`、`directlyConfirmed` | 任意の時刻での確定・変更。12時間未満は確認ダイアログで「参加者全員に直接確認した」場合だけ `directlyConfirmed: true` |

いずれの入口からも、画面に表示していた `calendarSequence` を `expectedSequence` として送り、古い画面からの変更が新しい変更を上書きしないようにする。

<details>
<summary>シーケンス図：予約の確定・日時変更（POST /api/recordings/[id]/booking）</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as 管理者
  participant UI as ブラウザ（PlanPanel ・ CandidateList ・ BookingControls ・ BookingManagementClient）
  participant RH as Route Handler<br>/api/recordings/[id]/booking
  participant AH as requireApiAdmin
  participant Z as confirmBookingSchema
  participant PL as lib/plan.ts
  participant DB as PostgreSQL（Prisma）

  A->>UI: 日時を選んで確定
  opt 開始まで12時間未満（手動確定の画面）
    UI-->>A: 「参加者全員に直接確認しましたか？」
    alt キャンセル
      UI-->>A: 送信しない
    end
  end
  UI->>RH: POST startAt, expectedStatus, expectedSequence, directlyConfirmed または proposalOnly
  RH->>AH: セッションとロール確認
  alt 未ログイン
    RH-->>UI: 401
  else ADMIN 以外
    RH-->>UI: 403
  end
  RH->>Z: safeParse(body)
  alt 日時の形式不正・5分刻みでない
    RH-->>UI: 400
  end
  RH->>DB: BEGIN（Serializable）
  RH->>DB: Recording・参加者・チームメンバーを取得
  alt 存在しない・中止（CANCELLED）
    RH-->>UI: 409
  else 固定チームの話者4名と不一致
    RH-->>UI: 409
  else proposalOnly なのに DRAFT でない・expectedStatus 不一致・expectedSequence 不一致
    RH-->>UI: 409 別の管理者が変更済み。画面を更新
  end
  RH->>PL: loadContext(tx, id)（この回を除く確定枠で再計算）
  PL->>DB: Project・空き時間・他の CONFIRMED・Attempt
  alt 対象期間が未設定
    RH-->>UI: 409
  end
  alt 開始が過去、または12時間未満で（proposalOnly か directlyConfirmed なし）
    RH-->>UI: 409 直接確認してから手動確定
  end
  RH->>PL: options(ctx, rec, now, startAt)（指定時刻ちょうどの1枠だけ評価）
  alt 候補にならない（対象期間外・話者の空きなし・同時録音・休憩5分・1日6回・完了済み）
    RH-->>UI: 409 予約条件を満たさない
  end
  RH->>PL: coverage(ctx, 話者, 開始, 終了)
  alt 話者以外の ADMIN で全時間を立ち会えない
    RH-->>UI: 409 立ち会い管理者が不足
  end
  RH->>DB: UPDATE status CONFIRMED, confirmedStartAt・EndAt, supervisorIds, バッファ 0, calendarSequence + 1
  RH->>DB: COMMIT
  alt 直列化失敗（P2034）
    RH-->>UI: 409 他の操作と競合
  end
  RH-->>UI: 200 更新後の Recording
  UI->>UI: router.refresh()
```

</description>
</details>

### 5.7 キャンセル・中止・再開

<details>
<summary>シーケンス図：予約キャンセル（DELETE booking）と中止・再開（POST status）</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as 管理者
  participant UI as ブラウザ（BookingControls ・ BookingManagementClient）
  participant RH as Route Handler
  participant AH as requireApiAdmin
  participant Z as recordingStatusSchema
  participant DB as PostgreSQL（Prisma）

  alt 予約キャンセル（再調整に戻す）
    A->>UI: 「予約をキャンセル」→ 確認
    UI->>RH: DELETE /api/recordings/[id]/booking
    RH->>AH: セッションとロール確認
    alt 未ログイン・ADMIN 以外
      RH-->>UI: 401 ・ 403
    end
    RH->>DB: updateMany（CONFIRMED かつ成功した Attempt なし）→ DRAFT、確定日時・立ち会いを消去、calendarSequence + 1
    alt 0件
      RH-->>UI: 409 キャンセル可能な予約がない
    end
    RH-->>UI: 200 status DRAFT
  else 中止（再調整の対象外）・再開
    A->>UI: 「中止」または「調整中に戻す」→ 確認
    UI->>RH: POST /api/recordings/[id]/status（status CANCELLED または DRAFT）
    RH->>AH: セッションとロール確認
    alt 未ログイン・ADMIN 以外
      RH-->>UI: 401 ・ 403
    end
    RH->>Z: safeParse(body)
    alt 不正なステータス
      RH-->>UI: 400
    end
    RH->>DB: updateMany（成功した Attempt なし）→ 指定ステータス、確定日時・立ち会いを消去、calendarSequence + 1
    alt 0件（完了済み）
      RH-->>UI: 409
    end
    RH-->>UI: 200
  end
  UI->>UI: router.refresh()
  Note over UI,DB: DRAFT に戻った回は次回の /admin/plan 表示で日程案に再び含まれる
```

</description>
</details>

### 5.8 録音結果の登録

結果は管理者が `/admin/plan` から入力するか、録音サーバーが API で送る。どちらも `lib/recorder.ts` の `recordResult` を Serializable トランザクション内で呼ぶ。

<details>
<summary>シーケンス図：管理画面からの結果登録（POST /api/admin/plan action result）</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as 管理者
  participant UI as PlanPanel（結果未入力の行）
  participant RH as Route Handler<br>/api/admin/plan
  participant AH as requireApiAdmin
  participant Z as planActionSchema
  participant RC as lib/recorder.ts recordResult
  participant DB as PostgreSQL（Prisma）

  A->>UI: 「完了」または「再収録」とメモ → 確認
  UI->>RH: POST action result, id, start（確定開始時刻）, success, memo
  RH->>AH: セッションとロール確認
  alt 未ログイン・ADMIN 以外
    RH-->>UI: 401 ・ 403
  end
  RH->>Z: safeParse(body)
  alt 検証エラー
    RH-->>UI: 400
  end
  RH->>DB: BEGIN（Serializable）
  RH->>RC: recordResult(tx, data)
  RC->>DB: Recording・参加者・Topic を取得
  alt トピック未登録
    RC-->>UI: 409
  else CONFIRMED でない・開始時刻が画面の値と違う
    RC-->>UI: 409 予約が変更されている
  else 予約終了前
    RC-->>UI: 409
  end
  RC->>DB: Attempt を作成（話者・時刻・success・memo）
  alt 完了
    RC->>DB: Recording は CONFIRMED のまま（進捗に1件加算）
  else 再収録
    RC->>DB: DRAFT に戻し確定日時・立ち会いを消去、calendarSequence + 1
  end
  RH->>DB: COMMIT
  RH-->>UI: 200
  Note over RC,DB: 失敗した回も Attempt として残り、loadContext で当日の上限と占有区間に数える
```

</description>
</details>

<details>
<summary>シーケンス図：録音サーバー連携（/api/recorder/sessions）</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  participant R as 録音サーバー
  participant RH as Route Handler<br>/api/recorder/sessions
  participant RQ as lib/recorder.ts requireRecorder
  participant Z as recorderDate ・ recorderResult
  participant RC as recordResult
  participant DB as PostgreSQL（Prisma）

  R->>RH: GET ?date=YYYY-MM-DD（Authorization Bearer RECORDER_API_TOKEN）
  RH->>RQ: トークンを定数時間比較
  alt 未設定・32文字未満・不一致
    RH-->>R: 401
  end
  RH->>Z: recorderDate.safeParse
  alt 日付不正
    RH-->>R: 400
  end
  RH->>DB: その JST 日の CONFIRMED・成功 Attempt なし・トピック登録済み・チームと番号ありの Recording
  RH-->>R: 200 sessions（sessionId, team, sessionNumber, startTime, participants, topicId, version）
  Note over RH: version は id・calendarSequence・確定日時・チーム・話者・トピックの SHA-256

  R->>RH: POST /[id]/result（recordingId, startTime, version, status, durationSeconds）
  RH->>RQ: トークン確認
  alt 不一致
    RH-->>R: 401
  end
  RH->>Z: recorderResult.safeParse（strict）
  alt 不正
    RH-->>R: 400
  end
  RH->>DB: BEGIN（Serializable）
  RH->>RC: recordResult(tx, data, source)
  alt 同じ recordingId で同一内容が登録済み
    RC-->>R: 200 既存の Attempt id（再送を冪等に扱う）
  else 同じ recordingId で内容が異なる
    RC-->>R: 409
  else トピック未登録・予約変更（開始時刻または version 不一致）
    RC-->>R: 409 手動で確認
  else 予約終了前
    RC-->>R: 425 終了後に再送
  end
  RC->>DB: Attempt 作成。retry なら DRAFT に戻す
  RH->>DB: COMMIT
  alt 一意制約違反（P2002）
    RH-->>R: 409
  end
  RH-->>R: 200 id
```

</description>
</details>

### 5.9 カレンダーと通知

<details>
<summary>シーケンス図：管理者カレンダー（GET /api/admin/calendar）</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  actor A as 管理者
  participant UI as AdminCalendar
  participant RH as Route Handler<br>/api/admin/calendar
  participant AH as requireApiAdmin
  participant BK as lib/booking.ts
  participant DB as PostgreSQL（Prisma）

  A->>UI: 期間・ユーザー・チーム・Recording で絞り込み
  UI->>RH: GET ?from&to&userId&teamId&recordingId
  RH->>AH: セッションとロール確認
  alt 未ログイン・ADMIN 以外
    RH-->>UI: 401 ・ 403
  end
  RH->>DB: User・Team・Recording・期間内の CONFIRMED
  RH->>DB: 絞り込み対象の Availability
  RH->>BK: computeGlobalOverlapPairs（確定枠どうしの重なり）
  RH-->>UI: 200 users, teams, availabilities, confirmedRecordings（重なり情報つき）
```

</description>
</details>

<details>
<summary>シーケンス図：リマインダー（POST /api/cron/reminders）</summary>
<description>

```mermaid
sequenceDiagram
  autonumber
  participant C as 管理者の「今すぐ実行」（NotificationsClient）または外部の定期実行
  participant RH as Route Handler<br>/api/cron/reminders
  participant NS as lib/notification-service.ts
  participant RM as lib/reminders.ts
  participant M as lib/mailer.ts ・ lib/ics.ts
  participant DB as PostgreSQL（Prisma）

  C->>RH: GET または POST（CRON_SECRET または管理者セッション）
  alt どちらも無い
    RH-->>C: 401
  end
  RH->>NS: runDueReminders(now)
  NS->>DB: 24時間以内に始まる CONFIRMED と送信済みログ
  loop 録音ごと
    NS->>RM: getDueReminderTypes（24時間前・1時間前のうち未送信のもの）
    NS->>M: generateRecordingIcs と sendMail（SMTP 未設定なら SKIPPED）
    NS->>DB: NotificationLog を作成
  end
  RH-->>C: 200 checkedCount, sentCount, skippedCount, failedCount
```

</description>
</details>

- `vercel.json` に Cron 設定は無い。初回公開ではメール配信・リマインダーを必須にしないため、送信は `/admin/notifications` からの手動実行か、`CRON_SECRET` を付けた外部からの呼び出しに限られる。通知本文はタイトル・日時・場所・メモで、トピックは含めない。

## 6. セッションの状態遷移

<details>
<summary>状態遷移図：Recording のステータス</summary>
<description>

```mermaid
stateDiagram-v2
  state "完了（CONFIRMED + 成功 Attempt）" as Completed
  [*] --> DRAFT : POST /api/recordings
  DRAFT --> CONFIRMED : POST booking（日程案の承認・手動確定）
  CONFIRMED --> CONFIRMED : POST booking（日時変更）
  CONFIRMED --> DRAFT : DELETE booking（予約キャンセル）
  CONFIRMED --> DRAFT : 結果「再収録」
  CONFIRMED --> Completed : 結果「完了」
  DRAFT --> CANCELLED : POST status CANCELLED（中止）
  CONFIRMED --> CANCELLED : POST status CANCELLED（中止）
  CANCELLED --> DRAFT : POST status DRAFT（再開）
  DRAFT --> [*] : DELETE /api/recordings/[id]（録音履歴なし）
  CANCELLED --> [*] : DELETE /api/recordings/[id]（録音履歴なし）
  Completed --> [*]
```

</description>
</details>

- 「完了」は独立したステータスではなく、`CONFIRMED` のまま成功した `Attempt` を持つ状態。完了後はキャンセル・中止・日時変更・トピック変更が 409 になる。
- `calendarSequence` は確定・変更・キャンセル・中止・再収録のたびに1増える。録音サーバーの `version` と、確定 API の `expectedSequence` の照合に使う。

## 7. エラー応答の早見表

| コード | 意味 | 主な発生箇所 | 画面の対応 |
| --- | --- | --- | --- |
| 400 | JSON や入力値が不正（zod） | 全 API | メッセージを表示して再入力 |
| 401 | 未ログイン、録音サーバー・定期実行の資格情報なし | `requireApiAuth`、`requireRecorder`、cron | ログインし直す |
| 403 | 管理者権限が必要 | `requireApiAdmin` | — |
| 404 | 対象なし、または他人の空き時間 | `/api/availabilities/[id]`、`/api/recordings/[id]`、チーム・ユーザー | 一覧を再読み込み |
| 409 | 制約違反、古い画面からの操作、同時更新（P2034） | 確定・キャンセル・中止・作成・チーム・権限解除・計画・結果 | 画面を更新して再操作 |
| 425 | 予約終了前の結果送信 | `/api/recorder/sessions/[id]/result` | 録音サーバーが終了後に再送 |
