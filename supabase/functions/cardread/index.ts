import { createClient } from "npm:@supabase/supabase-js@2";

const MODEL = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning";
// Used in order only when the main model is busy / unavailable. A model NVIDIA doesn't offer is skipped.
const BACKUPS = ["nvidia/nemotron-nano-12b-v2-vl", "meta/llama-3.2-90b-vision-instruct", "meta/llama-4-maverick-17b-128e-instruct"];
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
    let last = "", busyCode = 0;
    const strip = (t: string) => t.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim();
    const BUSY = [429, 500, 502, 503, 504, 599];
    const call = async (model: string, thinking: boolean) => {
      try {
        return await fetch("https://integrate.api.nvidia.com/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ model, temperature: 0, max_tokens: thinking ? 8192 : 2048,
            ...(model === MODEL && !thinking ? { chat_template_kwargs: { enable_thinking: false } } : {}),
            messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url } }] }] }),
        });
      } catch { return new Response(null, { status: 599 }); }
    };
    // Each step: [model, use reasoning, waits between busy retries]
    const plan: [string, boolean, number[]][] = [
      [MODEL, false, [2000, 4000, 7000]],
      ...BACKUPS.map((m): [string, boolean, number[]] => [m, false, [2000, 4000]]),
      [MODEL, true, [3000]],
    ];
    for (const [model, thinking, waits] of plan) {
      for (let tries = 0; ; tries++) {
        const r = await call(model, thinking);
        if (BUSY.includes(r.status)) {
          busyCode = r.status;
          if (tries < waits.length) { await new Promise(z => setTimeout(z, waits[tries])); continue; }
          break; // still busy: move on to the next model
        }
        if (!r.ok) { if (model === MODEL && !thinking) last = `NVIDIA answered ${r.status}`; break; } // e.g. backup not offered: skip it
        const j = await r.json();
        const txt = strip(j.choices?.[0]?.message?.content ?? "");
        if (txt) return out({ content: txt, model });
        last = "empty answer";
        break;
      }
    }
    if (busyCode && last !== "empty answer") last = `NVIDIA's card reader is busy right now (error ${busyCode}). Wait a minute and try again, or enter the scores by hand.`;
    return out({ error: last }, 502);
  } catch (e) {
    return out({ error: String((e as Error).message || e) }, 500);
  }
});
