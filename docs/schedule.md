# 日程調整アプリと録音サーバーの連携

収録予定を管理する Web アプリと、収録室で音声を保存する録音サーバーを同じリポジトリで管理する。各アプリは単独でも動作する。

| ディレクトリ | 実行環境 | 役割 |
| --- | --- | --- |
| [リポジトリ直下](../README.md) | 収録用 Mac、Python 3.13、FastAPI | 端末の制御、録音、アノテーション |
| [schedule_manager/](../schedule_manager/README.md) | Node.js 22、Next.js、PostgreSQL 16 | 予定、予約、管理者による結果確認 |
| [docs/api/](api/openapi.yaml) | OpenAPI 3.0 | サーバー間の通信仕様 |

Mac から日程調整サーバーに予定を問い合わせ、結果を送る。音声、映像、文字起こしは Mac に保存する。Mac へのインターネットからの着信は不要。

## ローカルで両方を起動する

録音だけを行う場合は従来どおりルートで `python server.py` を実行できる。以下は連携を使う場合のみリポジトリ直下から実行する。既存の環境では設定ファイルを上書きしない。

```sh
# 初回のみ。既存設定があれば手動設定の項を参照
python3 tools/init_schedule.py   # 片方だけ作成済みなら残りを同じトークンで作成する
cd schedule_manager
cp -n .env.example .env
npm ci
docker compose up -d --wait
npm run db:generate
```

`schedule_manager/.env` の DATABASE_URL がローカルの DB を指すことを確認する。
AUTH_SECRET、Google OAuth の ID とシークレット、ADMIN_EMAILS を設定する。
ローカルの Google コールバック URI は `http://localhost:3000/api/auth/callback/google`。
既存の収録データがある場合は DB をバックアップしてから適用する。

```sh
# schedule_manager/ で実行
npm run db:deploy
npm run dev
```

既存の録音環境では `.venv/bin/python -m pip install -r requirements-schedule.txt` だけを追加で実行し、録音サーバーを再起動する。新規の場合は別のターミナルで [Mac と iPad の証明書設定](../README.md#setup-laptop) を行う。

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt -r requirements-schedule.txt
./make_cert.sh
.venv/bin/python server.py
```

## 収録の流れ

1. 日程調整アプリの管理者がチーム、トピック、予約を確定する。トピック未登録、未確定、完了済みの予定は取得対象外。
2. Mac の `/control` で **Schedule & results** を開く。管理者は `.env.schedule.local` の RECORDER_CONTROL_KEY を入力し、日本時間の日付を選んで **Load** を押す。オフラインに備えて収録前に読み込む。
3. 予定を選び、待機中の話者端末と参加者の対応を確認する。初期値は端末ラベルと話者 ID の順で、各欄で変更できる。中央マイク、lav、AI は話者割り当てから除外する。確認後に待機中の話者端末が入れ替わった場合は録音を開始せず、割り当ての再確認を求める。通常の手動録音も選択可能。
4. 録音開始後は経過時間と予定時間を表示する。終了は手動で行う。録音先は `recordings/<日時>_<セッション名>/`。予定と端末別の話者 ID は session.json に保存する。トピック本文は取得しない。
5. 保存後に管理者が録音内容を確認し、**Complete** または **Re-record** を選ぶ。不完全な録音（強制保存、音声なし、録音中の iPad の再読み込みを含む）は再収録のみ選択できる。再収録では同じトピックの予約が未確定に戻る。送信後、管理画面の録音計画にローカル録音 ID と収録秒数が表示される。

日付別キャッシュと送信待ちデータは録音先の `.schedule/` に接続先ごとに保存する。氏名や ID を含むため共有しない。通信できないときは取得日時を確認してキャッシュを利用する。初回取得前でも手動録音は可能。読み取れないキャッシュや送信待ちファイルは `*.bad` に名前を変えて除外し、ログに記録する。保存直後に録音サーバーが停止した場合は、次回起動時に session.json から review を復元する。

| 表示 | 操作 |
| --- | --- |
| review | 内容を確認して結果を選ぶ |
| pending | 予約終了前や通信障害の場合は60秒ごとに自動再送。再起動後も再開する。401 の場合は共有トークンを確認する |
| sent | 登録済み。未送信分はすべて、送信済みは直近3件を表示する。それ以前の履歴は管理画面で確認する |
| conflict | 予約変更や別の結果の登録などで自動再送を停止。管理者が録音計画とローカル録音を照合する |

## 手動設定と本番運用

- Mac の `.env.schedule.local` は [記入例](../.env.schedule.example) を参照。SCHEDULE_URL を空にすると連携が無効になる。既存の環境変数がファイルより優先される。
- RECORDER_API_TOKEN は `openssl rand -hex 32` で作成し、Mac と Next.js のサーバー環境に同じ値を指定する。ブラウザには渡さない。ローカル初期化スクリプトは Next.js の開発用に `schedule_manager/.env.development.local` を作成する。
- RECORDER_CONTROL_KEY は別途 `openssl rand -hex 16` で作成して Mac だけに設定する。日程連携の操作に使用する。従来の手動録音や端末操作はこのキーの対象外なので、収録用の信頼できる LAN 内で利用する。
- 本番用には別の鍵を用意し、SCHEDULE_URL を HTTPS のオリジンに変更する。送信待ちの結果は切り替え前に同期する。設定変更後は各サーバーを再起動する。
- [CI/CD](../schedule_manager/docs/ci-cd.md) では Vercel CLI を `schedule_manager/` で実行する。Vercel のプロジェクトルートは CLI の作業ディレクトリから見た `.` とする。プレビューと本番で DB と鍵を分ける。

## テスト

```sh
.venv/bin/python -m unittest discover -s tests
(cd schedule_manager && npm run lint && npm run typecheck && npm test && npm run build)
node --test .github/scripts/verify-target.test.mjs
```

DB 結合テストは CI と同様、localhost 上でマイグレーション済みの空の専用スキーマ `recording_test_1` などを指定したときだけ実行する。
