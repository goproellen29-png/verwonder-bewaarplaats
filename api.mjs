import { getStore } from "@netlify/blobs";
import { createHash, randomUUID } from "node:crypto";

export const config = { path: "/api/*" };

const json = (d, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json" } });
const hash = (t) => createHash("sha256").update(String(t || "")).digest("hex");
const clip = (s, n) => String(s ?? "").trim().slice(0, n);
const num = (v) => Math.max(0, Math.min(5000, Math.round(Number(v) || 0)));
const okId = (s) => /^[\w-]{1,64}$/.test(String(s || ""));

export default async (req) => {
  const url = new URL(req.url);
  const [res, id] = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const me = hash(req.headers.get("x-token"));
  const m = req.method;
  const W = getStore("wonders"), I = getStore("images"), M = getStore("maps");

  const view = ({ ownerHash, ...o }) => ({ ...o, mine: ownerHash === me });
  const all = async (s) => {
    const { blobs } = await s.list();
    const rows = await Promise.all(blobs.map((b) => s.get(b.key, { type: "json" })));
    return rows.filter(Boolean).sort((a, b) => b.created - a.created);
  };

  try {
    // Foto's
    if (res === "img" && okId(id) && m === "GET") {
      const d = await I.get(id, { type: "arrayBuffer" });
      return d
        ? new Response(d, { headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=31536000, immutable" } })
        : json({ error: "Niet gevonden" }, 404);
    }

    // Verwonderingen
    if (res === "wonders") {
      if (m === "GET") return json((await all(W)).map(view));
      if (m === "POST") {
        const b = await req.json();
        const title = clip(b.title, 80);
        if (!title) return json({ error: "Geef je verwondering een titel" }, 400);
        let image = null;
        if (b.image) {
          const mm = /^data:image\/jpeg;base64,(.+)$/.exec(b.image);
          if (!mm || mm[1].length > 900000) return json({ error: "De foto is te groot of heeft een verkeerd formaat" }, 400);
          image = randomUUID();
          await I.set(image, new Blob([Buffer.from(mm[1], "base64")]));
        }
        const tags = (Array.isArray(b.tags) ? b.tags : []).map((t) => clip(t, 24).toLowerCase()).filter(Boolean).slice(0, 6);
        const w = { id: randomUUID(), title, note: clip(b.note, 400), tags, author: clip(b.author, 40), image, created: Date.now(), ownerHash: me };
        await W.setJSON(w.id, w);
        return json(view(w), 201);
      }
      if (m === "DELETE" && okId(id)) {
        const w = await W.get(id, { type: "json" });
        if (!w) return json({ error: "Niet gevonden" }, 404);
        if (w.ownerHash !== me) return json({ error: "Dit is niet jouw verwondering" }, 403);
        await W.delete(id);
        if (w.image) await I.delete(w.image);
        return json({ ok: true });
      }
    }

    // Landkaarten
    if (res === "maps") {
      if (m === "GET") return json((await all(M)).map(view));
      if (m === "POST") {
        const b = await req.json();
        const items = (Array.isArray(b.items) ? b.items : []).slice(0, 200).map((it) =>
          it.k === "t"
            ? { k: "t", text: clip(it.text, 60), x: num(it.x), y: num(it.y) }
            : { k: "w", id: clip(it.id, 64), x: num(it.x), y: num(it.y) }
        );
        let old = null;
        if (b.id) {
          if (!okId(b.id)) return json({ error: "Ongeldige kaart" }, 400);
          old = await M.get(b.id, { type: "json" });
          if (old && old.ownerHash !== me) return json({ error: "Dit is niet jouw kaart" }, 403);
        }
        const map = {
          id: old ? old.id : randomUUID(),
          title: clip(b.title, 80) || "Zonder titel",
          author: clip(b.author, 40),
          items,
          created: old ? old.created : Date.now(),
          ownerHash: me,
        };
        await M.setJSON(map.id, map);
        return json(view(map), old ? 200 : 201);
      }
      if (m === "DELETE" && okId(id)) {
        const old = await M.get(id, { type: "json" });
        if (!old) return json({ error: "Niet gevonden" }, 404);
        if (old.ownerHash !== me) return json({ error: "Dit is niet jouw kaart" }, 403);
        await M.delete(id);
        return json({ ok: true });
      }
    }
  } catch (e) {
    return json({ error: "Er ging iets mis op de server" }, 500);
  }
  return json({ error: "Onbekend adres" }, 404);
};
