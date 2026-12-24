// 本番と同じ条件（context が production・Turnstile の鍵あり）で変換の関数を 1 回呼ぶ、テスト用の補助。
// 通信はすべて偽物に替える。@netlify/blobs は本物を使い、接続先を環境変数で偽の URL に向ける。
import handler from "../netlify/functions/convert.mjs";

const ORIGIN = "https://ikezu.gatowostudio.com";
const BLOBS_URL = "https://blobs.test";
const ENV = {
  ANTHROPIC_API_KEY: "sk-test-dummy",
  TURNSTILE_SECRET: "dummy",
  NETLIFY_BLOBS_CONTEXT: Buffer.from(
    JSON.stringify({ siteID: "site", token: "t", edgeURL: BLOBS_URL, uncachedEdgeURL: BLOBS_URL }),
  ).toString("base64"),
};

// usedToday: 今日すでに変換した回数 / apiKeyMissing: true なら API キーを未設定にする
// blobsDown: true なら Blobs への要求をすべて拒否する（401。5xx と違い再送されないので、すぐ終わる）
// 関数の応答と、関数が呼んだ URL の一覧を返す。
export async function convertInProduction({ usedToday = 0, apiKeyMissing = false, blobsDown = false }) {
  const urls = [];
  const fakeFetch = async (input, { method = "GET" } = {}) => {
    const url = String(input);
    urls.push(url);
    if (url.includes("challenges.cloudflare.com")) return Response.json({ success: true });
    if (!url.startsWith(BLOBS_URL)) throw new Error("想定外の外部呼び出し: " + url);
    if (blobsDown) return new Response(null, { status: 401 });
    if (method.toUpperCase() === "PUT") return new Response(null, { headers: { etag: '"v2"' } });
    if (decodeURIComponent(url).includes("/day:")) return Response.json({ c: usedToday }, { headers: { etag: '"v1"' } });
    return new Response(null, { status: 404 });
  };

  const savedFetch = globalThis.fetch;
  const savedEnv = Object.fromEntries(Object.keys(ENV).map((name) => [name, process.env[name]]));
  globalThis.fetch = fakeFetch;
  Object.assign(process.env, ENV);
  if (apiKeyMissing) delete process.env.ANTHROPIC_API_KEY;
  try {
    const request = new Request(`${ORIGIN}/api/convert`, {
      method: "POST",
      headers: { origin: ORIGIN, "x-nf-client-connection-ip": "203.0.113.5" },
      body: JSON.stringify({ text: "本音", turnstileToken: "t" }),
    });
    const response = await handler(request, { deploy: { context: "production" } });
    return { response, urls };
  } finally {
    globalThis.fetch = savedFetch;
    for (const [name, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}
