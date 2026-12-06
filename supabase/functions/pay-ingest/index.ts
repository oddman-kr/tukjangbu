// 카드 결제 자동 기록: 폰(툭장부 앱)이 결제 알림에서 뽑은 금액·가맹점·카드만 보내면 바로 지출로 저장해요.
// 앱을 열지 않아도 돼요. 인증은 기기 전용 키(pay_devices, 해시로만 보관)로 해요.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type" };
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
function serviceKey(): string {
  try { const o = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"); const v = o.default ?? Object.values(o)[0]; if (v) return String(v); } catch (_) { /* */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}
async function sha256(s: string) { const b = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))); return [...b].map((x) => x.toString(16).padStart(2, "0")).join(""); }
const kst = (ms: number) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    const key = String(body.key || "");
    if (!/^[0-9a-f]{48}$/.test(key)) return json({ ok: false, message: "bad key" }, 401);
    const db = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(), { auth: { persistSession: false } });
    const { data: dev } = await db.from("pay_devices").select("id,user_id,household_id").eq("key_hash", await sha256(key)).maybeSingle();
    if (!dev) return json({ ok: false, message: "unknown device" }, 401);
    const { data: mem } = await db.from("members").select("id,role").eq("user_id", dev.user_id).eq("household_id", dev.household_id).maybeSingle();
    if (!mem) return json({ ok: false, message: "not a member" }, 403);
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 20);
    if (!items.length) return json({ ok: true, saved: [] });
    const hh = dev.household_id;
    const [{ data: cats }, { data: led }, { data: hist }] = await Promise.all([
      db.from("categories").select("name,keywords,sort").eq("household_id", hh).eq("type", "지출").eq("archived", false).order("sort"),
      db.from("ledgers").select("id").eq("household_id", hh).eq("is_default", true).maybeSingle(),
      db.from("transactions").select("description,category").eq("household_id", hh).eq("type", "지출").is("deleted_at", null).order("created_at", { ascending: false }).limit(400),
    ]);
    const guess = (m: string) => {
      const low = m.toLowerCase();
      const h = (hist ?? []).find((t: any) => t.description && t.description.toLowerCase() === low);
      if (h) return h.category;
      let best = "", bl = 0;
      for (const c of cats ?? []) for (const k of String(c.keywords || "").split(",").map((x: string) => x.trim()).filter(Boolean)) {
        if (low.includes(k.toLowerCase()) && k.length > bl) { best = c.name; bl = k.length; }
      }
      return best || (cats ?? []).find((c: any) => /기타/.test(c.name))?.name || (cats ?? [])[0]?.name || "기타";
    };
    const saved: any[] = [], errors: string[] = [];
    for (const it of items) {
      const amount = Math.round(Number(it.amount) || 0), id = String(it.id || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 50);
      if (!id || amount <= 0 || amount > 50000000) continue;
      const merchant = String(it.merchant || "카드 결제").slice(0, 100), at = Number(it.at) || Date.now(), cat = guess(merchant);
      const row = { id: crypto.randomUUID(), household_id: hh, client_id: "pay-" + id, member_id: mem.id, ledger_id: led?.id ?? null, date: kst(at), type: "지출", category: cat, amount, amount_base: amount,
        scope: mem.role === "child" ? "개인" : "공용", description: merchant, method: String(it.card || "").slice(0, 40), memo: "카드 알림", source: "card", created_by: dev.user_id };
      const { error } = await db.from("transactions").insert(row);
      if (!error || String(error.code) === "23505") saved.push({ id, category: cat, dup: !!error }); else errors.push(error.message);
    }
    await db.from("pay_devices").update({ last_used: new Date().toISOString() }).eq("id", dev.id);
    return json({ ok: true, saved, errors });
  } catch (e) {
    return json({ ok: false, message: e instanceof Error ? e.message : String(e) }, 500);
  }
});
