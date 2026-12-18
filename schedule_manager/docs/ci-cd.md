# Recording の CI/CD

[GitHub Actions](../../.github/workflows/ci.yml) が検証とデプロイの順序を管理する。**初期状態は CI のみ**。Preview と Production はそれぞれ明示的に有効化する。GitHub 上のブランチ保護とクラウド側の設定は別途必要になる。

| 操作 | 検証に成功した後の動作 |
| --- | --- |
| `feature/*` または `fix/*` から `dev` への PR | 検証結果を表示。デプロイなし |
| `dev` の更新 | `PREVIEW_CD=true` なら Preview 用 DB の更新と Preview 公開 |
| 同一リポジトリの `dev` から `main` への PR | 検証のみ。管理者本人が Preview を確認してマージする |
| `main` の更新 | `PRODUCTION_CD=true` なら暗号化バックアップ、DB 更新、本番公開、タグ作成 |

録音サーバーだけの変更でも両アプリを検証する。push 時のデプロイ対象は `schedule_manager/`、`.github/`、`docs/api/` のいずれかが変わった場合に限る。初回 push と手動実行では差分による制限をかけない。録音連携を有効にする環境には [連携用トークン](../../docs/schedule.md) も設定する。

検証では Node.js 22、使い捨ての PostgreSQL 16、空のテスト用スキーマを使う。`npm ci`、Prisma Client 生成、マイグレーション、スキーマ差分、接続先の判定テスト、lint、型チェック、DB 結合テストを含む Vitest、本番ビルドを実行する。PR ではクラウドの秘密情報を渡さない。

## 初回導入

<details>
<summary>1. GitHub で CI を確認し、main を保護する</summary>
<description>

1. 対象リポジトリの Actions を有効にし、ワークフローを含む `dev` の更新で `recording-check` の成功を確認する。
2. dev から main への PR に限定する運用を選ぶ場合は、リポジトリ変数 `REQUIRE_DEV_PR` を `true` にする。Rulesets の「Import a ruleset」から [main.json](../../.github/rulesets/main.json) を読み込み、既存ルールとの重複を確認して有効にする。PR、最新のベースに対する必須チェック、レビュー会話の解決を要求し、直接 push・削除・force push を禁止する。単独開発のため他者の承認人数は0人とする。自動マージは使わない。
3. 両ブランチの履歴が分岐したら `main` の変更を `dev` に取り込んで再検証する。初回は dev → main の比較 から PR を作る。`main` にワークフローが入るまでは、既定ブランチからの手動実行は利用できない場合がある。

非公開リポジトリでは契約プランにより [Rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets) と [Environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments) の利用範囲が異なる。必要な制御を利用できない場合は CD を無効のままにする。実トピックを含む資料を公開しない。

</description>
</details>

<details>
<summary>2. Preview と Production の接続先を分ける</summary>
<description>

- [本番環境の構成案](deployment.md) に沿って別々の Neon エンドポイントを用意する。実データを Preview にコピーしない。Vercel 側の Node.js は 22.x に合わせる。
- Vercel の Preview と Production それぞれに `DATABASE_URL`（プール接続）、`AUTH_SECRET`、`AUTH_GOOGLE_ID`、`AUTH_GOOGLE_SECRET`、`ADMIN_EMAILS` を登録する。CLI の [vercel pull](https://vercel.com/docs/cli/pull) で取得できる環境単位の値を使う。Preview は固定 URL を用意し、環境ごとに Google のコールバック URI を登録する。
- 自動 Git デプロイとの二重実行を避ける。初回インポートでの公開を防ぐには Git 未接続の Vercel プロジェクトを先に用意する。[vercel.json](../vercel.json) でも [Git 自動デプロイ](https://vercel.com/docs/project-configuration/git-configuration) を停止する。公開経路は Actions の [ビルドと公開](https://vercel.com/docs/cli/build) に統一する。
- GitHub Environments に `preview` と `production` を作り、許可ブランチをそれぞれ `dev` のみ、`main` のみに設定する。各 Environment の Secrets に次の値を登録する。リポジトリ全体で本番の認証情報を共有しない。

| Secret | 内容 |
| --- | --- |
| `VERCEL_ORG_ID`、`VERCEL_PROJECT_ID` | デプロイ先の所有者 ID とプロジェクト ID |
| `VERCEL_TOKEN` | 対象環境で使う CLI トークン。権限を分離するには Vercel のプロジェクトとトークンのアクセス範囲も分ける |
| `DIRECT_URL` | 対象 Neon DB の直接接続 URL。標準の `sslmode=require` 付き URL を使用する |
| `BACKUP_PUBLIC_KEY` | production のみ。暗号化に使える単一の ASCII 形式の GPG 公開鍵。秘密鍵は GitHub に登録しない |

リポジトリ変数 に `PREVIEW_DB_HOST` と `PRODUCTION_DB_HOST` を設定する。いずれも直接接続用のホスト名だけを入力する。例は `ep-preview.example.neon.tech`。同一ホスト、ブランチ違い、接続先の DB 名やプール接続ホストの不一致があれば DB 更新前に停止する。

</description>
</details>

<details>
<summary>3. Preview から順番に有効化する</summary>
<description>

1. リポジトリ変数 `PREVIEW_CD` だけを `true` にし、次の `dev` 更新で Preview を確認する。手動実行する場合は Actions の「Recording CI」で対象ブランチを指定する。
2. Preview でログイン、権限、日程登録、再収録を確認する。研究メンバーの閲覧範囲、鍵の保管、Neon 側の復元期間も確認する。
3. `PRODUCTION_CD` を `true` にし、管理者が PR をマージする。Actions で同一コミットのビルド、バックアップ、マイグレーション、公開を確認する。成功した本番コミットに `production-<SHA先頭12文字>` が付く。タグの作成には Actions の contents 書き込み権限が必要になる。
4. 本番 URL で [動作確認](deployment.md#公開前の動作確認) を行う。異常時は対応する CD 変数を `false` にし、進行中の実行状況も確認する。変数の変更だけでは進行中のジョブは止まらない。

</description>
</details>

## 本番の切り替えと稼働確認

<details>
<summary>固定 URL を設定し、公開時と必要なときに稼働を確認する</summary>
<description>

1. GitHub のリポジトリ変数 `SCHEDULE_PRODUCTION_URL` に本番の固定 URL を設定する。例は `https://schedule.example.org`。パスや認証情報は含めない。候補 URL に Vercel の保護がある場合は、production 環境の Secret に [VERCEL_AUTOMATION_BYPASS_SECRET](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation) を登録する。これは候補 URL へのリクエストだけで使う。
2. 本番では [--prod --skip-domain](https://vercel.com/docs/cli/deploy) で候補を作り、DB と認証設定を確認する `/api/health`、Google プロバイダーの登録を調べる `/api/auth/providers`、`/login` の順に確認する。候補が失敗した場合はドメインを切り替えない。DB 更新は先に完了するため、旧版と互換性のある変更を使う。
3. 成功後に [vercel promote](https://vercel.com/docs/cli/promote) で切り替え、固定 URL に対して保護を迂回せず再確認する。切り替え後の失敗ではタグ作成を止める。自動では元に戻らないため、DB 互換性を確認し、必要に応じて Vercel で直前の正常な本番デプロイに戻す。
4. 手動で確認するには、[Schedule availability](../../.github/workflows/schedule-health.yml) を既定ブランチに配置し、GitHub の **Actions → Schedule availability → Run workflow** を選ぶ。定期実行は行わない。失敗時は 5 秒、10 秒待って再試行し、3 回失敗でジョブが失敗する。
5. GitHub Actions を使わずに DB と認証設定だけを確認する場合は、本番 URL の `/api/health` を開く。正常時は HTTP 200 と `{"status":"ok"}` が返る。HTTP 503 やタイムアウトが発生したら [障害対応](deployment.md#500-エラー時の切り分け) を行う。

</description>
</details>

## バックアップと復旧

<details>
<summary>公開前の復元テストと障害対応</summary>
<description>

本番デプロイ直前に、DB と同じメジャーバージョンの `pg_dump` を使用する（PostgreSQL 14〜18）。暗号化した `recording.dump.gpg` を Actions の成果物として14日間保管する。バックアップの取得・保存に失敗した場合は DB を更新しない。デプロイのない日の変更はこの方式では保護されないため、Neon の復元期間を別途設定する。

暗号化用の鍵を作成するときは管理端末で `gpg --full-generate-key` を実行し、暗号化可能な鍵を選ぶ。`gpg --armor --export <鍵の指紋>` の公開鍵だけを登録し、秘密鍵は復旧担当者が安全に保管する。

復元テストでは該当実行の成果物をダウンロードして展開し、同じメジャーバージョンの空の検証用 DB を用意する。次のコマンドの `RESTORE_DATABASE_URL` には検証用 DB の直接接続 URL を使う。

```bash
set -eo pipefail
gpg --decrypt recording.dump.gpg | pg_restore --exit-on-error --no-owner --no-acl --dbname="${RESTORE_DATABASE_URL:?}"
```

復元後にユーザー、予約、録音結果の件数と最新の日時を照合する。アプリのロールバックでは DB は戻らない。公開失敗時は先に適用済みのマイグレーションを確認し、互換性のある既存デプロイを選ぶ。DB を戻す場合は更新を止め、復元先を検証してから切り替える。タグ作成だけが失敗した場合は公開済みか確認し、失敗したジョブだけを再実行する。

</description>
</details>
