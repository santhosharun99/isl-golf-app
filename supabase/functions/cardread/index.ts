import { createClient } from "npm:@supabase/supabase-js@2";

const MODEL = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const auth = req.headers.get("Authorization") ?? "";
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data: staff } = await sb.rpc("is_staff");
    if (!staff) return out({ error: "Only tournament staff can read cards" }, 403);
    const key = Deno.env.get("NVIDIA_API_KEY");
    if (!key) return out({ error: "NVIDIA key not set on the server" }, 500);
    const { prompt, image, ping } = await req.json();
    if (ping) return out({ ok: true, model: MODEL });
    if (!prompt || !image || String(image).length > 8_000_000) return out({ error: "bad request" }, 400);
    const url = String(image).startsWith("data:") ? image : "data:image/jpeg;base64," + image;
    let last = "";
    for (let i = 0; i < 3; i++) {
      const r = await fetch("https://integrate.api.nvidia.com/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ model: MODEL, temperature: 0, max_tokens: i === 0 ? 1024 : 8192,
          ...(i === 0 ? { chat_template_kwargs: { enable_thinking: false } } : {}),
          messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url } }] }] }),
      });
      if (!r.ok) { last = `NVIDIA answered ${r.status}`; await new Promise(z => setTimeout(z, 1500)); continue; }
      const j = await r.json();
      let txt: string = j.choices?.[0]?.message?.content ?? "";
      if (!txt.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim() && i === 0) { last = "empty answer"; continue; }
      txt = txt.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim();
      if (txt) return out({ content: txt });
      last = "empty answer";
    }
    return out({ error: last }, 502);
  } catch (e) {
    return out({ error: String((e as Error).message || e) }, 500);
  }
});
