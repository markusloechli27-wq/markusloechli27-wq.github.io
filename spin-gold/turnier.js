/* Turnier & Bounty: Range-Viewer für die eigene Range-Datenbank (Format rye-range-import/1).
   Die Kurs-Ranges liegen bewusst NICHT im öffentlichen Repo. Sie werden pro Gerät aus der eigenen
   Datei geladen und nur im Browser (IndexedDB) gespeichert.
   Einbau: eine Zeile <script src="turnier.js?v=…"></script> nach dem Haupt-Script. Das Modul hängt sich
   an renderCashCharts() und an den gemeinsamen Zustand cc (cc.game = "mtt" | "pko"). */
(() => {
  "use strict";
  if (typeof window.renderCashCharts !== "function" || typeof cc === "undefined" || !document.getElementById("chartGame")) return;

  // ---------- Grundlagen ----------
  const RK = "AKQJT98765432";
  const HANDS = [], CMB = [];
  for (let r = 0; r < 13; r++) for (let c = 0; c < 13; c++) {
    HANDS.push(r === c ? RK[r] + RK[r] : r < c ? RK[r] + RK[c] + "s" : RK[c] + RK[r] + "o");
    CMB.push(r === c ? 6 : r < c ? 4 : 12);
  }
  const HIDX = Object.fromEntries(HANDS.map((h, i) => [h, i]));
  const MODES = {
    mtt: { label: "Turnier", viewers: [["Tournament Masterclass Expert", "Masterclass"], ["6Max Hyper SNG", "6Max Hyper SNG"]] },
    pko: { label: "Bounty", viewers: [["Bounty Beast Ranges", "Bounty Beast"]] },
  };
  const el = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const de = (v, d = 1) => Number(v).toFixed(d).replace(".", ",");

  // ---------- Farben (Material-Palette wie im Range Viewer) ----------
  const MDL = { red: "#f44336", pink: "#e91e63", purple: "#9c27b0", "deep-purple": "#673ab7", indigo: "#3f51b5", blue: "#2196f3", "light-blue": "#03a9f4", cyan: "#00bcd4", teal: "#009688", green: "#4caf50", "light-green": "#8bc34a", lime: "#cddc39", yellow: "#ffeb3b", amber: "#ffc107", orange: "#ff9800", "deep-orange": "#ff5722", orangered: "#ff5722", brown: "#795548", grey: "#9e9e9e", gray: "#9e9e9e", "blue-grey": "#607d8b", "blue-gray": "#607d8b", black: "#212121", white: "#fafafa" };
  const SPARE = ["#4caf50", "#2196f3", "#ff9800", "#9c27b0", "#00bcd4", "#e91e63", "#cddc39", "#795548"];
  const hex2 = h => { h = h.replace("#", ""); if (h.length === 3) h = [...h].map(x => x + x).join(""); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
  const mix = (a, b, t) => "#" + hex2(a).map((v, i) => Math.round(v + (hex2(b)[i] - v) * t).toString(16).padStart(2, "0")).join("");
  function colorOf(name, i) {
    let s = String(name || "").toLowerCase().trim().replace(/^mdl-color--/, "");
    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(s)) return s;
    let shade = 500; const m = s.match(/^(.*?)-a?(\d{2,3})$/);
    if (m && MDL[m[1]]) { s = m[1]; shade = +m[2]; }
    const base = MDL[s] || SPARE[i % SPARE.length];
    if (shade === 500) return base;
    return shade < 500 ? mix(base, "#ffffff", Math.min(.85, (500 - shade) / 500 * 1.4)) : mix(base, "#000000", Math.min(.6, (shade - 500) / 400 * .55));
  }
  const inkOn = c => { const [r, g, b] = hex2(c).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b > .42 ? "#14201b" : "#ffffff"; };

  // ---------- Speicher (nur auf diesem Gerät) ----------
  const DBN = "rye-ranges", KEY = "ranges";
  const idb = () => new Promise((res, rej) => { const q = indexedDB.open(DBN, 1); q.onupgradeneeded = () => q.result.createObjectStore("kv"); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  async function dbGet() { try { const db = await idb(); return await new Promise((res, rej) => { const q = db.transaction("kv").objectStore("kv").get(KEY); q.onsuccess = () => res(q.result || null); q.onerror = () => rej(q.error); }); } catch (e) { return null; } }
  async function dbSet(v) { try { const db = await idb(); await new Promise((res, rej) => { const t = db.transaction("kv", "readwrite"); v == null ? t.objectStore("kv").delete(KEY) : t.objectStore("kv").put(v, KEY); t.oncomplete = res; t.onerror = () => rej(t.error); }); return true; } catch (e) { return false; } }
  const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

  // ---------- Verschlüsseltes Paket (rye.bin) ----------
  // Aufbau: "RYE1" + 12 Byte IV + AES-256-GCM(gzip(JSON)). Der Schlüssel steht nicht im Repo; er wird
  // einmal pro Gerät eingefügt (oder per Link …#rye=SCHLÜSSEL) und bleibt nur auf dem Gerät.
  const BUNDLE = "rye.bin", BUNDLE_V = "e429e5b7e8";
  const b64u = t => { t = String(t || "").trim().replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/]/g, ""); while (t.length % 4) t += "="; return Uint8Array.from(atob(t), c => c.charCodeAt(0)); };
  async function openBundle(keyText) {
    const res = await fetch(BUNDLE + (BUNDLE_V ? "?v=" + BUNDLE_V : ""));
    if (!res.ok) throw new Error("nobundle");
    const buf = new Uint8Array(await res.arrayBuffer());
    if (String.fromCharCode(...buf.slice(0, 4)) !== "RYE1") throw new Error("nobundle");
    let raw; try { raw = b64u(keyText); } catch (e) { throw new Error("badkey"); }
    if (raw.length !== 32) throw new Error("badkey");
    const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
    let plain; try { plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(4, 16) }, key, buf.slice(16)); } catch (e) { throw new Error("badkey"); }
    const txt = await new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
    return normalize(JSON.parse(txt));
  }
  let bundleThere = null;
  const checkBundle = () => bundleThere ?? (bundleThere = fetch(BUNDLE + (BUNDLE_V ? "?v=" + BUNDLE_V : ""), { method: "HEAD" }).then(r => r.ok).catch(() => false));
  async function unlock(keyText, quiet) {
    const msg = t => { if (!quiet) for (const id of ["ryeMsg", "ryeDataMsg"]) { const m = el(id); if (m) m.textContent = t; } };
    msg("Entschlüssele …");
    try {
      const rs = await openBundle(keyText);
      const byId = new Map((DATA || []).map(r => [r.id, r])); for (const r of rs) byId.set(r.id, r);
      DATA = [...byId.values()]; index();
      const ok = await dbSet(DATA);
      lsSet("rye-key", String(keyText).trim()); lsSet("rye-bundle-v", BUNDLE_V || "1");
      msg(`${rs.length} Ranges entschlüsselt${ok ? " und auf diesem Gerät gespeichert" : ""}.`);
      render(); return true;
    } catch (e) {
      msg(e.message === "badkey" ? "Der Schlüssel passt nicht. Bitte genau so einfügen, wie ich ihn dir geschickt habe." : e.message === "nobundle" ? "Das Range-Paket ist noch nicht in der App." : "Entschlüsseln hat nicht geklappt: " + e.message);
      return false;
    }
  }

  // ---------- Import ----------
  function normalize(doc) {
    const list = Array.isArray(doc) ? doc : doc && Array.isArray(doc.ranges) ? doc.ranges : null;
    if (!list) throw new Error("In der Datei stehen keine Ranges (erwartet wird das Format rye-range-import/1).");
    const out = [];
    for (const r of list) {
      if (!r || !Array.isArray(r.actions)) continue;
      const a = r.actions.map((x, i) => {
        const h = {};
        for (const [k, f] of Object.entries(x.hands || {})) if (HIDX[k] != null && +f > 0) h[k] = Math.min(1, +f);
        return { n: String(x.name ?? `Aktion ${i + 1}`), c: String(x.color ?? ""), k: Number.isFinite(+x.combos) ? +x.combos : null, h };
      }).filter(x => Object.keys(x.h).length || x.k);
      const played = a.reduce((t, x) => t + Object.entries(x.h).reduce((s, [k, f]) => s + CMB[HIDX[k]] * f, 0), 0);
      out.push({
        id: String(r.id ?? [r.viewer, r.category, r.variant, r.position].join("|")),
        v: String(r.viewer ?? "Unbekannt"), cat: String(r.category ?? "—"), vr: String(r.variant ?? "—"), pos: String(r.position ?? "—"),
        tot: Number.isFinite(+r.combos_total) && +r.combos_total > 0 ? +r.combos_total : Math.round(played),
        pct: Number.isFinite(+r.coverage_pct) && +r.coverage_pct > 0 ? +r.coverage_pct : played / 13.26,
        notes: String(r.notes || "").trim(), a,
      });
    }
    if (!out.length) throw new Error("Die Datei enthält keine lesbaren Ranges.");
    return out;
  }
  async function importFiles(files) {
    const msg = t => { for (const id of ["ryeMsg", "ryeDataMsg"]) { const m = el(id); if (m) m.textContent = t; } };
    msg("Lese Datei …");
    const byId = new Map((DATA || []).map(r => [r.id, r]));
    let n = 0;
    try {
      for (const f of files) { const rs = normalize(JSON.parse(await f.text())); for (const r of rs) { byId.set(r.id, r); n++; } }
    } catch (e) { msg(e instanceof SyntaxError ? "Die Datei ist kein gültiges JSON." : e.message); return; }
    DATA = [...byId.values()]; index();
    const ok = await dbSet(DATA);
    msg(`${n} Ranges geladen${ok ? " und auf diesem Gerät gespeichert" : " (Speichern im Browser hat nicht geklappt, nach dem Neuladen sind sie weg)"}.`);
    render();
  }

  // ---------- Daten & Auswahl ----------
  let DATA = null, BYV = new Map();
  function index() {
    BYV = new Map();
    for (const r of DATA || []) {
      if (!BYV.has(r.v)) BYV.set(r.v, new Map());
      const cats = BYV.get(r.v);
      if (!cats.has(r.cat)) cats.set(r.cat, new Map());
      const vrs = cats.get(r.cat);
      if (!vrs.has(r.vr)) vrs.set(r.vr, []);
      vrs.get(r.vr).push(r);
    }
  }
  const st = Object.assign({ src: {}, sel: {}, hand: "", q: "", focus: null }, lsGet("rye-view", {}));
  st.focus = null;
  const save = () => lsSet("rye-view", { src: st.src, sel: st.sel, hand: st.hand });
  const viewersFor = mode => MODES[mode].viewers.filter(([v]) => BYV.has(v));
  function current(mode) {
    const vs = viewersFor(mode); if (!vs.length) return null;
    let v = st.src[mode]; if (!vs.some(x => x[0] === v)) v = st.src[mode] = vs[0][0];
    const cats = BYV.get(v), s = st.sel[v] = st.sel[v] || {};
    if (!cats.has(s.cat)) s.cat = cats.keys().next().value;
    const vrs = cats.get(s.cat); if (!vrs.has(s.vr)) s.vr = vrs.keys().next().value;
    const list = vrs.get(s.vr); let r = list.find(x => x.pos === s.pos); if (!r) { r = list[0]; s.pos = r.pos; }
    return { v, cats, vrs, list, r, s };
  }
  function select(r) { st.src[cc.game] = r.v; st.sel[r.v] = { cat: r.cat, vr: r.vr, pos: r.pos }; st.focus = null; save(); render(); }

  // ---------- Hand-Eingabe ----------
  function parseHand(t) {
    t = String(t || "").replace(/\s+/g, "").replace(/10/g, "T"); if (!t) return [];
    const one = (a, b, k) => { let i = RK.indexOf(a), j = RK.indexOf(b); if (i < 0 || j < 0) return null; if (i > j) [i, j] = [j, i]; return i === j ? i * 14 : k === "s" ? i * 13 + j : j * 13 + i; };
    let m = t.match(/^([2-9TJQKA])([shdc♠♥♦♣])([2-9TJQKA])([shdc♠♥♦♣])$/i);
    if (m) { const k = m[2].toLowerCase() === m[4].toLowerCase() ? "s" : "o"; const x = one(m[1].toUpperCase(), m[3].toUpperCase(), k); return x == null ? [] : [x]; }
    m = t.match(/^([2-9TJQKA])([2-9TJQKA])([so])?$/i); if (!m) return [];
    const a = m[1].toUpperCase(), b = m[2].toUpperCase(), k = (m[3] || "").toLowerCase();
    if (a === b) { const x = one(a, b); return x == null ? [] : [x]; }
    return (k ? [k] : ["s", "o"]).map(z => one(a, b, z)).filter(x => x != null);
  }

  // ---------- Darstellung ----------
  const root = document.createElement("div");
  root.id = "ryeCharts"; root.hidden = true;
  root.innerHTML = `
  <style>
    body.rye-on #chartNotes { display: none !important; }
    #ryeCharts .mcell { cursor: default; }
    #ryeCharts .rye-leg button { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; padding: 2px 6px; border-radius: 6px; }
    #ryeCharts .rye-leg button[aria-pressed="true"] { outline: 2px solid var(--gold); }
    #ryeCharts .rye-leg small { color: var(--muted); font-family: var(--font-mono); font-size: 11.5px; }
    #ryeCharts .rye-wide { max-width: none; width: 100%; }
    #ryeCharts .rye-wide select, #ryeCharts .rye-wide input { width: 100%; max-width: 100%; }
    #ryeCharts .rye-hits { display: grid; gap: 6px; }
    #ryeCharts .rye-hits button { text-align: left; }
    #ryeCharts .rye-bp { display: grid; gap: 8px; }
    #ryeCharts .rye-bp .chiprow .field { max-width: 170px; }
    #ryeCharts .rye-bpv { font-family: var(--font-display); font-weight: 700; font-size: 30px; line-height: 1; }
    #ryeCharts .rye-band { display: inline-block; padding: 2px 8px; border-radius: 6px; font-weight: 600; font-size: 13px; }
    #ryeCharts .rye-band.r { background: var(--bad-soft, #f6dad7); color: var(--bad, #b3261e); }
    #ryeCharts .rye-band.y { background: var(--warn-soft, #f7e3cf); color: var(--warn, #a0520f); }
    #ryeCharts .rye-band.g { background: var(--ok-soft, #d8efe1); color: var(--ok, #1d7a47); }
    #ryeCharts .rye-mixed { font-family: var(--font-mono); font-size: 12.5px; color: var(--muted); }
    #ryeCharts .rye-nots { display: grid; gap: 10px; font-size: 13.5px; }
    #ryeCharts .rye-nots > div { display: grid; gap: 2px; min-width: 0; }
    #ryeCharts .rye-nots .mono { font-family: var(--font-mono); word-break: break-word; }
  </style>
  <div class="drop" id="ryeDrop" hidden>
    <b id="ryeDropHead">Range-Datei laden</b>
    <span class="sub" id="ryeDropSub">Wähl <span class="mono">alle_ranges.json</span> aus deiner Range-Datenbank (oder die Einzeldateien für Turnier und Bounty). Die Ranges bleiben nur auf diesem Gerät gespeichert und werden nirgends hochgeladen.</span>
    <div class="row-btns" id="ryeKeyRow" hidden><label class="field rye-wide" for="ryeKey">Schlüssel<input id="ryeKey" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Schlüssel hier einfügen"></label><button class="btn primary" type="button" id="ryeUnlock">Entsperren</button></div>
    <div class="row-btns"><button class="btn" type="button" id="ryePick">Datei wählen</button></div>
    <span class="sub" id="ryeMsg" aria-live="polite"></span>
  </div>
  <input type="file" id="ryeFile" multiple hidden>
  <div class="tool" id="ryeTool" hidden>
    <div class="left">
      <div class="controls">
        <div class="row" id="ryeSrcRow"><h3>Quelle</h3><div class="seg" id="ryeSrc" role="group"></div></div>
        <div class="row"><label class="field rye-wide" for="ryeQ">Suchen (z. B. „BB covers“, „20bb“, „Squeez“)<input id="ryeQ" type="search" autocomplete="off" placeholder="Stichwort"></label><div class="rye-hits" id="ryeHits"></div></div>
        <div class="row"><h3>Spot</h3><div class="seg" id="ryeCat" role="group"></div></div>
        <div class="row" id="ryeVarRow"><h3>Variante</h3><div id="ryeVar"></div></div>
        <div class="row" id="ryePosRow"><h3 id="ryePosLab">Position</h3><div class="seg" id="ryePos" role="group"></div></div>
      </div>
      <div class="board">
        <div class="board-head"><div class="board-title" id="ryeTitle"></div><span class="badge" id="ryeBadge"></span></div>
        <div class="cgrid" id="ryeGrid" aria-label="Range-Matrix Turnier"></div>
        <div class="clegend rye-leg" id="ryeLegend"></div>
      </div>
    </div>
    <div class="right">
      <div class="panel">
        <label class="field" for="ryeHand">Hand markieren<input id="ryeHand" type="text" maxlength="12" placeholder="z. B. AJo oder AhJd"></label>
        <div class="stats" id="ryeStats"></div>
        <p class="note" id="ryeNote"></p>
        <div id="ryeNots"></div>
        <details class="chips rye-bp" id="ryeBp" hidden>
          <summary>Bounty Power rechnen</summary>
          <div class="chiprow">
            <label class="field" for="bpB">Bounty des Gegners (gewinnbar)<input id="bpB" type="number" inputmode="decimal" min="0" step="any" value="1"></label>
            <label class="field" for="bpB0">Start-Bounty<input id="bpB0" type="number" inputmode="decimal" min="0" step="any" value="1"></label>
            <label class="field" for="bpS">Stack at Risk (Chips)<input id="bpS" type="number" inputmode="decimal" min="0" step="any" placeholder="eff. Stack"></label>
            <label class="field" for="bpS0">Start-Stack (Chips)<input id="bpS0" type="number" inputmode="decimal" min="0" step="any" placeholder="z. B. 20000"></label>
          </div>
          <div class="chiprow">
            <label class="field" for="bpPot">Pot vor deinem Call (Chips)<input id="bpPot" type="number" inputmode="decimal" min="0" step="any" placeholder="inkl. Jam"></label>
            <label class="field" for="bpCall">Zu callen (Chips)<input id="bpCall" type="number" inputmode="decimal" min="0" step="any"></label>
            <label class="field" for="bpF">Wert 1 Start-Bounty in Start-Stacks<input id="bpF" type="number" inputmode="decimal" min="0" max="1" step="0.05" value="0.25"></label>
            <label class="toggle"><input type="checkbox" id="bpCover" checked> Ich decke den Gegner</label>
          </div>
          <div id="bpOut"></div>
          <p class="fine">Bounty Power = (gewinnbares Bounty ÷ Start-Bounty) ÷ (Stack at Risk ÷ Start-Stack). Rot bis 0,5 (bis ca. 3 Punkte weniger Equity nötig), gelb 0,5–1,7 (3–8 Punkte), grün ab 1,7 (8–50 Punkte); BP 1 ≈ 5–6 Punkte. Gilt für Jams mit 11–100 BB, nur ChipEV: ICM-Prämie abziehen, 0,25–0,5 Punkte Edge addieren. Ein Start-Bounty ist früh ca. ¼ Start-Stack wert, später bis ½ (Bounty Beast). Gewinnbar ist bei PKO nur der sofort ausgezahlte Teil; welcher Wert am Sitz steht, hängt vom Anbieter ab.</p>
        </details>
        <details class="chips" id="ryeDataBox">
          <summary>Range-Datei</summary>
          <p class="hint" id="ryeDataInfo"></p>
          <div class="chiprow"><button class="btn" type="button" id="ryeAdd">Datei hinzufügen oder ersetzen</button><button class="btn" type="button" id="ryeClear">Vom Gerät löschen</button></div>
          <p class="hint" id="ryeDataMsg" aria-live="polite"></p>
        </details>
      </div>
    </div>
  </div>`;
  (el("cashCharts") || el("chartGame")).after(root);

  el("ryeUnlock").onclick = () => unlock(el("ryeKey").value);
  el("ryeKey").addEventListener("keydown", e => { if (e.key === "Enter") unlock(el("ryeKey").value); });
  const pick = () => el("ryeFile").click();
  el("ryePick").onclick = pick; el("ryeAdd").onclick = pick;
  el("ryeFile").onchange = e => { const f = [...e.target.files]; e.target.value = ""; if (f.length) importFiles(f); };
  const dz = el("ryeDrop");
  dz.addEventListener("dragover", e => { e.preventDefault(); dz.classList.add("over"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("over"));
  dz.addEventListener("drop", e => { e.preventDefault(); dz.classList.remove("over"); const f = [...(e.dataTransfer?.files || [])]; if (f.length) importFiles(f); });
  let clearArmed = 0;
  el("ryeClear").onclick = async () => {
    if (Date.now() - clearArmed > 4000) { clearArmed = Date.now(); el("ryeClear").textContent = "Wirklich löschen?"; return; }
    clearArmed = 0; el("ryeClear").textContent = "Vom Gerät löschen";
    await dbSet(null); try { localStorage.removeItem("rye-key"); localStorage.removeItem("rye-bundle-v"); } catch (e) {} DATA = []; index(); el("ryeMsg").textContent = "Die Ranges sind von diesem Gerät gelöscht."; render();
  };
  el("ryeHand").value = st.hand || "";
  el("ryeHand").addEventListener("input", e => { st.hand = e.target.value.trim(); save(); render(); });
  el("ryeQ").addEventListener("input", e => { st.q = e.target.value; renderHits(); });
  for (const id of ["bpB", "bpB0", "bpS", "bpS0", "bpPot", "bpCall", "bpF", "bpCover"]) el(id).addEventListener("input", renderBp);
  const bpSaved = lsGet("rye-bp", null);
  if (bpSaved) for (const [k, v] of Object.entries(bpSaved)) { const i = el(k); if (i) i.type === "checkbox" ? (i.checked = !!v) : (i.value = v); }

  const segBtns = (box, opts, cur, onPick) => {
    box.innerHTML = opts.map(([v, l], i) => `<button type="button" class="btn" data-i="${i}" aria-pressed="${v === cur}">${esc(l)}</button>`).join("");
    box.querySelectorAll("[data-i]").forEach(b => b.onclick = () => onPick(opts[+b.dataset.i][0]));
  };

  function renderHits() {
    const box = el("ryeHits"), q = st.q.trim().toLowerCase();
    if (q.length < 2 || !DATA) { box.replaceChildren(); return; }
    const toks = q.split(/\s+/), names = new Set(MODES[cc.game]?.viewers.map(x => x[0]));
    const hits = DATA.filter(r => names.has(r.v) && (txt => toks.every(t => txt.includes(t) || (t.length > 4 && txt.includes(t.slice(0, -1)))))(`${r.cat} ${r.vr} ${r.pos} ${r.notes}`.toLowerCase())).slice(0, 40);
    box.innerHTML = hits.length ? hits.map((r, i) => `<button type="button" class="btn" data-h="${i}">${esc(r.cat)} · ${esc(r.vr)} · ${esc(r.pos)}</button>`).join("") : `<p class="hint">Nichts gefunden.</p>`;
    box.querySelectorAll("[data-h]").forEach(b => b.onclick = () => { st.q = ""; el("ryeQ").value = ""; box.replaceChildren(); select(hits[+b.dataset.h]); });
  }

  function cellParts(r, i, focus) {
    const parts = [];
    r.a.forEach((a, k) => { const f = a.h[HANDS[i]]; if (f > 0 && (focus == null || focus === k)) parts.push({ k, f, col: colorOf(a.c, k) }); });
    const sum = parts.reduce((t, p) => t + p.f, 0); if (sum > 1) parts.forEach(p => p.f /= sum);
    return parts;
  }
  function paint(d, parts) {
    if (!parts.length) return;
    let x = 0; const stops = [];
    for (const p of parts) { stops.push(`${p.col} ${(x * 100).toFixed(1)}% ${((x + p.f) * 100).toFixed(1)}%`); x += p.f; }
    if (x < .999) stops.push(`var(--cell) ${(x * 100).toFixed(1)}% 100%`);
    d.style.background = parts.length === 1 && parts[0].f >= .999 ? parts[0].col : `linear-gradient(to right, ${stops.join(", ")})`;
    const top = parts.reduce((a, b) => b.f > a.f ? b : a);
    if (top.f >= .6) d.style.color = inkOn(top.col);
  }
  function actionCombos(a) { return Object.entries(a.h).reduce((s, [k, f]) => s + CMB[HIDX[k]] * f, 0); }

  function render() {
    const mode = cc.game; if (mode !== "mtt" && mode !== "pko") return;
    const has = DATA && DATA.length, vs = has ? viewersFor(mode) : [];
    el("ryeDrop").hidden = !!vs.length; el("ryeTool").hidden = !vs.length;
    if (!vs.length) {
      checkBundle().then(b => { el("ryeKeyRow").hidden = !b; if (b && !has) { el("ryeDropHead").textContent = "Ranges entsperren"; el("ryeDropSub").textContent = "Füg den Schlüssel ein, den Claude dir im Chat geschickt hat. Die Ranges liegen verschlüsselt in der App und werden nur auf diesem Gerät entschlüsselt. Alternativ eine eigene Range-Datei wählen."; } });
      el("ryeDropHead").textContent = has ? `Keine ${MODES[mode].label}-Ranges in der geladenen Datei` : "Range-Datei laden";
      if (has) el("ryeDropSub").innerHTML = `Geladen sind: ${esc([...BYV.keys()].join(", "))}. Für ${MODES[mode].label} brauchst du ${esc(MODES[mode].viewers.map(x => x[0]).join(" oder "))}; am einfachsten <span class="mono">alle_ranges.json</span>.`;
      return;
    }
    const cur = current(mode), { r, s } = cur;
    el("ryeSrcRow").hidden = vs.length < 2;
    segBtns(el("ryeSrc"), vs, cur.v, v => { st.src[mode] = v; st.focus = null; save(); render(); });
    segBtns(el("ryeCat"), [...cur.cats.keys()].map(k => [k, k]), s.cat, v => { s.cat = v; s.vr = s.pos = null; st.focus = null; save(); render(); });
    const vrs = [...cur.vrs.keys()];
    el("ryeVarRow").hidden = vrs.length < 2;
    if (vrs.length > 1) {
      if (vrs.length <= 8 && vrs.every(v => v.length <= 22)) { el("ryeVar").className = "seg"; segBtns(el("ryeVar"), vrs.map(v => [v, v]), s.vr, v => { s.vr = v; st.focus = null; save(); render(); }); }
      else {
        el("ryeVar").className = "";
        el("ryeVar").innerHTML = `<label class="field rye-wide"><select id="ryeVarSel" aria-label="Variante">${vrs.map((v, i) => `<option value="${i}"${v === s.vr ? " selected" : ""}>${esc(v)}</option>`).join("")}</select></label>`;
        el("ryeVarSel").onchange = e => { s.vr = vrs[+e.target.value]; st.focus = null; save(); render(); };
      }
    }
    el("ryePosRow").hidden = cur.list.length < 2;
    el("ryePosLab").textContent = cur.list.some(x => /bpwr|non ko|stakes|vs /i.test(x.pos)) ? "Filter" : "Position";
    segBtns(el("ryePos"), cur.list.map(x => [x.pos, x.pos]), s.pos, v => { s.pos = v; st.focus = null; save(); render(); });

    el("ryeTitle").textContent = `${r.cat} · ${r.vr}${r.pos && r.pos !== "—" ? " · " + r.pos : ""}`;
    el("ryeBadge").textContent = cur.v === "Bounty Beast Ranges" ? "Bounty Beast" : cur.v === "6Max Hyper SNG" ? "Hyper SNG" : "Masterclass";
    const hi = new Set(parseHand(st.hand));
    const g = el("ryeGrid"); g.replaceChildren();
    for (let i = 0; i < 169; i++) {
      const d = document.createElement("div"); d.className = "mcell"; d.textContent = HANDS[i];
      const parts = cellParts(r, i, st.focus);
      if (st.focus != null && !parts.length) d.classList.add("out");
      paint(d, parts);
      if (hi.has(i)) d.classList.add("hero");
      g.appendChild(d);
    }
    el("ryeLegend").innerHTML = r.a.map((a, k) => {
      const c = actionCombos(a), shown = a.k != null ? a.k : Math.round(c);
      return `<button type="button" data-k="${k}" aria-pressed="${st.focus === k}" title="Nur diese Aktion zeigen"><i style="background:${colorOf(a.c, k)}"></i>${esc(a.n)} <small>${de(shown, 0)} Combos · ${de(shown / 13.26)} %</small></button>`;
    }).join("") + `<span><i style="background:var(--cell)"></i>Fold</span>`;
    el("ryeLegend").querySelectorAll("[data-k]").forEach(b => b.onclick = () => { const k = +b.dataset.k; st.focus = st.focus === k ? null : k; render(); });

    const played = Math.min(100, r.pct);
    el("ryeStats").innerHTML = [[de(played) + " %", `gespielt (${de(r.tot, 0)} Combos)`], [de(100 - played) + " %", "Fold"]]
      .map(([v, l]) => `<div class="stat"><span class="num">${v}</span><span class="lab">${esc(l)}</span></div>`).join("");
    let note = r.notes ? esc(r.notes) : "";
    if (hi.size) {
      const lines = [...hi].map(i => {
        const parts = cellParts(r, i, null), rest = 1 - parts.reduce((t, p) => t + p.f, 0);
        const txt = parts.map(p => `${esc(r.a[p.k].n)} ${de(p.f * 100, 0)} %`).concat(rest > .001 ? [`Fold ${de(rest * 100, 0)} %`] : []).join(", ");
        return `<b>${HANDS[i]}:</b> ${txt}.`;
      });
      note = lines.join(" ") + (note ? " " + note : "");
    }
    el("ryeNote").innerHTML = note || `<span class="muted">Tipp: Auf eine Aktion in der Legende tippen zeigt nur diese.</span>`;
    const nt = r.a.map(a => {
      const f = HANDS.map(h => a.h[h] || 0);
      const main = typeof notation === "function" ? notation(f) : HANDS.filter((h, i) => f[i] >= .5).join(", ");
      const mixed = HANDS.map((h, i) => [h, f[i]]).filter(([, v]) => v > 0 && v < 1);
      return `<div><b>${esc(a.n)}</b><span class="mono">${esc(main)}</span>${mixed.length ? `<span class="rye-mixed">gemischt: ${esc(mixed.slice(0, 30).map(([h, v]) => `${h} ${de(v * 100, 0)} %`).join(", "))}${mixed.length > 30 ? " …" : ""}</span>` : ""}</div>`;
    }).join("");
    el("ryeNots").innerHTML = `<div class="rye-nots">${nt}</div>`;

    el("ryeBp").hidden = mode !== "pko";
    if (mode === "pko") { if (!lsGet("rye-bp-seen", false)) { el("ryeBp").open = true; lsSet("rye-bp-seen", true); } renderBp(); }
    const counts = [...BYV.entries()].map(([v, cats]) => `${v}: ${[...cats.values()].reduce((t, m) => t + [...m.values()].reduce((u, l) => u + l.length, 0), 0)}`);
    el("ryeDataInfo").textContent = `Auf diesem Gerät: ${DATA.length} Ranges (${counts.join(", ")}).`;
    renderHits();
  }

  // ---------- Bounty Power ----------
  function renderBp() {
    const n = id => { const v = parseFloat(String(el(id).value).replace(",", ".")); return Number.isFinite(v) ? v : NaN; };
    const B = n("bpB"), B0 = n("bpB0"), S = n("bpS"), S0 = n("bpS0"), pot = n("bpPot"), call = n("bpCall"), F = n("bpF"), cover = el("bpCover").checked;
    lsSet("rye-bp", { bpB: el("bpB").value, bpB0: el("bpB0").value, bpS0: el("bpS0").value, bpF: el("bpF").value, bpCover: cover });
    const out = [];
    let bp = NaN;
    if (B >= 0 && B0 > 0 && S > 0 && S0 > 0) {
      bp = (B / B0) / (S / S0);
      const band = bp <= .5 ? ["r", "rot", "bis ca. 3 Punkte weniger Equity nötig"] : bp < 1.7 ? ["y", "gelb", "ca. 3–8 Punkte weniger Equity nötig"] : ["g", "grün", "ca. 8–50 Punkte weniger Equity nötig"];
      out.push(`<div><span class="rye-bpv">BP ${de(bp, 2)}</span> <span class="rye-band ${band[0]}">${band[1]}</span> <span class="hint">${band[2]}</span></div>`);
    } else out.push(`<p class="hint">Für die Bounty Power: Bounty, Start-Bounty, Stack at Risk und Start-Stack eintragen.</p>`);
    if (pot > 0 && call > 0) {
      const need0 = call / (pot + call);
      const chips = cover && B >= 0 && B0 > 0 && S0 > 0 && F > 0 ? (B / B0) * F * S0 : 0;
      const need1 = call / (pot + call + chips);
      out.push(`<div class="stats"><div class="stat"><span class="num">${de(need0 * 100)} %</span><span class="lab">nötige Equity ohne Bounty</span></div><div class="stat"><span class="num">${de(need1 * 100)} %</span><span class="lab">mit Bounty${chips ? ` (+${de(chips, 0)} Chips)` : cover ? "" : " (du deckst ihn nicht)"}</span></div></div>`);
    }
    // passender Bounty-Beast-Chart (Filter „vs BPWR n“) zur gerechneten BP
    const cur = DATA && cc.game === "pko" ? current("pko") : null;
    if (cur && Number.isFinite(bp)) {
      const opts = cur.list.map(x => { const m = x.pos.match(/BPWR\s*([\d.,]+)/i); return m ? [x, parseFloat(m[1].replace(",", "."))] : null; }).filter(Boolean);
      if (opts.length) {
        const best = opts.reduce((a, b) => Math.abs(b[1] - bp) < Math.abs(a[1] - bp) ? b : a)[0];
        out.push(best.pos === cur.r.pos ? `<p class="hint">Der Chart oben (${esc(best.pos)}) passt am besten zu dieser Bounty Power.</p>` : `<p class="hint">Am nächsten an BP ${de(bp, 2)}: <button type="button" class="linkbtn" id="bpJump">${esc(best.pos)}</button></p>`);
        setTimeout(() => { const j = el("bpJump"); if (j) j.onclick = () => select(best); });
      }
    }
    el("bpOut").innerHTML = out.join("");
  }

  // ---------- Einhängen in die Charts-Ansicht ----------
  const orig = window.renderCashCharts;
  window.renderCashCharts = function () {
    orig.apply(this, arguments);
    const g = el("chartGame");
    if (!g.querySelector('[data-cg="mtt"]')) for (const [v, m] of Object.entries(MODES)) {
      const b = document.createElement("button"); b.type = "button"; b.className = "btn"; b.dataset.cg = v; b.textContent = m.label;
      b.onclick = () => { cc.game = v; window.renderCashCharts(); };
      g.appendChild(b);
    }
    g.querySelectorAll("[data-cg]").forEach(b => b.setAttribute("aria-pressed", String(cc.game === b.dataset.cg)));
    const on = cc.game === "mtt" || cc.game === "pko";
    root.hidden = !on; document.body.classList.toggle("rye-on", on);
    if (on) render();
  };

  // ---------- Schnittstelle für die spätere Tisch-Erkennung ----------
  window.RYE = {
    ready: null,
    all: () => DATA || [],
    viewers: () => [...BYV.keys()],
    find: (f = {}) => (DATA || []).filter(r => (!f.viewer || r.v === f.viewer) && (!f.category || r.cat === f.category) && (!f.variant || r.vr === f.variant) && (!f.position || r.pos === f.position)),
    actionsFor: (r, hand) => { const i = parseHand(hand)[0]; return i == null ? [] : cellParts(r, i, null).map(p => ({ name: r.a[p.k].n, f: p.f })); },
    show: r => { cc.game = r.v === "Bounty Beast Ranges" ? "pko" : "mtt"; select(r); window.renderCashCharts(); },
  };
  window.RYE.ready = dbGet().then(async d => {
    DATA = Array.isArray(d) ? d : []; index();
    const m = location.hash.match(/[#&]rye=([A-Za-z0-9_-]{40,})/);
    if (m) { try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {} await unlock(m[1], true); }
    else { const k = lsGet("rye-key", null); if (k && lsGet("rye-bundle-v", null) !== (BUNDLE_V || "1")) await unlock(k, true); }
    if (cc.game === "mtt" || cc.game === "pko") render();
    return DATA;
  });
  window.renderCashCharts();
})();
