# Recording を開発用 Mac から独立して運用する

**24時間運用の設計**。開発者が Mac の電源を切っても、研究チームのメンバーが共通の HTTPS URL からログインし、日程を登録・確定できることを目標とする。機能要件は [README](../README.md) に従う。

| 役割 | 本番で使用するもの |
| --- | --- |
| Web 画面・API | Vercel 上の Next.js |
| 日程・ユーザーの永続化 | Neon の PostgreSQL に Prisma で接続 |
| ログイン | Auth.js と Google OAuth |
| 通知 | 初回公開ではアプリ内で日程を確認する。Slack 連携は今後の候補 |

ブラウザは Vercel にアクセスし、サーバー側から Neon に接続する。Mac、ローカル Docker、Cloudflare Tunnel は本番の通信経路に含めない。Vercel の固定ドメインを使えば独自ドメインや Cloudflare の導入は不要。

## 無料枠での運用

- **Web** は [Vercel Hobby](https://vercel.com/legal/terms) の個人利用または非商用利用の条件を満たす場合に利用する。固定の `*.vercel.app` URL を使い、独自ドメインの購入は不要。
- **DB** は [Neon Free](https://neon.com/pricing) の [Scale to Zero](https://neon.com/docs/introduction/scale-to-zero) を有効のまま使う。5分間利用がなければ自動停止し、次のクエリで起動する。起動待ちを避けるための定期アクセスは追加しない。
- **稼働確認** は本番デプロイ時と手動実行時に行う。定期監視による GitHub Actions の実行時間や DB の起動は発生しない。確認していない間の障害は自動通知されない。
- **利用量** は Neon のコンピュートと転送量、Vercel の使用量、[GitHub Actions の実行時間とストレージ](https://docs.github.com/en/billing/concepts/product-billing/github-actions) を確認する。Preview と本番を同一 Neon プロジェクト内に作る場合は両環境の使用量を合算する。課金を避けるため、有料の超過利用は有効にしない。

管理者の録音計画画面は表示中に30秒ごとに再計算する。使い終えたらタブを閉じるか、別のタブに切り替える。録音データは引き続き収録用 Mac に保存する。

## 稼働条件と障害検知

- 本番は固定 HTTPS URL を使用し、Google のコールバック先もそのホストに固定する。利用者に Vercel アカウントを要求しないよう、本番ドメインのアクセス設定を確認する。
- [公開時と手動の稼働確認](ci-cd.md#production-cutover-and-health-checks) は、認証設定と DB の読み取りを確認する。Google 側の障害、ユーザーごとのログインや書き込みの成否までは判定しない。
- 単一の本番 DB に依存する。クラウド障害や利用上限による停止は起こり得る。無停止の保証や別リージョンへの自動切り替えは含まない。

## 公開範囲を決める

現行要件では Google ログインに成功した人を参加者として登録し、全 Recording や他の参加者の氏名を閲覧できる。**URL をチーム内だけで共有しても、閲覧者をチームに限定できない。** `ADMIN_EMAILS` は管理者の指定用で、参加者の許可リストにはならない。

実データを入れる前に、この公開範囲でよいか研究チームで決める。メンバー限定にする場合は、README の要件を更新し、招待・アクセス停止などの制御を実装してから公開する。

<details>
<summary>1. 本番用のデータベースと環境変数を準備する</summary>
<description>

1. Neon に本番用 PostgreSQL を作成する。Vercel の実行リージョンと近い場所を選ぶ。復元可能な期間、利用上限、費用を確認し、障害連絡先を決める。
2. Vercel に Next.js プロジェクトを用意する。GitHub Actions から `main` を本番、`dev` を Preview にデプロイする。作業ブランチの PR では CI のみ実行する。Preview には検証用の別 DB と認証情報を用意する。ローカルでは従来どおり Docker を使う。
3. Vercel の Production に以下を登録する。値はリポジトリやログに残さない。

| 環境変数 | 設定内容 |
| --- | --- |
| `DATABASE_URL` | Neon が発行するプール接続用 URL。SSL 設定を保持する |
| `AUTH_SECRET` | 本番専用に一度生成して保管する秘密値。再デプロイごとに変更しない |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | 本番用 Google OAuth クライアントの認証情報 |
| `ADMIN_EMAILS` | 初期管理者の Google メールアドレス。複数ならカンマ区切り |

新しい DB にマイグレーションを適用してもローカルのデータは移らない。既存データを引き継ぐ場合は、更新を一時停止してバックアップを取得し、別 DB で復元と件数照合を試してから切り替える。

参考資料は [Neon と Prisma](https://neon.com/docs/guides/prisma) および [Vercel の環境分離](https://vercel.com/docs/deployments/environments)。

</description>
</details>

<details>
<summary>2. DB の更新とデプロイを行う</summary>
<description>

1. Google Cloud でウェブアプリ用 OAuth クライアントの承認済みリダイレクト URI に `https://<本番ホスト名>/api/auth/callback/google` を登録する。本番 URL と完全一致させ、対象メンバーがログインできる公開設定か確認する。
2. [CI/CD と復旧手順](ci-cd.md) に沿ってブランチ保護と環境ごとの設定を行う。
3. CI に成功したコミットを Vercel CLI でビルドする。本番では DB を暗号化して保存した後に直接接続でマイグレーションを適用し、同じビルドを公開する。
4. 本番 URL で下記の確認を行う。以降の DB 変更は、切り替え前のアプリも動くように列の追加と削除を別リリースに分ける。

参考資料は [Google OAuth](https://developers.google.com/identity/protocols/oauth2/web-server) および [Prisma の Vercel デプロイ手順](https://www.prisma.io/docs/orm/prisma-client/deployment/serverless/deploy-to-vercel)。

</description>
</details>

<details>
<summary>3. 初回公開ではメール配信を設定しない</summary>
<description>

SMTP とリマインダーの定期実行は設定しない。参加者にはアプリ上で最新の予約を確認してもらう。メール通知・ICS 添付・事前リマインダーは初回公開の対象外とする。

予約の確定・変更・キャンセル・中止ではメールを送信しない。

Slack 通知は未実装。導入する場合は、確定・変更・キャンセル・中止の保存後にサーバーから通知する。送信に失敗しても予約は維持し、通知だけを再試行できるようにする。

- 参加者だけに知らせる場合は、アプリの利用者と Slack ユーザー ID を紐付け、[Slack Web API](https://docs.slack.dev/reference/methods/chat.postMessage/) で個別に DM を送る。
- 固定チャンネルの全員に共有できる場合は [Incoming Webhook](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks) を使える。投稿は変更の種類とアプリへのリンクに絞る。
- 事前リマインダーも必要になったら、クラウド上で定期実行し、[既存の送信時刻判定](../src/lib/reminders.ts)を利用する。送信先を Slack に切り替える実装が必要。

</description>
</details>

## 公開前の動作確認

テスト用の管理者と参加者を用意し、**開発用 Mac の電源を切ったまま**、別端末・別回線で確認する。

- [ ] 本番 URL から両者が Google ログインでき、参加者には管理者権限がない。
- [ ] 参加者が空き時間を登録し、管理者が候補を確認して Recording を確定できる。
- [ ] 再ログイン後も日時が日本時間で一致し、再デプロイ後も予約が残る。
- [ ] SMTP 未設定でも予約を変更・キャンセルでき、参加者の画面に最新状態が反映される。
- [ ] 検証環境で DB 障害を検知でき、バックアップを別 DB に復元して予約を確認できる。

## 500 エラー時の切り分け

発生時刻（JST）と画面を記録し、Vercel の実行ログ、Neon の稼働状況・接続上限、本番の接続先、マイグレーション履歴を確認する。ログイン画面の表示だけでは DB の正常性を判定できない。復旧後はログインして予約の読み書きまで確認する。アプリを以前のデプロイに戻しても DB は元に戻らないため、スキーマの互換性を先に確認する。
