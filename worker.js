// 質問フォームの受け付け係（Cloudflare Worker）
// ・ページや画像はそのまま配信（ASSETS）
// ・POST /api/question だけここで受け取り、D1 データベース（DB）にしまう
// ・質問を「読む」窓口は作らない。読むのは Cloudflare の管理画面（D1 → Console）から

const MAX_LEN = 300;
const PER_SENDER = 3;   // 同じ通信元から 10分に3通まで
const PER_ALL = 30;     // 全体で 10分に30通まで
const WINDOW_SEC = 600;

const json = (status, obj) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

let tableReady = false;
async function ensureTable(db) {
  if (tableReady) return;
  await db.batch([
    db.prepare(
      `CREATE TABLE IF NOT EXISTS questions (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         body TEXT NOT NULL,
         created_at INTEGER NOT NULL,
         sender TEXT
       )`
    ),
    db.prepare(`CREATE INDEX IF NOT EXISTS questions_created ON questions (created_at)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS questions_sender ON questions (sender, created_at)`),
  ]);
  tableReady = true;
}

async function handleQuestion(request, env) {
  if (!env.DB) return json(503, { error: "not_ready" });

  // よそのサイトからの送信はお断り
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== new URL(request.url).host) {
    return json(403, { error: "bad_origin" });
  }

  let data;
  try {
    data = await request.json();
  } catch {
    return json(400, { error: "bad_request" });
  }

  // ロボット用の見えない欄が埋まっていたら、受け取ったふりをして捨てる
  if (typeof data.website === "string" && data.website.trim() !== "") return json(200, { ok: true });

  const body = typeof data.body === "string" ? data.body.trim() : "";
  if (!body) return json(400, { error: "empty" });
  if ([...body].length > MAX_LEN) return json(400, { error: "too_long" });
  if (/(https?:\/\/|www\.)/i.test(body)) return json(400, { error: "no_links" });

  await ensureTable(env.DB);

  const now = Math.floor(Date.now() / 1000);
  const since = now - WINDOW_SEC;
  const ip = request.headers.get("cf-connecting-ip") || "";
  const day = new Date().toISOString().slice(0, 10);
  // IPそのものは保存しない。日ごとに変わる目印だけ
  const sender = ip ? (await sha256(ip + "|" + day)).slice(0, 32) : null;

  const [mine, all] = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS n FROM questions WHERE sender = ?1 AND created_at > ?2`).bind(sender, since),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM questions WHERE created_at > ?1`).bind(since),
  ]);
  if (sender && mine.results[0].n >= PER_SENDER) return json(429, { error: "slow_down" });
  if (all.results[0].n >= PER_ALL) return json(429, { error: "busy" });

  await env.DB.prepare(`INSERT INTO questions (body, created_at, sender) VALUES (?1, ?2, ?3)`)
    .bind(body, now, sender)
    .run();

  return json(200, { ok: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/question") {
      if (request.method !== "POST") return json(405, { error: "method_not_allowed" });
      try {
        return await handleQuestion(request, env);
      } catch (e) {
        console.error(e);
        return json(500, { error: "server_error" });
      }
    }
    return env.ASSETS.fetch(request);
  },
};
