const OK = ["https://missflourish.pages.dev", "https://myflourish.pages.dev"], hits = new Map();
export default {
  async fetch(req, env) {
    const o = req.headers.get("Origin") || "";
    const h = { "Access-Control-Allow-Origin": OK.includes(o) ? o : OK[0], "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Content-Type": "application/json" };
    const out = (x, s = 200) => new Response(JSON.stringify(x), { status: s, headers: h });
    if (req.method === "OPTIONS") return new Response(null, { headers: h });
    if (req.method !== "POST" || !OK.includes(o)) return out({ error: "no" }, 403);
    const ip = req.headers.get("CF-Connecting-IP") || "x", now = Date.now(), l = (hits.get(ip) || []).filter((t) => now - t < 36e5);
    if (l.length >= 40) return out({ error: "busy" }, 429);
    l.push(now); hits.set(ip, l);
    let b; try { b = await req.json(); } catch { return out({ error: "bad" }, 400); }
    const m = (b.messages || []).slice(-10).map((x) => ({ role: x.role === "assistant" ? "assistant" : "user", content: String(x.content || "").slice(0, 2000) }));
    try {
      const r = await env.AI.run("@cf/google/gemma-4-26b-a4b-it", { messages: [{ role: "system", content: String(b.system || "").slice(0, 9000) }, ...m], max_tokens: 600 });
      return out({ reply: r?.response ?? r?.choices?.[0]?.message?.content ?? "" });
    } catch (e) { return out({ error: "ai" }, 503); }
  },
};
