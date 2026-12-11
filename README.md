# てらこのプロフィール

X（@teraco__）で新しくフォローしてくれた人向けの自己紹介ページ。
モノクロ・ゴス・ドット絵。GitHub Pages で公開し、質問フォームの中身は Supabase にためる。

## ファイル
- `index.html` … ページ本体（プロフィール、#cosplay 写真置き場、#illust イラスト置き場、質問フォーム）
- `config.js` … Supabase の URL と公開キー（ここだけ書き換える）
- `supabase/setup.sql` … Supabase の SQL Editor で1回実行する設定
- `photos/`、`icon.jpg` … 画像

## 写真・イラストを足すとき
`index.html` の `cosWorks`（写真）/ `illWorks`（イラスト）に
`{src:"photos/ファイル名.jpg", t:"キャラ名", n:"作品名"}` を1行足して、画像を `photos/` に置く。

## 質問フォームのしくみ
- 誰でも「書く」だけできる。「読む・消す・直す」は誰にもできない（Row Level Security）
- 届いた質問は Supabase の管理画面 → Table Editor → `questions` で読む
- いたずら対策：同じ通信元から10分に3通まで／全体で10分に30通まで／URL入りは不可／300文字まで
  ＋ページ側で60秒の連投待ち、ロボット用の見えない入力欄
- `config.js` に書くのは「anon public」か「Publishable」キーだけ。`service_role` / `secret` キーは絶対に置かない
