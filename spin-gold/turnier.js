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
  const BUNDLE = "rye.bin", BUNDLE_V = "88821104d9";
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
      try { Object.defineProperty(r, "_sp", { value: parseSpot(r), enumerable: false, writable: true, configurable: true }); } catch (e) {}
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
  function select(r) { st.src[cc.game] = r.v; st.sel[r.v] = { cat: r.cat, vr: r.vr, pos: r.pos }; st.focus = null; st.layer = null; save(); render(); }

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

  // ==SPOTS-BEGIN== Vorlinie → Chart: jeder Range bekommt einen strukturierten Spot, die Suche wählt den passenden Chart.
  // Positionen als Abstand zum Button: BU 0, CO 1, HJ 2, LJ/MP 3, UTG+2/MP1 4, UTG+1 5, UTG 6, SB -1, BB -2.
  const SPOT_LINES = {
    rfi: "Alle folden zu mir (Open/Push)",
    vs_open: "Einer öffnet vor mir (Flat/3-Bet)",
    rejam: "Einer öffnet vor mir (Rejam/Shove)",
    vs_jam: "Einer jammt vor mir (Open-Shove)",
    open_call: "Open + Call(s) vor mir (Squeeze/Overcall)",
    cold_3bet: "Open + 3-Bet vor mir (4-Bet/Cold Call)",
    vs_3bet: "Ich öffne, einer 3-bettet",
    vs_squeeze: "Ich öffne, Call + Squeeze",
    call_rejam: "Ich öffne, einer jammt (Rejam callen)",
    open_call_jam: "Ich öffne, Overcall + Jam",
    two_allin: "Zwei All-ins vor mir",
    bb_vs_limp: "SB limpt, ich bin im BB",
    hu: "Heads-up",
  };
  const DIST9 = { BU: 0, BTN: 0, BUTTON: 0, CO: 1, HJ: 2, LJ: 3, MP: 3, MP2: 3, "UTG+2": 4, UTG2: 4, MP1: 4, "EP+2": 4, "UTG+1": 5, UTG1: 5, "EP+1": 5, UTG: 6, SB: -1, BB: -2 };
  const GROUPS = { EP: [6, 5, 4], LP: [2, 1, 0], BLINDS: [-1, -2] };
  const POSNAME = { 0: "BU", 1: "CO", 2: "HJ", 3: "LJ/MP", 4: "UTG+2", 5: "UTG+1", 6: "UTG", "-1": "SB", "-2": "BB" };
  function posSet(tok, six, src) {
    let t = String(tok || "").toUpperCase().replace(/\s+/g, "").replace(/[()]/g, "");
    if (!t) return null;
    const one = x => {
      if (six && x === "UTG") return [3];
      if (src === "pko" && x === "MP") return [4, 3];
      if (GROUPS[x]) return GROUPS[x];
      if (DIST9[x] != null) return [DIST9[x]];
      const m = x.match(/^(UTG|EP)\+?(\d)$/); if (m) return [6 - +m[2]];
      return null;
    };
    const rng = t.match(/^([A-Z0-9+]+)-([A-Z0-9+]+)$/);
    if (rng) { const a = one(rng[1]), b = one(rng[2]); if (a && b) { const hi = Math.max(...a, ...b), lo = Math.min(...a, ...b); const out = []; for (let i = hi; i >= lo; i--) out.push(i); return new Set(out); } }
    // "UTG+1/2" = UTG+1 oder UTG+2
    t = t.replace(/^(UTG|EP)\+(\d)\/(\d)$/, "$1+$2/$1+$3");
    const parts = t.split("/").map(one);
    if (parts.some(p => !p)) return null;
    return new Set(parts.flat());
  }
  function stackOf(s) {
    s = String(s || "").toLowerCase().replace(/,/g, ".");
    let m = s.match(/(\d+(?:\.\d+)?)\s*(?:bb)?\s*-\s*(\d+(?:\.\d+)?)\s*bbs?\b/); if (m) return [+m[1], +m[2]];
    m = s.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*bb/); if (m) return [+m[1], +m[2]];
    m = s.match(/(\d+(?:\.\d+)?)\s*bbs?\s*\+|(\d+(?:\.\d+)?)\s*bb\+/); if (m) return [+(m[1] || m[2]), 250];
    m = s.match(/<\s*(\d+(?:\.\d+)?)\s*bb/); if (m) return [0, +m[1]];
    m = s.match(/(\d+(?:\.\d+)?)\s*bbs?\b/); if (m) return [+m[1], +m[1]];
    return null;
  }
  const bpOf = s => { const m = String(s || "").match(/BPWR\s*=?\s*(\d+(?:[.,]\d+)?)/i); return m ? +m[1].replace(",", ".") : null; };
  function vsSplit(s) { const m = String(s).match(/^\s*(.*?)\s+vs\.?\s+(.*)$/i); return m ? [m[1].trim(), m[2].trim()] : [String(s).trim(), ""]; }

  function parseSpot(r) {
    const src = r.v === "Bounty Beast Ranges" ? "pko" : r.v === "6Max Hyper SNG" ? "hyper" : r.v === "Tournament Masterclass Expert" ? "mtt" : "cash";
    const six = src === "hyper";
    const P = (t) => posSet(t, six, src);
    const sp = { src, line: null, hero: null, v1: null, v2: null, st: null, vst: null, bp: null, cov: null, flags: [] };
    const cat = r.cat, vr = r.vr, pos = r.pos, C = cat.toLowerCase(), V = vr.toLowerCase(), Q = pos.toLowerCase();
    const flag = f => sp.flags.push(f);
    if (/beginner/i.test(pos)) flag("Einsteiger");
    if (/fish|exploit/i.test(pos + vr)) flag("gegen Fisch");
    if (/icmizer/i.test(vr)) flag("ICMIZER");
    if (/\bhrc\b/i.test(vr)) flag("HRC");
    if (/3b only/i.test(pos)) flag("nur 3-Bet");
    if (/non ko/i.test(pos)) flag("ohne Bounty");
    if (src === "cash") return null;

    // ---- Heads-up (TMX und Hyper gleich aufgebaut)
    if (/^hu\b|hu ranges/i.test(cat)) {
      sp.line = "hu"; sp.st = stackOf(pos) || stackOf(vr);
      const oop = /oop/i.test(vr);
      sp.hero = new Set([oop ? -2 : -1]);
      sp.facing = oop ? (/limp/i.test(pos) ? "limp" : "raise") : "first";
      return sp;
    }
    // ---- ICM-Tabellen (feste Stack-Verteilungen): nur bei ICM-Spots vorschlagen
    if (/icm ranges/i.test(cat)) {
      flag("ICM"); sp.icm = true;
      const p = pos.replace(/\s*-\s*/g, " ").replace(/(\d+)\s*BB/gi, "$1BB");
      const [h, v] = vsSplit(p);
      const hp = h.match(/^(UTG|UT|HJ|MP|CO|BTN|BU|SB|BB)(?=\d|\s|$)/i);
      const hst = h.match(/(\d+)BB/i);
      sp.hero = hp ? P(hp[1].replace(/^UT$/i, "UTG")) : null; sp.st = hst ? [+hst[1], +hst[1]] : null;
      if (/limp|complete/i.test(pos) && /^BB/i.test(pos)) { sp.line = "bb_vs_limp"; sp.hero = new Set([-2]); return sp; }
      if (/3 handed bubble/i.test(vr)) {
        sp.hero = P((pos.match(/^(BU|SB|BB)/i) || [])[1]);
        sp.line = /all in|minraise|minopen/i.test(pos) && /vs/i.test(pos) ? (/all in/i.test(pos) ? "vs_jam" : "vs_open") : "rfi";
        const vp = pos.match(/vs\s+(BU|SB|BB)/i); sp.v1 = vp ? P(vp[1]) : null;
        return sp;
      }
      if (/^openraising/i.test(vr)) {
        if (/2\.5x raise|sb raise|sb open|openraise/i.test(pos) && /^BB/i.test(pos)) { sp.line = "vs_open"; sp.hero = new Set([-2]); sp.v1 = new Set([-1]); return sp; }
        sp.line = "rfi"; const vp = v.match(/^(UTG|HJ|MP|CO|BTN|BU|SB|BB)/i); sp.behind = vp ? P(vp[1]) : null; return sp;
      }
      sp.line = /squeeze/i.test(pos) ? "open_call" : "vs_open";
      const vp = v.match(/^(EP|UTG|UT75BB|HJ|MP|CO|BTN|BU|SB|BB)/i); sp.v1 = vp ? P(vp[1].replace(/^UT75BB$/i, "UTG")) : null;
      if (/limp/i.test(pos)) { sp.line = "bb_vs_limp"; }
      return sp;
    }

    if (src === "mtt") {
      if (C === "openraising") { sp.line = "rfi"; sp.st = stackOf(vr); sp.hero = P(pos.replace(/\*.*$/, "")); return sp; }
      if (C.startsWith("flatting")) { const [h, v] = vsSplit(pos.replace(/\s*3B ONLY/i, "")); sp.line = "vs_open"; sp.st = stackOf(vr); sp.hero = P(h); sp.v1 = P(v); return sp; }
      if (C === "rejamming") { const [h, v] = vsSplit(pos); sp.line = "rejam"; sp.st = [12, 30]; sp.hero = P(h); sp.v1 = P(v); return sp; }
      if (C === "calling rejams") { const [h, v] = vsSplit(pos); sp.line = "call_rejam"; sp.st = [12, 30]; sp.hero = P(h); sp.v1 = P(v); return sp; }
      if (C === "squeezing") {
        if (/defending vs squeeze/i.test(vr)) { sp.line = "vs_squeeze"; sp.st = stackOf(vr); sp.hero = P(pos); return sp; }
        sp.line = "open_call"; sp.st = stackOf(vr);
        const m = pos.match(/^(\w+)\s+vs\s+(\d+)bb\s+(\w+)\s+open\s*\+\s*(\w+)\s+flat/i);
        if (m) { sp.hero = P(m[1]); sp.vst = [+m[2], +m[2]]; sp.v1 = P(m[3]); sp.v2 = P(m[4]); return sp; }
        const [h, v] = vsSplit(pos); sp.hero = P(h);
        const vv = v.replace(/\s+OR\s+.*$/i, "").split("/"); sp.v1 = P(vv[0]); sp.v2 = vv[1] ? P(vv[1]) : null; return sp;
      }
      if (C === "multi-way") {
        sp.line = "open_call"; sp.st = stackOf(vr);
        const m = pos.match(/^(\w+(?:\+\d)?)\s+vs\s+([\w+]+)\s+open\s*(?:and|\+|&)\s*([\w+/]+)\s+(?:flat|flatcall|overcall)/i);
        if (m) { sp.hero = P(m[1]); sp.v1 = P(m[2]); sp.v2 = P(m[3]); }
        return sp;
      }
      if (C.startsWith("4b")) {
        sp.line = "cold_3bet"; sp.st = stackOf(vr);
        if (/5bet/i.test(pos)) { sp.hero = new Set([-2]); sp.v1 = new Set([1]); sp.v2 = new Set([0]); flag("5-Bet nach SB-4-Bet"); return sp; }
        const [h, v] = vsSplit(pos.replace(/\s*&.*$/, ""));
        sp.hero = P(h.replace(/\s+/g, ""));
        const vv = v.replace(/\s+/g, "").split("/");
        if (vv.length === 2) { sp.v1 = P(vv[0]); sp.v2 = P(vv[1]); }
        else if (vv.length === 3) { sp.v1 = P(vv[0] + "/" + vv[1].split("-")[0]); sp.v2 = P(vv[1].split("-")[1] || vv[2]); }
        else sp.v1 = P(vv[0]);
        // Schreibweise „UTG+1/2-MP“: Opener UTG+1/2, 3-Bettor MP
        const m = v.replace(/\s+/g, "").match(/^(.*)-(\w+)$/); if (m && !sp.v2) { sp.v1 = P(m[1]); sp.v2 = P(m[2]); }
        return sp;
      }
      if (C === "defending") {
        if (/limp/i.test(vr)) { sp.line = "bb_vs_limp"; sp.hero = new Set([-2]); sp.st = stackOf(pos); return sp; }
        sp.line = "open_call"; sp.hero = new Set([-2]); sp.size = pos.replace(/^vs\s*/i, "");
        const m = vr.match(/vs\s+(\w+)\s*(?:\+\s*([\w/]+))?/i);
        if (m) { sp.v1 = P(m[1]); sp.v2 = m[2] ? P(m[2]) : GROUPS.EP && new Set([6, 5, 4, 3, 2, 1, 0]); }
        flag("Open-Größe " + sp.size);
        return sp;
      }
    }

    if (src === "hyper") {
      if (/openraise/i.test(vr)) { sp.line = "rfi"; sp.st = stackOf(vr); sp.hero = P(pos); return sp; }
      if (/pushing/i.test(vr)) { sp.line = "rfi"; sp.st = stackOf(vr); sp.hero = P(pos); flag("Push"); return sp; }
      if (/flatting/i.test(C)) { const m = vr.match(/(\d+-\d+)b?b?\s+(\w+)\s+vs/i); sp.line = "vs_open"; sp.st = stackOf(m ? m[1] + "bb" : vr); sp.hero = P(m ? m[2] : ""); sp.v1 = P(pos); return sp; }
      if (/vs 3bets/i.test(C)) { const m = vr.match(/(\d+-\d+)bb\s+(\w+)\s+vs/i); sp.line = "vs_3bet"; sp.st = stackOf(vr); sp.hero = P(m ? m[2] : ""); sp.v1 = P(pos); return sp; }
      if (/^rejamming/i.test(C)) { const m = vr.match(/(SB|BB|BTN|CO|HJ)\s+vs/i); sp.line = "rejam"; sp.st = [10, 25]; sp.hero = P(m ? m[1] : ""); sp.v1 = P(pos); return sp; }
      if (/call vs rejams/i.test(C)) { const m = vr.match(/^(\w+)\s+vs/i); sp.line = "call_rejam"; sp.st = [10, 25]; sp.hero = P(m ? m[1] : ""); sp.v1 = P(pos); return sp; }
      if (/sb strategy/i.test(C)) { sp.line = "vs_open"; sp.hero = new Set([-1]); sp.v1 = P(pos.replace(/^vs\s*/i, "")); sp.st = [10, 25]; return sp; }
      if (/bb strategy/i.test(C)) {
        if (/limp/i.test(vr)) { sp.line = "bb_vs_limp"; sp.hero = new Set([-2]); sp.st = stackOf(pos); return sp; }
        sp.line = "vs_open"; sp.hero = new Set([-2]); sp.v1 = null; sp.openPct = parseFloat(pos.replace(/[^\d.]/g, "")); sp.st = [10, 25]; flag("Opener öffnet " + pos.replace(/^vs\s*/i, "")); return sp;
      }
      if (/multi-way/i.test(C)) { const [h, v] = vsSplit(pos); const vv = v.split("/"); sp.line = "open_call"; sp.st = stackOf(vr); sp.hero = P(h); sp.v1 = P(vv[0]); sp.v2 = vv[1] ? P(vv[1]) : null; return sp; }
    }

    if (src === "pko") {
      sp.bp = bpOf(pos) ?? bpOf(vr);
      if (/covered/i.test(vr) && !/covering/i.test(vr)) sp.cov = "covered";
      if (/covering/i.test(vr)) sp.cov = "covering";
      if (C === "openraising") {
        const m = pos.match(/^(\w+)\s+BPWR/i);
        sp.line = "rfi"; sp.st = stackOf(vr); sp.hero = P(m ? m[1] : (/^SB/i.test(vr) ? "SB" : "")); return sp;
      }
      if (C === "pushing") { sp.line = "rfi"; sp.st = stackOf(vr); sp.hero = P(pos); sp.bp = null; flag("Push, BPWR in der Legende"); return sp; }
      if (C.startsWith("rfi vs overcall")) {
        sp.line = "open_call_jam"; sp.st = stackOf(vr) || [20, 20];
        const hm = vr.match(/Multiway\s+(\w+)/i); sp.hero = P(hm ? hm[1] : "");
        const m = pos.match(/vs\s+(\w+)\s+(?:overcall|flat)\s+and\s+(\w+)\s+jam/i);
        if (m) { sp.v1 = P(m[1]); sp.v2 = P(m[2]); }
        return sp;
      }
      if (/^3b vs/i.test(C)) {
        sp.line = "vs_open"; sp.hero = P(pos); sp.vst = [20, 20];
        const m = vr.match(/vs\s+([\w-]+)\s*\(/i); sp.v1 = P(m ? m[1] : (C.match(/vs\s+(\w+)/i) || [])[1]);
        if (!sp.v1) sp.v1 = P((C.match(/vs\s+(\w+)/i) || [])[1]);
        const b = vr.match(/\((\d+(?:\.\d+)?)\s*startbount/i); sp.vbounty = b ? +b[1] : null; flag(`Opener ${b ? b[1] : "?"} Start-Bounty`);
        return sp;
      }
      if (C.startsWith("rejamming when covered")) {
        sp.line = "rejam"; sp.cov = "covered";
        const m = vr.match(/in\s+(BB|SB|BU)\b/i) || vr.match(/^(BB|SB|BU)\s+Rejam/i);
        sp.hero = P(m ? m[1] : ""); sp.st = stackOf(vr); sp.v1 = P(pos.replace(/^vs\s*/i, ""));
        return sp;
      }
      if (C.startsWith("rejamming when covering")) {
        sp.line = "rejam"; sp.cov = "covering";
        const m = vr.match(/,\s*(BB|SB|BU)\s+vs/i); sp.hero = P(m ? m[1] : ""); sp.vst = stackOf(vr); sp.v1 = P(pos.replace(/^vs\s*/i, ""));
        return sp;
      }
      if (C.startsWith("3b lp vs")) {
        const m = vr.match(/^(\w+)\s+3bet\s+vs\s+(\d+)bb/i);
        sp.line = "vs_open"; sp.hero = P(m ? m[1] : ""); sp.vst = m ? [+m[2], +m[2] + 10] : [30, 40]; sp.v1 = P(pos.replace(/^vs\s*/i, "")); sp.bp = bpOf(vr);
        return sp;
      }
      if (C.startsWith("multiway ai")) {
        sp.line = "two_allin";
        const m = pos.match(/BPWR\s*([\d.]+)\s*and\s*([\d.]+)/i); if (m) { sp.bp = +m[1]; sp.bp2 = +m[2]; }
        sp.vst = [15, 15]; sp.v2st = /deeper/i.test(vr) ? [30, 30] : [15, 15];
        return sp;
      }
      if (/^vs (\w+) (\d+)bb$/i.test(cat)) {
        const m = vr.match(/^([\w/]+)\s+vs\s+(\d+)bb\s+(\w+)\s+shortstack/i);
        sp.line = "vs_jam"; sp.hero = P(m ? m[1] : ""); sp.vst = m ? [+m[2], +m[2]] : null; sp.v1 = P(m ? m[3] : ""); sp.st = stackOf((vr.match(/we have\s+(\d+bb)/i) || [])[1]);
        sp.cov = "bb_covers"; if (/non ko/i.test(pos)) sp.bp = 0;
        return sp;
      }
      if (/^sb fi/i.test(C)) { sp.line = "rfi"; sp.hero = new Set([-1]); sp.st = stackOf(cat); sp.cov = "covering"; flag(pos.replace(/^vs\s*/i, "gegen ")); return sp; }
    }
    return sp.line ? sp : null;
  }

  // Suche: q = {fmt: "mtt"|"pko", six, line, hero, v1, v2, st, vst, bp, bp2, v2st, vb, cov, facing}
  // Jede Vorlinie bekommt einen Chart: genau passende zuerst, sonst der nächstliegende (andere Position, andere
  // Stacktiefe, verwandte Vorlinie) – mit Strafpunkten und einer Notiz, worin er abweicht.
  const RELATED = { vs_open: ["vs_open", "rejam"], rejam: ["rejam", "vs_open"] };
  const FALLBACK = {
    vs_3bet: [{ line: "rfi", pen: 3, drop: ["v1", "v2"], note: "Kein eigener 3-Bet-Chart: Dein Open-Chart (gleiche Position und Stacktiefe) enthält die Antwort auf eine 3-Bet – die Aktionen mit „3bet“, „3B“ oder „4bet“." }],
    vs_squeeze: [{ line: "rfi", pen: 6, drop: ["v1", "v2"], note: "Kein Squeeze-Chart für diese Stacktiefe: Dein Open-Chart zeigt, welche Hände gegen Druck weitergehen." }],
    call_rejam: [{ line: "rfi", pen: 4, drop: ["v1", "v2"], note: "Kein Calling-Rejams-Chart für diese Positionen: Dein Open-Chart enthält „call vs all in“." }],
    vs_jam: [{ line: "vs_jam", pen: 2, src: "pko", nonko: true, note: "Vergleichs-Chart ohne Bounty („compare non KO“) aus Bounty Beast: Calls gegen einen Shortstack-Jam, 40-BB-Stack, BB deckt." },
             { line: "call_rejam", pen: 10, drop: ["v2"], note: "Nächstliegend: Calling-Rejams-Chart (Call gegen einen All-in nach eigenem Open)." }],
    open_call_jam: [{ line: "call_rejam", pen: 8, map: q => ({ v1: q.v2 }), note: "Kein Chart mit Overcall: Calling-Rejams-Chart gegen den Jammer; mit Overcaller dazwischen enger callen." }],
    bb_vs_limp: [{ line: "hu", pen: 10, map: q => ({ facing: "limp" }), note: "Heads-up-Chart BB gegen Limp als Annäherung." }],
  };
  const posGap = (set, x) => { if (!set || x == null) return 0; let b = 99; for (const y of set) { let d = Math.abs(y - x); if ((y < 0) !== (x < 0)) d += 2; if (d < b) b = d; } return b; };
  const gap = (iv, x) => !iv || x == null ? 0 : x < iv[0] ? iv[0] - x : x > iv[1] ? x - iv[1] : 0;
  function scoreSpot(sp, q, pen, opt) {
    const want = q.fmt === "pko" ? "pko" : q.six ? "hyper" : "mtt";
    let s = pen || 0;
    if (sp.src !== want) {
      if (want === "pko" && sp.src === "mtt") s += 12;
      else if (want === "hyper" && sp.src === "mtt") s += 25;
      else if (want === "mtt" && sp.src === "hyper") s += 30;
      else if (opt && opt.nonko && sp.src === "pko" && sp.bp === 0) s += 0;
      else return null;
    } else if (opt && opt.nonko) return null;
    if (sp.icm && !q.icm) return null;
    if (sp.line === "hu" && q.facing && sp.facing !== q.facing) s += 30;
    // Positionen: genaue Treffer 0, sonst Abstand in Sitzen (Blinds gegen Nicht-Blinds zählen extra)
    s += posGap(sp.hero, q.hero) * 6;
    if (sp.line === "cold_3bet") { const u = new Set([...(sp.v1 || []), ...(sp.v2 || [])]); s += (posGap(u.size ? u : null, q.v1) + posGap(u.size ? u : null, q.v2)) * 2.5; }
    else s += posGap(sp.v1, q.v1) * 2.5 + posGap(sp.v2, q.v2) * 2.5;
    if (!sp.hero && q.hero != null) s += 3; if (q.v1 != null && !sp.v1) s += 3;
    if (q.st != null) s += sp.st ? gap(sp.st, q.st) * 1.2 + Math.min(2, (sp.st[1] - sp.st[0]) / 40) : 2;
    if (q.vst != null) s += sp.vst ? gap(sp.vst, q.vst) * 1.2 : 1;
    if (sp.behind && q.behind != null && !sp.behind.has(q.behind)) s += 3;
    if (q.fmt === "pko") {
      if (sp.bp != null && q.bp != null) s += Math.abs(sp.bp - q.bp) * 4; else if (sp.bp != null && sp.bp > 0 && q.bp == null) s += 2;
      if (sp.bp === 0) s += 6; // „compare non KO“ nur als Vergleich
      if (sp.bp2 != null && q.bp2 != null) s += Math.abs(sp.bp2 - q.bp2) * 4;
      if (sp.cov && q.cov && sp.cov !== q.cov && sp.cov !== "bb_covers") s += 8;
      if (sp.v2st && q.v2st != null) s += gap(sp.v2st, q.v2st) * 1.2;
      if (sp.vbounty != null && q.vb != null) s += Math.abs(sp.vbounty - q.vb) * 4;
    }
    for (const f of sp.flags) if (/Einsteiger|Fisch|ICMIZER|nur 3-Bet|ohne Bounty|5-Bet/.test(f)) s += f === "ICMIZER" ? 1 : 5;
    if (q.size && sp.size) s += sp.size.replace(/\s/g, "") === q.size.replace(/\s/g, "") ? 0 : 3;
    return s;
  }
  // Bounty: Passt kein Bounty-Beast-Chart wirklich (ab 6 Strafpunkten = „ähnlich“ oder „grob“), wird derselbe Spot als
  // normales Turnier gesucht – die Logik ist gleich, Bounty-Ranges sind nur etwas weiter oder enger. Turnier-Treffer kosten
  // dann nur 3 Punkte und gewinnen, wenn sie genauer passen als der beste Bounty-Chart.
  const MTT_FOR_PKO = 3, PKO_OK = 6;
  function findSpots(all, q) {
    const res = findSpotsRaw(all, q);
    if (q.fmt !== "pko") return res;
    const bestPko = res.find(x => x.r._sp && x.r._sp.src === "pko");
    if (bestPko && bestPko.s < PKO_OK) return res;
    const mq = Object.assign({}, q, { fmt: "mtt", bp: null, bp2: null, cov: null, vb: null, v2st: null });
    const best = new Map(res.map(x => [x.r, x]));
    for (const x of findSpotsRaw(all, mq)) {
      const y = Object.assign({}, x, { s: Math.round((x.s + MTT_FOR_PKO) * 10) / 10, viaMtt: true,
        note: [x.note, "Bounty Beast hat für diesen Spot keinen genau passenden Chart, deshalb die Turnier-Lösung (gleiche Logik; mit Bounty etwas weiter callen und jammen, siehe Bounty Power)."].filter(Boolean).join(" ") });
      const prev = best.get(x.r); if (!prev || y.s < prev.s) best.set(x.r, y);
    }
    return [...best.values()].sort((a, b) => a.s - b.s);
  }
  function findSpotsRaw(all, q) {
    const plans = [{ lines: RELATED[q.line] || [q.line], pen: 0, q, note: null }];
    for (const f of FALLBACK[q.line] || []) {
      const fq = Object.assign({}, q, { line: f.line }, f.map ? f.map(q) : {});
      for (const k of f.drop || []) fq[k] = null;
      plans.push({ lines: [f.line], pen: f.pen, q: fq, note: f.note, opt: f });
    }
    const best = new Map();
    for (const pl of plans) for (const r of all) {
      const sp = r._sp; if (!sp || !pl.lines.includes(sp.line)) continue;
      let s = scoreSpot(sp, pl.q, pl.pen + (sp.line !== pl.q.line && pl.pen === 0 ? 4 : 0), pl.opt);
      if (s == null) continue;
      s = Math.round(s * 10) / 10;
      const prev = best.get(r);
      if (!prev || s < prev.s) best.set(r, { r, s, note: pl.note, layerSt: layerStack(sp, pl.q) });
    }
    return [...best.values()].sort((a, b) => a.s - b.s);
  }
  // Welche Stacktiefe für Stufen-Aktionen („30bb“, „Rejam 15-20bb“, „Jam < 25bb“) gilt
  function layerStack(sp, q) {
    const vals = [q.st, q.vst].filter(x => x != null);
    if (!vals.length) return null;
    return sp && (sp.line === "call_rejam" || sp.line === "vs_jam") && q.vst != null ? Math.min(q.vst, q.st ?? 999) : Math.min(...vals);
  }
  // Gilt eine Aktion bei Stack S? true/false, null = keine Stack-Stufe
  function layerApplies(name, S) {
    if (S == null) return null;
    const n = String(name).trim();
    if (/\bto\s*\d+(\.\d+)?\s*bb/i.test(n)) return null;                 // Größenangabe („4bet to 13bb“)
    if (/\/\s*jam\s*<\s*\d+/i.test(n) || /<\s*\d+\s*bb\b.*\+|\+.*<\s*\d+/i.test(n)) return null; // zusammengesetzt („3B Call / Jam < 30bb“)
    let m = n.match(/^(?:rejam|push|jam|call|defend)?\s*<\s*(\d+)\s*bbs?$/i); if (m) return S < +m[1];
    m = n.match(/^(?:rejam|push|jam|call)?\s*(\d+)\s*[-=]\s*(\d+)\s*bbs?$/i); if (m) return S <= +m[2];
    m = n.match(/^(\d+)\s*bbs?$/i); if (m) return S <= +m[1];
    m = n.match(/\s(\d+)\s*-\s*(\d+)\s*bbs?$/i); if (m) return S >= +m[1] && S <= +m[2];
    m = n.match(/^jam\s*<\s*(\d+)\s*bb/i); if (m) return S < +m[1];
    return null;
  }
  // ==SPOTS-END==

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
    #ryeCharts .rye-find { display: grid; gap: 8px; margin-bottom: 4px; }
    #ryeCharts .rye-find .chiprow .field { max-width: 150px; }
    #ryeCharts .rye-find .chiprow .field.rye-wide { max-width: none; }
    #ryeCharts .rye-res { display: grid; gap: 6px; }
    #ryeCharts .rye-res button { text-align: left; display: flex; gap: 4px 8px; align-items: baseline; flex-wrap: wrap; border-radius: 10px; padding: 6px 10px; font-size: 13px; line-height: 1.3; font-weight: 500; }
    #ryeCharts .rye-res small { color: var(--muted); }
    #ryeCharts .rye-q { font-size: 11px; font-weight: 700; padding: 1px 6px; border-radius: 5px; }
    #ryeCharts .rye-q.g { background: var(--ok-soft, #d8efe1); color: var(--ok, #1d7a47); }
    #ryeCharts .rye-q.y { background: var(--warn-soft, #f7e3cf); color: var(--warn, #a0520f); }
    #ryeCharts .rye-q.r { background: var(--bad-soft, #f6dad7); color: var(--bad, #b3261e); }
    #ryeCharts .rye-leg button.rye-off { opacity: .4; text-decoration: line-through; }
    #ryeCharts .rye-tab { border-collapse: collapse; font-size: 12px; width: 100%; }
    #ryeCharts .rye-tab th { font-weight: 600; color: var(--muted); padding: 3px 4px; text-align: left; white-space: nowrap; }
    #ryeCharts .rye-tab td { padding: 2px; }
    #ryeCharts .rye-tab td button { all: unset; cursor: pointer; display: block; padding: 3px 5px; border-radius: 6px; font-size: 11.5px; line-height: 1.25; max-width: 130px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    #ryeCharts .rye-tab td button.g { background: var(--ok-soft, #d8efe1); color: var(--ok, #1d7a47); }
    #ryeCharts .rye-tab td button.y { background: var(--warn-soft, #f7e3cf); color: var(--warn, #a0520f); }
    #ryeCharts .rye-tab td button.r { background: var(--bad-soft, #f6dad7); color: var(--bad, #b3261e); }
    #ryeCharts .rye-tabwrap { overflow-x: auto; }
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
        <details class="chips rye-find" id="ryeFind" open>
          <summary>Chart zur Vorlinie finden</summary>
          <div class="chiprow"><label class="field rye-wide" for="ryFLine">Vorlinie<select id="ryFLine"></select></label></div>
          <div class="chiprow">
            <label class="field" for="ryFTable" id="ryFTableW">Tisch<select id="ryFTable"><option value="9">9-max</option><option value="6">6-max (Hyper)</option></select></label>
            <label class="field" for="ryFHero" id="ryFHeroW">Meine Position<select id="ryFHero"></select></label>
            <label class="field" for="ryFV1" id="ryFV1W"><span id="ryFV1L">Gegner</span><select id="ryFV1"></select></label>
            <label class="field" for="ryFV2" id="ryFV2W"><span id="ryFV2L">Zweiter Gegner</span><select id="ryFV2"></select></label>
            <label class="field" for="ryFFacing" id="ryFFacingW">Gegner macht<select id="ryFFacing"><option value="raise">Raise</option><option value="limp">Limp</option></select></label>
          </div>
          <div class="chiprow">
            <label class="field" for="ryFSt" id="ryFStW">Mein Stack (BB)<input id="ryFSt" type="number" inputmode="decimal" min="1" step="any"></label>
            <label class="field" for="ryFVst" id="ryFVstW"><span id="ryFVstL">Stack Gegner (BB)</span><input id="ryFVst" type="number" inputmode="decimal" min="1" step="any"></label>
            <label class="field" for="ryFV2st" id="ryFV2stW">Stack 2. Jammer (BB)<input id="ryFV2st" type="number" inputmode="decimal" min="1" step="any"></label>
            <label class="field" for="ryFBp" id="ryFBpW"><span id="ryFBpL">BPWR Gegner</span><input id="ryFBp" type="number" inputmode="decimal" min="0" step="any"></label>
            <label class="field" for="ryFBp2" id="ryFBp2W">BPWR 2. Jammer<input id="ryFBp2" type="number" inputmode="decimal" min="0" step="any"></label>
            <label class="field" for="ryFVb" id="ryFVbW">Bounty Opener (× Start)<input id="ryFVb" type="number" inputmode="decimal" min="0" step="any"></label>
            <label class="field" for="ryFCov" id="ryFCovW">Deckung<select id="ryFCov"><option value="">egal</option><option value="covered">Ich bin gedeckt</option><option value="covering">Ich decke</option></select></label>
          </div>
          <div class="row-btns"><button class="btn primary" type="button" id="ryFGo">Chart finden</button><button class="btn" type="button" id="ryFAll">Alle Wege dieser Vorlinie</button></div>
          <div class="rye-res" id="ryFOut" aria-live="polite"></div>
        </details>
        <div class="row" id="ryeSrcRow"><h3>Quelle</h3><div class="seg" id="ryeSrc" role="group"></div></div>
        <div class="row"><label class="field rye-wide" for="ryeQ">Suchen (z. B. „BB covers“, „20bb“, „Squeez“)<input id="ryeQ" type="search" autocomplete="off" placeholder="Stichwort"></label><div class="rye-hits" id="ryeHits"></div></div>
        <div class="row"><h3>Spot</h3><div class="seg" id="ryeCat" role="group"></div></div>
        <div class="row" id="ryeVarRow"><h3>Variante</h3><div id="ryeVar"></div></div>
        <div class="row" id="ryePosRow"><h3 id="ryePosLab">Position</h3><div class="seg" id="ryePos" role="group"></div></div>
      </div>
      <div class="board">
        <div class="board-head"><div class="board-title" id="ryeTitle"></div><span class="badge" id="ryeBadge"></span></div>
        <p class="hint" id="ryeLayer" hidden></p>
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

  // ---------- Vorlinie → Chart (Formular) ----------
  const LINES_BY_MODE = { mtt: ["rfi", "vs_open", "rejam", "open_call", "cold_3bet", "vs_3bet", "vs_squeeze", "call_rejam", "bb_vs_limp", "hu"], pko: ["rfi", "vs_open", "rejam", "vs_jam", "open_call_jam", "two_allin", "open_call", "call_rejam", "bb_vs_limp"] };
  const NEED = { // welche Felder je Vorlinie: [Held, Gegner1-Label, Gegner2-Label, Gegnerstack-Label]
    rfi: [1, 0, 0, 0], vs_open: [1, "Opener", 0, "Stack Opener (BB)"], rejam: [1, "Opener", 0, "Stack Opener (BB)"], vs_jam: [1, "Jammer", 0, "Jam-Größe (BB)"],
    open_call: [1, "Opener", "Caller", 0], cold_3bet: [1, "Opener", "3-Bettor", 0], vs_3bet: [1, "3-Bettor", 0, 0], vs_squeeze: [1, 0, 0, 0],
    call_rejam: [1, "Rejammer", 0, 0], open_call_jam: [1, "Overcaller", "Jammer", 0], two_allin: [0, 0, 0, "Stack 1. Jammer (BB)"], bb_vs_limp: [0, 0, 0, 0], hu: [1, 0, 0, 0],
  };
  const POS9 = [[6, "UTG"], [5, "UTG+1"], [4, "UTG+2"], [3, "LJ/MP"], [2, "HJ"], [1, "CO"], [0, "BU"], [-1, "SB"], [-2, "BB"]];
  const POS6 = [[3, "UTG"], [2, "HJ"], [1, "CO"], [0, "BU"], [-1, "SB"], [-2, "BB"]];
  const fsv = Object.assign({ line: "vs_open", table: "9", hero: "-2", v1: "6", v2: "", facing: "raise", st: "25", vst: "", v2st: "", bp: "1", bp2: "1", vb: "1", cov: "" }, lsGet("rye-find", {}));
  const FIDS = { line: "ryFLine", table: "ryFTable", hero: "ryFHero", v1: "ryFV1", v2: "ryFV2", facing: "ryFFacing", st: "ryFSt", vst: "ryFVst", v2st: "ryFV2st", bp: "ryFBp", bp2: "ryFBp2", vb: "ryFVb", cov: "ryFCov" };
  function renderFind() {
    const mode = cc.game, line = LINES_BY_MODE[mode].includes(fsv.line) ? fsv.line : (fsv.line = "rfi");
    el("ryFLine").innerHTML = LINES_BY_MODE[mode].map(k => `<option value="${k}"${k === line ? " selected" : ""}>${esc(SPOT_LINES[k])}</option>`).join("");
    const six = mode === "mtt" && fsv.table === "6", P = six ? POS6 : POS9;
    const opts = (cur, blank) => (blank ? `<option value="">–</option>` : "") + P.map(([v, l]) => `<option value="${v}"${String(v) === String(cur) ? " selected" : ""}>${l}</option>`).join("");
    const heroP = line === "hu" ? [[-1, "SB"], [-2, "BB"]] : P;
    el("ryFHero").innerHTML = heroP.map(([v, l]) => `<option value="${v}"${String(v) === String(fsv.hero) ? " selected" : ""}>${l}</option>`).join("");
    if (!heroP.some(([v]) => String(v) === String(fsv.hero))) { fsv.hero = String(heroP[heroP.length - 1][0]); el("ryFHero").value = fsv.hero; }
    el("ryFV1").innerHTML = opts(fsv.v1); el("ryFV2").innerHTML = opts(fsv.v2, true);
    const n = NEED[line], pko = mode === "pko";
    el("ryFTableW").hidden = mode !== "mtt";
    el("ryFHeroW").hidden = !n[0]; el("ryFV1W").hidden = !n[1]; el("ryFV2W").hidden = !n[2];
    if (n[1]) el("ryFV1L").textContent = n[1]; if (n[2]) el("ryFV2L").textContent = n[2];
    el("ryFFacingW").hidden = !(line === "hu" && fsv.hero === "-2");
    el("ryFStW").hidden = line === "two_allin";
    el("ryFVstW").hidden = !n[3] || (!pko && line !== "vs_jam"); if (n[3]) el("ryFVstL").textContent = n[3];
    el("ryFV2stW").hidden = line !== "two_allin";
    el("ryFBpW").hidden = !pko || !["vs_jam", "rejam", "rfi", "two_allin"].includes(line); el("ryFBpL").textContent = line === "two_allin" ? "BPWR 1. Jammer" : line === "rfi" ? "BPWR (wer dich deckt)" : "BPWR Gegner";
    el("ryFBp2W").hidden = !(pko && line === "two_allin");
    el("ryFVbW").hidden = !(pko && line === "vs_open");
    el("ryFCovW").hidden = !(pko && ["rfi", "rejam"].includes(line));
    for (const [k, id] of Object.entries(FIDS)) { const i = el(id); if (i.tagName === "INPUT") i.value = fsv[k] ?? ""; else if ([...i.options].some(o => o.value === String(fsv[k]))) i.value = String(fsv[k]); }
  }
  for (const [k, id] of Object.entries(FIDS)) el(id).addEventListener(el(id).tagName === "INPUT" ? "input" : "change", e => { fsv[k] = e.target.value; lsSet("rye-find", fsv); if (["line", "table", "hero"].includes(k)) renderFind(); });
  const numOrNull = v => { const x = parseFloat(String(v ?? "").replace(",", ".")); return Number.isFinite(x) ? x : null; };
  function findQuery() {
    const mode = cc.game, line = fsv.line, n = NEED[line], pko = mode === "pko";
    const q = { fmt: pko ? "pko" : "mtt", six: mode === "mtt" && fsv.table === "6", line };
    if (n[0]) q.hero = +fsv.hero; if (line === "bb_vs_limp") q.hero = -2;
    if (n[1]) q.v1 = +fsv.v1; if (n[2] && fsv.v2 !== "") q.v2 = +fsv.v2;
    if (line !== "two_allin") q.st = numOrNull(fsv.st);
    if (n[3] && (pko || line === "vs_jam")) q.vst = numOrNull(fsv.vst);
    if (line === "hu") q.facing = fsv.hero === "-1" ? "first" : fsv.facing;
    if (pko) { q.bp = ["vs_jam", "rejam", "rfi", "two_allin"].includes(line) ? numOrNull(fsv.bp) : null; if (line === "two_allin") { q.bp2 = numOrNull(fsv.bp2); q.v2st = numOrNull(fsv.v2st); } if (line === "vs_open") q.vb = numOrNull(fsv.vb); if (fsv.cov) q.cov = fsv.cov; }
    return q;
  }
  const NOCHART = { vs_3bet: "Die Masterclass hat keine Charts für „Ich öffne, einer 3-bettet“ (außer gegen einen Squeeze). Dafür gelten die Regeln E3/E4 aus dem Strategiedokument.", vs_jam: "Für normale Turniere gibt es keinen Chart gegen einen Open-Shove; nimm die Regeln D2 (Calling All-ins).", };
  function runFind() {
    const q = findQuery(), res = findSpots(DATA || [], q).slice(0, 4), out = el("ryFOut");
    if (!res.length) { out.innerHTML = `<p class="hint">Für diese Vorlinie gibt es keinen Chart in deiner Range-Datenbank.${NOCHART[q.line] ? " " + esc(NOCHART[q.line]) : ""}</p>`; return; }
    const qual = s => s < 1 ? ["g", "passt genau"] : s < 6 ? ["g", "passt"] : s < 15 ? ["y", "ähnlich"] : ["r", "nur grob ähnlich"];
    out.innerHTML = res.map((x, i) => { const [c, t] = qual(x.s);
      return `<button type="button" class="btn" data-f="${i}"><span class="rye-q ${c}">${t}</span>${esc(x.r.cat)} · ${esc(x.r.vr)} · ${esc(x.r.pos)}<small>${esc(hitNote(x, q))}</small></button>`; }).join("");
    out.querySelectorAll("[data-f]").forEach(b => b.onclick = () => showHit(res[+b.dataset.f], q));
    showHit(res[0], q);
  }
  const QUAL = s => s < 1 ? ["g", "passt genau"] : s < 6 ? ["g", "passt"] : s < 15 ? ["y", "ähnlich"] : ["r", "nur grob ähnlich"];
  function hitNote(x, q) {
    const sp = x.r._sp || {}, bits = [...(sp.flags || [])];
    if (cc.game === "pko" && x.r.v !== "Bounty Beast Ranges" && !(sp.bp === 0) && !x.viaMtt) bits.push("Turnier-Chart (kein Bounty-Chart vorhanden)");
    if (cc.game === "mtt" && x.r.v === "6Max Hyper SNG" && !q.six) bits.push("6-max");
    const pn = v => POSNAME[v] || v, d = [];
    if (q.hero != null && sp.hero && !sp.hero.has(q.hero)) d.push(`Chart für ${[...sp.hero].map(pn).join("/")} statt ${pn(q.hero)}`);
    if (q.v1 != null && sp.v1 && !sp.v1.has(q.v1) && sp.line !== "cold_3bet") d.push(`Gegner ${[...sp.v1].map(pn).join("/")} statt ${pn(q.v1)}`);
    if (q.st != null && sp.st && (q.st < sp.st[0] || q.st > sp.st[1])) d.push(`Stack ${sp.st[0] === sp.st[1] ? sp.st[0] : sp.st[0] + "–" + (sp.st[1] >= 200 ? "+" : sp.st[1])} BB statt ${q.st}`);
    if (x.note) d.push(x.note);
    return [...bits, ...d].join(" · ");
  }
  function showHit(x, q) { showRange(x.r, { id: x.r.id, S: x.layerSt, note: hitNote(x, q) }); }
  function showRange(r, layer) {
    st.layer = layer || null;
    const mode = r.v === "Bounty Beast Ranges" ? "pko" : "mtt";
    st.src[mode] = r.v; st.sel[r.v] = { cat: r.cat, vr: r.vr, pos: r.pos }; st.focus = null; save();
    const keepLayer = st.layer;
    if (cc.game !== mode) { renderFind.keep = true; cc.game = mode; window.renderCashCharts(); } else render();
    if (keepLayer && !st.layer) { st.layer = keepLayer; render(); }
    el("ryeTitle")?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }
  el("ryFGo").onclick = runFind;
  // Übersicht: jeder Weg der gewählten Vorlinie mit seinem Chart
  function renderAll() {
    const base = findQuery(), line = base.line, six = base.six;
    const ORDER = six ? [3, 2, 1, 0, -1, -2] : [6, 5, 4, 3, 2, 1, 0, -1, -2], pn = v => POSNAME[v] || v;
    const after = a => ORDER.slice(ORDER.indexOf(a) + 1), before = a => ORDER.slice(0, ORDER.indexOf(a));
    const STK = [10, 15, 20, 25, 30, 40, 60, 100];
    let rows = [], cols = [], mk;
    if (line === "rfi" || line === "vs_squeeze") { rows = STK.map(x => [x, x + " BB"]); cols = ORDER.filter(h => line === "rfi" ? h !== -2 : h >= 0).map(h => [h, pn(h)]); mk = (rw, cl) => ({ st: rw, hero: cl }); }
    else if (line === "hu") { rows = STK.map(x => [x, x + " BB"]); cols = [["first", "SB"], ["raise", "BB vs Raise"], ["limp", "BB vs Limp"]]; mk = (rw, cl) => ({ st: rw, hero: cl === "first" ? -1 : -2, facing: cl }); }
    else if (line === "bb_vs_limp") { rows = STK.map(x => [x, x + " BB"]); cols = [[-2, "BB"]]; mk = (rw) => ({ st: rw, hero: -2 }); }
    else if (line === "two_allin") { rows = [[15, "2. Jammer 15 BB"], [30, "2. Jammer 30 BB"]]; cols = [0.5, 1, 2].map(b => [b, "BPWR 1. " + b]); mk = (rw, cl) => ({ v2st: rw, bp: cl }); }
    else if (["open_call", "cold_3bet", "open_call_jam"].includes(line)) {
      const pairs = []; if (line === "open_call_jam") { for (const h of ORDER) for (const a of after(h)) for (const b of after(a)) pairs.push([h, a, b]); }
      else for (const a of ORDER) for (const b of after(a)) pairs.push([a, b]);
      if (line === "open_call_jam") { const hs = [...new Set(pairs.map(p => p[0]))]; cols = hs.map(h => [h, pn(h)]); const vp = [...new Set(pairs.map(p => p[1] + "|" + p[2]))]; rows = vp.map(k => { const [a, b] = k.split("|").map(Number); return [[a, b], `${pn(a)} Overcall, ${pn(b)} Jam`]; }); mk = (rw, cl) => (ORDER.indexOf(cl) < ORDER.indexOf(rw[0]) ? { hero: cl, v1: rw[0], v2: rw[1] } : null); }
      else { rows = pairs.map(([a, b]) => [[a, b], `${pn(a)} ${line === "open_call" ? "open, " + pn(b) + " call" : "open, " + pn(b) + " 3-Bet"}`]); cols = ORDER.map(h => [h, pn(h)]); mk = (rw, cl) => (ORDER.indexOf(cl) > ORDER.indexOf(rw[1]) ? { hero: cl, v1: rw[0], v2: rw[1] } : null); }
    } else {
      const vsAfter = ["vs_3bet", "call_rejam"].includes(line);
      rows = ORDER.filter(h => vsAfter ? h !== -2 : h !== ORDER[0]).map(h => [h, pn(h)]); cols = ORDER.map(v => [v, pn(v)]);
      mk = (rw, cl) => ((vsAfter ? after(rw) : before(rw)).includes(cl) ? { hero: rw, v1: cl } : null);
    }
    const colHead = { rfi: "Position", vs_squeeze: "Position (Opener)", hu: "", bb_vs_limp: "", two_allin: "", open_call: "Ich", cold_3bet: "Ich", open_call_jam: "Ich (Opener)" }[line] ?? (["vs_3bet", "call_rejam"].includes(line) ? "Gegner nach mir" : "Gegner vor mir");
    const cells = [];
    let html = `<p class="hint"><b>${esc(SPOT_LINES[line])}</b>${base.st != null && !["rfi", "vs_squeeze", "hu", "bb_vs_limp"].includes(line) ? ` · ${base.st} BB` : ""}. Jeder Weg bekommt den Chart, der am genauesten passt; Farbe = wie genau. Antippen zeigt den Chart.</p><div class="rye-tabwrap"><table class="rye-tab"><thead><tr><th>${esc(colHead)}</th>${cols.map(c => `<th>${esc(c[1])}</th>`).join("")}</tr></thead><tbody>`;
    for (const rw of rows) {
      html += `<tr><th>${esc(rw[1])}</th>`;
      for (const cl of cols) {
        const part = mk(rw[0], cl[0]);
        if (!part) { html += "<td></td>"; continue; }
        const q = Object.assign({}, base, part), res = findSpots(DATA || [], q)[0];
        if (!res) { html += `<td><button class="r" disabled>–</button></td>`; continue; }
        const [c] = QUAL(res.s), k = cells.push({ x: res, q }) - 1;
        html += `<td><button type="button" class="${c}" data-c="${k}" title="${esc(res.r.cat + " · " + res.r.vr + " · " + res.r.pos + (hitNote(res, q) ? " – " + hitNote(res, q) : ""))}">${esc(res.r.pos.length > 4 && !/^(vs|BB|SB|BU|CO|HJ|MP|UTG)/i.test(res.r.pos) ? res.r.vr : res.r.pos)}</button></td>`;
      }
      html += "</tr>";
    }
    html += `</tbody></table></div><p class="hint"><span class="rye-q g">grün</span> passt genau/passt · <span class="rye-q y">orange</span> ähnlich · <span class="rye-q r">rot</span> nur grob ähnlich (anderer Spot oder andere Stacktiefe als Notlösung).</p>`;
    const out = el("ryFOut"); out.innerHTML = html;
    out.querySelectorAll("[data-c]").forEach(b => b.onclick = () => showHit(cells[+b.dataset.c].x, cells[+b.dataset.c].q));
  }
  el("ryFAll").onclick = renderAll;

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

  const layerOff = r => { const L = st.layer && st.layer.id === r.id ? st.layer.S : null; return new Set(L == null ? [] : r.a.map((a, k) => layerApplies(a.n, L) === false ? k : -1).filter(k => k >= 0)); };
  function cellParts(r, i, focus, off) {
    const parts = [];
    r.a.forEach((a, k) => { const f = a.h[HANDS[i]]; if (f > 0 && (focus == null || focus === k) && !(off && off.has(k))) parts.push({ k, f, col: colorOf(a.c, k) }); });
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
    if (renderFind.mode !== mode) { renderFind.mode = mode; if (!renderFind.keep) el("ryFOut").replaceChildren(); renderFind.keep = false; renderFind(); }
    const cur = current(mode), { r, s } = cur;
    el("ryeSrcRow").hidden = vs.length < 2;
    segBtns(el("ryeSrc"), vs, cur.v, v => { st.src[mode] = v; st.focus = null; save(); render(); });
    segBtns(el("ryeCat"), [...cur.cats.keys()].map(k => [k, k]), s.cat, v => { s.cat = v; s.vr = s.pos = null; st.focus = null; st.layer = null; save(); render(); });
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
    segBtns(el("ryePos"), cur.list.map(x => [x.pos, x.pos]), s.pos, v => { s.pos = v; st.focus = null; st.layer = null; save(); render(); });

    el("ryeTitle").textContent = `${r.cat} · ${r.vr}${r.pos && r.pos !== "—" ? " · " + r.pos : ""}`;
    el("ryeBadge").textContent = cur.v === "Bounty Beast Ranges" ? "Bounty Beast" : cur.v === "6Max Hyper SNG" ? "Hyper SNG" : "Masterclass";
    const hi = new Set(parseHand(st.hand)), off = layerOff(r);
    const g = el("ryeGrid"); g.replaceChildren();
    for (let i = 0; i < 169; i++) {
      const d = document.createElement("div"); d.className = "mcell"; d.textContent = HANDS[i];
      const parts = cellParts(r, i, st.focus, off);
      if (st.focus != null && !parts.length) d.classList.add("out");
      paint(d, parts);
      if (hi.has(i)) d.classList.add("hero");
      g.appendChild(d);
    }
    el("ryeLegend").innerHTML = r.a.map((a, k) => {
      const c = actionCombos(a), shown = a.k != null ? a.k : Math.round(c);
      return `<button type="button" data-k="${k}" aria-pressed="${st.focus === k}" title="${off.has(k) ? "Gilt bei deinem Stack nicht" : "Nur diese Aktion zeigen"}"${off.has(k) ? ' class="rye-off"' : ""}><i style="background:${colorOf(a.c, k)}"></i>${esc(a.n)} <small>${de(shown, 0)} Combos · ${de(shown / 13.26)} %</small></button>`;
    }).join("") + `<span><i style="background:var(--cell)"></i>Fold</span>`;
    const lay = st.layer && st.layer.id === r.id ? st.layer : null;
    const layTxt = lay ? (() => { const on = r.a.filter(a => layerApplies(a.n, lay.S) === true).map(a => a.n), offN = r.a.filter((a, k) => off.has(k)).map(a => a.n);
      return (on.length || offN.length ? `<b>Bei ${de(lay.S, 0)} BB</b> gelten: ${esc(on.join(", ") || "–")}${offN.length ? ` · ausgeblendet: ${esc(offN.join(", "))}` : ""}. ` : "") + (lay.note ? esc(lay.note) + " " : "") + `<button type="button" class="linkbtn" id="ryeLayClr">${offN.length ? "Alle Stufen zeigen" : "Hinweis ausblenden"}</button>`; })() : "";
    el("ryeLayer").innerHTML = layTxt; el("ryeLayer").hidden = !layTxt;
    if (lay) el("ryeLayClr").onclick = () => { st.layer = null; render(); };
    el("ryeLegend").querySelectorAll("[data-k]").forEach(b => b.onclick = () => { const k = +b.dataset.k; st.focus = st.focus === k ? null : k; render(); });

    const played = Math.min(100, r.pct);
    el("ryeStats").innerHTML = [[de(played) + " %", `gespielt (${de(r.tot, 0)} Combos)`], [de(100 - played) + " %", "Fold"]]
      .map(([v, l]) => `<div class="stat"><span class="num">${v}</span><span class="lab">${esc(l)}</span></div>`).join("");
    let note = r.notes ? esc(r.notes) : "";
    if (hi.size) {
      const lines = [...hi].map(i => {
        const parts = cellParts(r, i, null, off), rest = 1 - parts.reduce((t, p) => t + p.f, 0);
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
    show: r => showRange(r),
    lines: SPOT_LINES,
    spotOf: r => r && r._sp,
    // q: {fmt:"mtt"|"pko", six, line, hero, v1, v2, st, vst, bp, bp2, v2st, vb, cov, facing}; Positionen als Abstand zum Button (BU 0, CO 1, HJ 2, LJ 3, UTG+2 4, UTG+1 5, UTG 6, SB -1, BB -2)
    findSpot: q => findSpots(DATA || [], q),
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
