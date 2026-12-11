// Supabase の設定（てらこさんのプロジェクトの値に書き換える）
// ・supabaseUrl … Project Settings > API(Data API) の「Project URL」
// ・supabaseKey … 「anon public」キー、または「Publishable key」（sb_publishable_ で始まる）
// この2つは公開して大丈夫な値。「service_role」「secret」キーは絶対にここに書かないこと。
window.TERACO_CONFIG = {
  supabaseUrl: "https://xxxx.supabase.co",
  supabaseKey: ""
};
