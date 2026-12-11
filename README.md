# てらこのプロフィール

X（@teraco__）で新しくフォローしてくれた人向けの自己紹介ページ。
モノクロ・ゴス・ドット絵。Cloudflare で公開する。

## ファイル
- `index.html` … ページ本体（プロフィール、#cosplay 写真置き場、#illust イラスト置き場、質問フォーム）
- `worker.js` … 質問フォームの受け付け係（POST /api/question を D1 にしまう）
- `qa.json` … ページの「最近の質問」に載せる Q&A（新しいものを先頭に足す）
- `wrangler.jsonc` … Cloudflare の設定（D1 データベース myprofile-questions をつなぐ）
- `photos/`、`icon.jpg` … 画像

## 写真・イラストを足すとき
`index.html` の `cosWorks`（写真）/ `illWorks`（イラスト）に
`{src:"photos/ファイル名.jpg", t:"キャラ名", n:"作品名"}` を1行足して、画像を `photos/` に置く。

## 届いた質問の読み方
Cloudflare の管理画面 → Storage & Databases → D1 → `myprofile-questions` → Console で
`SELECT id, body, datetime(created_at,'unixepoch','+9 hours') AS 日時 FROM questions ORDER BY id DESC;`

## いたずら対策
Cloudflare Turnstile のロボット確認（Workerの秘密変数 TURNSTILE_SECRET、ページの TURNSTILE_SITEKEY）／同じ通信元から10分に3通まで／全体で10分に30通まで／300文字まで（Worker側でもチェック、4KB超の送信も不可）／URL不可／よそのサイトからの送信不可／ロボット用の見えない欄
（IPそのものは保存せず、日ごとに変わる目印だけ保存）

## 質問をClaudeで管理する流れ
1. 質問が届くと worker.js が D1 にしまい、非公開リポジトリ `8na3numnu6/myprofile-inbo` に Issue としてコピー（Cloudflare の秘密変数 `GITHUB_TOKEN` が必要。Issues: Read and write だけの鍵）
2. Claude に「質問見せて」→ 受付箱の Issue を一覧
3. 「これにこう答えて」→ Claude が `qa.json` の先頭に足して push → Cloudflare が自動で更新、Issue は閉じる
