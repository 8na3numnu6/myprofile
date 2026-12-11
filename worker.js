// 質問フォームの受け付け係（Cloudflare Worker）
// ・ページや画像はそのまま配信（ASSETS）
// ・POST /api/question だけここで受け取り、D1 データベース（DB）にしまう
// ・TURNSTILE_SECRET（秘密）があれば、ロボット確認に通った送信だけ受け付ける
// ・GITHUB_TOKEN（秘密）があれば、非公開の受付箱 INBOX_REPO に Issue としてコピーを入れる
// ・質問を「読む」窓口はページには作らない。読むのは受付箱か Cloudflare の管理画面（D1 → Console）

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
  try {
    await db.prepare(`ALTER TABLE questions ADD COLUMN inbox TEXT`).run();
  } catch {
    /* もう列がある */
  }
  tableReady = true;
}

async function handleQuestion(request, env, ctx) {
  if (!env.DB) return json(503, { error: "not_ready" });

  // よそのサイトからの送信はお断り
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== new URL(request.url).host) {
    return json(403, { error: "bad_origin" });
  }

  // 大きすぎる送信はお断り（質問300文字なら 4KB で十分）
  const len = Number(request.headers.get("content-length") || 0);
  if (len > 4096) return json(413, { error: "too_large" });

  let data;
  try {
    const raw = await request.text();
    if (raw.length > 4096) return json(413, { error: "too_large" });
    data = JSON.parse(raw);
  } catch {
    return json(400, { error: "bad_request" });
  }

  // ロボット用の見えない欄が埋まっていたら、受け取ったふりをして捨てる
  if (typeof data.website === "string" && data.website.trim() !== "") return json(200, { ok: true });

  const body = typeof data.body === "string" ? data.body.trim() : "";
  if (!body) return json(400, { error: "empty" });
  if ([...body].length > MAX_LEN) return json(400, { error: "too_long" });
  if (/(https?:\/\/|www\.)/i.test(body)) return json(400, { error: "no_links" });

  // ロボット確認（Cloudflare Turnstile）。TURNSTILE_SECRET が入っているときだけ必須にする
  if (env.TURNSTILE_SECRET) {
    const token = typeof data.turnstile === "string" ? data.turnstile : "";
    if (!token) return json(400, { error: "captcha" });
    const ok = await verifyTurnstile(env, token, request.headers.get("cf-connecting-ip"));
    if (!ok) return json(403, { error: "captcha" });
  }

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

  const res = await env.DB.prepare(`INSERT INTO questions (body, created_at, sender) VALUES (?1, ?2, ?3)`)
    .bind(body, now, sender)
    .run();

  // 非公開の受付箱（GitHub の Issue）にもコピーを入れる。失敗しても質問は D1 に残っている
  if (env.GITHUB_TOKEN && env.INBOX_REPO) {
    ctx.waitUntil(copyToInbox(env, res.meta && res.meta.last_row_id, body, now));
  } else {
    ctx.waitUntil(markInbox(env, res.meta && res.meta.last_row_id, "skipped: GITHUB_TOKEN or INBOX_REPO missing"));
  }

  return json(200, { ok: true });
}

async function verifyTurnstile(env, token, ip) {
  const form = new FormData();
  form.append("secret", String(env.TURNSTILE_SECRET).trim());
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  try {
    const r = await fetch(env.TURNSTILE_VERIFY_URL || "https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: form,
    });
    const d = await r.json();
    if (!d.success) console.error("turnstile failed", JSON.stringify(d["error-codes"] || []));
    return d.success === true;
  } catch (e) {
    console.error("turnstile error", e);
    return false;
  }
}

async function copyToInbox(env, id, body, now) {
  const when = new Date((now + 9 * 3600) * 1000).toISOString().replace("T", " ").slice(0, 16) + " (JST)";
  const short = [...body.replace(/\s+/g, " ")].slice(0, 40).join("");
  const api = (env.INBOX_API || "https://api.github.com").replace(/\/$/, "");
  try {
    const r = await fetch(`${api}/repos/${env.INBOX_REPO}/issues`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${String(env.GITHUB_TOKEN).trim().replace(/^bearer\s+/i, "")}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "content-type": "application/json",
        "user-agent": "myprofile-question-worker",
      },
      body: JSON.stringify({
        title: `Q${id ?? ""}: ${short}`,
        body: `${body}\n\n---\n届いた日時: ${when}\nD1 id: ${id ?? "?"}`,
      }),
    });
    if (r.ok) {
      await markInbox(env, id, "ok");
    } else {
      const t = (await r.text()).slice(0, 200);
      console.error("inbox copy failed", r.status, t);
      await markInbox(env, id, `failed ${r.status}: ${t}`);
    }
  } catch (e) {
    console.error("inbox copy error", e);
    await markInbox(env, id, `error: ${String(e).slice(0, 200)}`);
  }
}

// 受付箱に入れられたかどうかを D1 に書いておく（うまくいかないときの手がかり）
async function markInbox(env, id, status) {
  if (!id) return;
  try {
    await env.DB.prepare(`UPDATE questions SET inbox = ?1 WHERE id = ?2`).bind(status, id).run();
  } catch (e) {
    console.error("markInbox", e);
  }
}

// ── アクセスカウンター（あなたは〇番目のお客様です）
// 同じ通信元は1日1回だけ数える。IPそのものは保存せず、日ごとに変わる目印だけ
let counterReady = false;
async function ensureCounter(db) {
  if (counterReady) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS counter (id INTEGER PRIMARY KEY CHECK (id = 1), n INTEGER NOT NULL)`),
    db.prepare(`INSERT OR IGNORE INTO counter (id, n) VALUES (1, 0)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS visits (sender TEXT NOT NULL, day TEXT NOT NULL, PRIMARY KEY (sender, day))`),
  ]);
  counterReady = true;
}

async function handleVisit(request, env) {
  if (!env.DB) return json(503, { error: "not_ready" });
  await ensureCounter(env.DB);
  const ip = request.headers.get("cf-connecting-ip") || "";
  const day = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); // 日本の日付
  if (request.method === "POST" && ip) {
    const sender = (await sha256("visit|" + ip + "|" + day)).slice(0, 32);
    const ins = await env.DB.prepare(`INSERT OR IGNORE INTO visits (sender, day) VALUES (?1, ?2)`).bind(sender, day).run();
    if (ins.meta && ins.meta.changes > 0) {
      await env.DB.batch([
        env.DB.prepare(`UPDATE counter SET n = n + 1 WHERE id = 1`),
        env.DB.prepare(`DELETE FROM visits WHERE day < ?1`).bind(day),
      ]);
    }
  }
  const row = await env.DB.prepare(`SELECT n FROM counter WHERE id = 1`).first();
  return json(200, { n: row ? row.n : 0 });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/question") {
      if (request.method !== "POST") return json(405, { error: "method_not_allowed" });
      try {
        return await handleQuestion(request, env, ctx);
      } catch (e) {
        console.error(e);
        return json(500, { error: "server_error" });
      }
    }
    if (url.pathname === "/api/visit") {
      if (request.method !== "POST" && request.method !== "GET") return json(405, { error: "method_not_allowed" });
      try {
        return await handleVisit(request, env);
      } catch (e) {
        console.error(e);
        return json(500, { error: "server_error" });
      }
    }
    return env.ASSETS.fetch(request);
  },
};
