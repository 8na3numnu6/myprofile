# てらこのプロフィール

X（@teraco__）で新しくフォローしてくれた人向けの自己紹介ページ。
モノクロ・ゴス・ドット絵。Cloudflare で公開する。

## ファイル
- `index.html` … ページ本体（プロフィール、#cosplay 写真置き場、#illust イラスト置き場、質問フォーム）
- `worker.js` … 質問フォームの受け付け係（POST /api/question を D1 にしまう）
- `wrangler.jsonc` … Cloudflare の設定（D1 データベース myprofile-questions をつなぐ）
- `photos/`、`icon.jpg` … 画像

## 写真・イラストを足すとき
`index.html` の `cosWorks`（写真）/ `illWorks`（イラスト）に
`{src:"photos/ファイル名.jpg", t:"キャラ名", n:"作品名"}` を1行足して、画像を `photos/` に置く。

## 届いた質問の読み方
Cloudflare の管理画面 → Storage & Databases → D1 → `myprofile-questions` → Console で
`SELECT id, body, datetime(created_at,'unixepoch','+9 hours') AS 日時 FROM questions ORDER BY id DESC;`

## いたずら対策
同じ通信元から10分に3通まで／全体で10分に30通まで／300文字まで／URL不可／よそのサイトからの送信不可／ロボット用の見えない欄
（IPそのものは保存せず、日ごとに変わる目印だけ保存）
