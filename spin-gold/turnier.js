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
    CACHE.clear(); if (TV.hands.length) { for (const h of TV.hands) { h.decs = null; h.solved = false; } setTimeout(runTour); }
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
    const mq = Object.assign({}, q, { fmt: "mtt", bp: null, bp2: null, cov: null, vb: null, v2st: null, st: q.line !== "vs_jam" && q.st != null && q.vst != null ? Math.min(q.st, q.vst) : q.st });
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

  const EQ_B64 = "gOHf3d7i4t/g3t7f3u7P09PR1NfV1dbX2Nns3s/OzM7S1NTU1NbZ6d3XzsjMztLS09XW1urc19POxcvMztPW1dfw3tnYzs7Fys3Q19fV7t/e2dXRzsbKzdDV1u7f4NzY09HPxsjQ0tXt4N7e2djUz8zGyM7S6+Hf3t/b1dLOzMrQ0uzj3+De4NzZ09XQztLu4+Di4OHg3tnY2NHT7uXl4+Hg4OHd29zf1B6AuLK2t7WztrGys7aFWLO1tLq4t7i5ub2/wcJ0oqGmpqioqKqpq8K+rHWcpaOmp6apq6q/v6ikdJ6fpKWnqqeqwMOsq6Z3oKGgpqioqMHErqqopnqcnKKop6m9w7Grq6eje5udoaWow8GtsKynpaN6m5+ipb/Er6+vrammonmcnqC7xbOxsK+tqqekfaOlwMavsLKwr6+rqKl+psHJs7OysrCxraitrH0gR4C1s7WztbSvtLSzS1C2nZ6hpKGioaKlpobAWbGytba7t7m8u7+9pL12oKKipqeqq6qswKW9pXagnqOmqaqpqsCnwKyneJ6foKWnpqm9qsCspqV4nZyko6iovanDr6qnpnybnqKoqr6ow6+tp6amepqeo6S6qcSvtKuopqN9nZ+jva3EsbCwrKmnpnygpb6oxrKysbCtqampfqS/qse1sbCysa6sqquBIk1Kf7Szs7GyrbCxskxTmLOcoqKjoaOjpKVOn1OymZ6gpaKio6KlhsC9Wa+zs7a4urq8vL2lorl4oqGmpKimq6q/pqS8p3mcoKKkqaiqv6qnvqqkd52ho6enq7ypqr6up6V6nqCkp6m9qqrDrKuqpnmcoKOluainxbKtraWjfJyhpbiqp8Swrq6rqaN9oqO6rKzGs7Kxr6umqH+ou6ytxbOvsLWvrKutgiFJTEt/r7CvsK6vrq9PUpWXtqGkoaOhpKSlTp9SlLOeoKKfo6KjpVCdmlCvm56ioaaioqaGwL+5WrGwtLe4ubq7vaqppLh1maCjpamnqryspqW8pXednaGnq6u6qqunvaiiep2fo6apuqerqsCqpqV7oJ6kpreqqanDsKuqpnygpKa3qampw7Gtqqekg6Gkt6yrrMWysq6tpqp+pbmrq6rHsrKxraqvq4IdSEpMUICqqqunp6amSlGTk5S0oKGenaCeoVCaT46QsZ6fnaGgn6FOmZdQiq6bnp+eoqGgVZqVk1Crl5qcnaCdoIbAvrm1VamvsrW3uruyqaWioLZzn6GgpKqqs6WppJ+6oXWdnqWmqLWnpKeivKmidp2hoqWxpqWmpcCrqKJ7nKCksqinp6fDrKunpXugo7SoqKamxrKtq6aqf6e0p6irrMiwsaypq6mAHUpMTE9VgKWnoqKio09RkJKRlbefnp6foKBPnFCPj5S1op+en5+gUZeUUouQsZ6dnqCin1KXlpJSjq6coKKfn6BYnpyXlVCsmZydoqGihsLBvLi3Vq2wsba5u62pqaOjobV2naGjqaqwpqepoqS6onicoKSqqqampqijvaaleJ6hoquppqemp8CopqN8oqOtqKioqKfHr6yqrH6jq6qnpqeqxbKurqyrfiBMSk5QVVqAnZiamptNU5GQkZiYuZ+hoqGfTZhRj4+Olbmgn6CeoE+ZklCNj5Oynp+gn6JSmJWTUYuRsp6goaChWpyblpRUjq6bnqKioF6fnJuXllSqlp2fn6CGxsK9vbm1V62ttLi6pqinpqSgn7hznKGkp6Gmp6WmpaO8pXefnqOjqqiopqmmwKekfKCjpKqopKinqsOrqqh8paStqKmmqKvHrausroEfSUtNT1RYYn+QkJCUTFOVkJCVmJi5oKKeoE+YUI2OkpWXtqGfn59Ql5ZRjI6Qlragnp+gUZaVkFKNkJKynZ6goFicmpWSU46RsJ+gop9fn5uZmJVUj6ubnaChZ6GfnpqYlVOrl5qfoobCwsG+ube2V6uytreYqKemqKWjobR1nKGkmKimpqapqKW6o3igpJmlqKikqaepwKiofKacq6mopainqcSrq6t9IU5QUlFYXWdvgYyNi1NUk5STlpiYmbmio6VUm1OQjZOTmZi5pKOkVZeVVYyPlJWYt6Gko1SXkZFTjY2QkrOfpKBcnZmVj1WPlpG2pKChY6Gbl5OUVo6Qrp+ioGyenZuYl5VZkK6gpKJ0oaCdmpmZllesnJ2hhsPEw8C/u7m0XK+1uJOpqqmpqqikobl6o6iTqaupqKiqqKi/rX2qlKypqqaorKupxK+wgCFNS09QWF1lb3N/iIlOU5KTkZaZl5ebuqKjT5pTkY2Sl5aYmrejo1OWlVWLkI6Tlpa4o6FWlpSRV4qNkZSYt6GkWpiXlJJWi5CNlLihoGOenpiUlFiOjpO0oaJonZ6cm5WVVY6TsqCicp6ZnpuYl5VXkK+doHijoZ+en52Yl1Sump6Hw8XBwMG/urm5Xba4jaurqqqoqKanor97qI+rqqurp6ypqKXEsn0gTEtOUVldZW9yd4CGTVWTlJKUl5OXmpy4o1CZU46Ok5KXlZmWuaJSmJVVjJCQlpSYl7mjVpaWkVKMjpCRmJW4o1ycmpSTVYuPj5ebt6FjnpuVk5NYjI6TlrehapudmZeWkFaKkZa1onOfm52amJWTV46UsKF2oaChoZ6XmJZVkLKffqKhnqGinZual1iyoIbExsO/xMC/u7y8X7iOq6uqq6ioqaimpcKAIUlMTVBZXGRrdHZ5fk5TkpCQkpeXl5mcm7lOmFOPjJCTlpWZmZa6UJaTVIqOj5KTlpmYuVOVlJFRioyPkZeZmrhampmXk1SLi4+WmJi6YqCalZWTVIiQk5WYuGianZyWlpJUi5GVlrhynJ2blpmRj1eMjpSzeKGdnaGbmpaRVZCStH+fn6CfoJ6ZmJRWlLZ/o6Cfn5+gnJyZmVq5hcbDw8HCwsLAvr/DXxF6tLOwtbCys6yxsrGATLOztLm1tLS4t7m9wb9umZ2doaWipaOmpbvBpm6WmZ+eoaKko6i7vqOhbJiXnJ6hoqWjvsOopqJ0mJmbnqOgoL3EqqekoXCVmJ2hpKO7v62qpqOidZiZm56hvsGsqqqjn55xmJyboLrBrKqtqaSjm3KXmpy5w62uq62oo6Kic5qevcWurK6srKmjoqV4oL7GsLCurausqqanpnowp6+sra6urKyrrKqss4Db2tvd4t/i4eLi4rfp0dPP0tPX1tbX19i3597Qz8zP0NTT1NXVtOjb18/JzM3P1dXU1rXr3dfTzsfKzc7V1Na479zY1NHNxszN0dbUte7h29jUz83EzM3Q1bju3d/a19TOzcjJztKz7t/f3dnY1NDNxsfOtfDg397g2tjV0M/Lz7fw4uDf3ODb2NPWz8+z8eTh3uDh3t7Z2dzSLExJZ2psb25qbG1sbUwkgbSytbazs7O1trdMhlq2tLe3t7a4uby8cMC/d6Kjp6mqqqyrrnO+vah4oaKmqKqsqax3v7+rp3iipaSlqKypdsHDrKypfaKho6WnqXTAw6+tqah+mqClpql1vMO0rquopX+doKSodr7EsrGwq6ekfZygoXTBw7Swsa6rp6N+nqV1wMS0tbGwr6mnpYGlc8PGtLWysrKtrKutgyxKYkxobG1vb2tsa29MJUuBsLK1sLSxs7W1aUxPuJ+epKSjpKSlp02Fvl6vsrS3uLe4ubxwvaO9d6KkpKeqqaytcLyrval2oqGkp6qpqnW+q8GqqnmepKKlqKp3va2+rqimfp+epaeqdb2rwrKsqKV+n6Olp3S/rMGyrqqopH6fn6N0vazDs7GuqKimfqGjdr6txLOxs6+tqamBpHa/r8a0sbOwsa2rr4QuS2FjSWtubm9sbm1vSyRNT3+wsa6vr6+ys2VPUpWxn6SkpaOko6dpT59TsJ+ho6WjpKWoTYW/ulqwtLK1tbm7unW7qKS6d6KhpaasqKt2u6qnu6d6nJ+ip6qqc7urqbqpp32en6SlrHe5rKzAq6mnfqGio6h3uq2rxK+tp6WAnaKldbuqrMOyrq2oqISioXS9rqzFtLStrKmohKh4va2uxLKztK+tra+GK0VeXV5LamdqaWlrbUYiSk1PgK2qrK2tq61kUFGQkrSfpZ+fpKCkZFCXUZCynp+kn6OhoWRSmZdQrJydnJ6eoqJMhsC6t1msrbCzt7e5c7eooqK5dZ+gpaanqXOzqaikuaV6nqGip6dytainprqnpHienqSmcbSnp6e9q6alfZ2fonK3qqmnwq6up6Z/oaRwtqmqqsSxq6unqX+lc7arq6rFsLKxrKyrgShHW11bX0hnZ2dmaGhKHUlKTlKAo6Sho6KmY0tQjY+StaCioJ+foWRPlU6Nka+doJ6foaFhUJaUToytmp6en5+eY1eYlpNSrpucnZ+fn0iGwLu1tFirrLK2u7lusKijoZ6zeJyeo6apba+mp6ShuaR2mp+ip26spKalpLunpHqeoKVtrKampKa/raake6Ohbq2mpKmow62ppayBpXCvqaenqsKxrampq34qSF5cXl5gRmdnaGxoSyBMT1FVXICemp+fn2ROUY2Oj5a4n52foKRkTpRRjI2Vs5+fnp6gYlCVkVKOkLGboaCeoGZamJaXUZGrmpuhoaBjYJ2ZlpRWqZidnKKhTIbDvry5tVetrbK3u2+lqKakoZ6zdp6goqhupqemqqekuKB6np+kbqWmqKiopryoonuhpW+mpqinp6fBqqimfaVwqKmpqKqrxK+srK2AKkddXlxhYWBGZmhoaEsdTEtQU1thfpSUlZRkT0+MjpKVmLefn6GgZU2UUImMj5S2nZ+eoWVUlJJPjY+QsZ6in51oV5eUlFKOkK+coJ+gZmCcmJWXU46ump+hoWZnopyXmZZTqpiboaFKhsDCvb22s1qqrrK4bpqopqmjoqOzeJ2ipG6do6amqqeiuqR5oKRvnammqKipp72opX2mcZ+nqaWlqKjAqq6tgSlGXlxeYmFeX0ZkZWZHHkxOUFJeZWuAjo6PZlBQi4qRlpWWtaKgoWNPk1KLjpOSmLagoZ5kUpORUYyOj5O5oaChZlmYlJBTjo+TtKCfomVimpiWlFWMja+fop9kZaKal5WUVI+snZ6jZnGdnZqYlpNUqZmankmGwb/Bvbq2tFyrsLNslKampaihpKO0eaOlbZSpp6apqKekuqh+o2+Xp6inpaerpbyqrYAoRl1cW19gXV1dRWNjSB1KTFBSXGBrcYCJh2NOT42KkJaWlpa3oqBjUJNOioyQk5eXt5+fYlKUk06KjpKUlLafoGlWmpWPUoyNkZK1np1nYJuWk5FUi5GRsqGgZmmempeTkVaMkLGeoWdwn5uZmZiTVo2smp5jeKCcnZual5lWqpqcSYXEv8LBvLq3sVyvtWuOqaippKekop65eaVrj6mopqenqKWkv65+J0JaW1thX15hXF1HZEYdSUpNVF1ganF2gIhjTFGNjo6SlZeWlbakYk2UT4mOkJGXlpW3omVSlJFQhpCOk5WVtqBmWJeUkVGIjZCTl7WfZF+bl5STVomOkJS1omZonpqWlZBUiY2TtKBobJyenJiTklOMj7CbYXWfnJualpaVV4+vm2J/n5+dnpmXlpZWq5pGhcPCwcDCuru2t1mybI2op6ilp6ikoqLAfSZAWVpaXl9gX1pcXEZCHUhKTFJZYGtweHd/YUtOj4yQlJOalJiXumFNkU6LjpGQlZSTl7dfT5ORT4yNj5CTlJW1Z1WVk5JRh46Mk5aVt2RdmZmXlFOHj4+SlLdjZJ2YlZSSUoeKj5O1ZW+em5uZlY5SioyPsWN2nJyemZiVlFSNka9if5yanJ6alJWWU5CxZn+dnp+cnpiYmZdZs0iGxMPAwb/AvLi5vF8TPnmxsa+wsrCrsK+xPkizlpqbnJubmZycnoC9Tq6us7S1s7a2uru9obtsmZmdoqSipaakvZ+7oW2Vm52foqSmpbyjvqahb5ibm56jo6S8pcCmpaBxmJeYn6Ghu6TAqKajn3OWmZqho76jwq2qo6OhdZWXm6K4pcCtrKmno550lZmeuabErayuqaWhoHWbnbmmxLCrrKypqKOld568psSyr62srainp6l7IT0/YGBlY2dnZGVmZ0AWebOwr7SxsK+xs7RCgFGzsrK0t7W0tri6Zry9cJqeoKKkpaSmqGm9vKdtnJqho6OlpqVpu72npHWZnJ2foaSkbbrDqaald52ZnaGkpGq8vqurpKZ3l5icoqRrvcGyq6elnnOVmZ6garvArqyppqSfepianWq9wLCxrqmmpKB5mp5rv8Kvr66sqqeipXqhbL7GsrCurK+ppqipfDCLpqytsK+ur6ysrKyRLqWwra6vrrCvsK6xsa6A1tbb3t/g3+Lj47e449LQ09HS19XV19i3tuLb0svP0NDV1NPXt7Xn3dfOycnO0NTU17a669rX1M3JyczS1NO3t+/d19TRzsjLzdLXt7Xu4drX1NLMxsrN07K17eDg2tjSz83Fyc22ue7f39/c2dTQz8zQs7nv4N/f39vX1NbO0LS68eLh4eHg2tna2tIxXU5Na3FwcHJvbnFwZixJR2pvcnJzdHJycFFMKX+wsbK2s7Kys7ZOS4ZftbO4ube0t7i5cnC+vnajpaeur62vtHV0vb2ueqKkpqisrK50d7++rah9oqGjqKqreXu+w66sqYKioqWqrHd5vMKzraupf5+hpqp3eL7CtK2rqKWAnaKneHy+wbKxrayqp4aipnl5v8O2s7GurKiqg6Z5eMHFtrOys7OprLGHM15NZkxvcHBxcnJxc2IwS2BObXBxcXV1cXNRTSlPgLGxs7CxsbOybGlQU7SipaSnp6eqqE1Phr1fsLKzsre1ubt1drqnun2io6Wprq6tdnq8qruqfJ+jpqesrHh7u63ArKd/oKGnp6t4ebuxwK+qp4Cco6Soenm6sMKxraymhZ+jpnh7u63CtK6sqaeEoqR6erywxbO0r62oq4enenm/ssS1s7OxsK6viDFZSmFhTmtxbWxtbG9iLUhhYEttcG1ub3FvTE0kTk5/q62rqqyqrWpnT1KSs56jpaClpKVoZFSYUbGbn6Kko6SkUEuFv7pbrLKxsba4unR2tKijt3ehoqSnq61zcrOqpruofZ2gp6ardHe0q6e6qaV+n6Klp3V0sqiqvqqnpX6eoaF2d7esq8OvramlgKOkd3W3q6vCtK+tqaqBpnV0t66txrOzsK6srIQtWUlfX2FKampsaG1sXixIW1tgSmlqaWlta0tLIU1OVICmo6WmpqdnZE9PjJOzoaOgoaCjaGBTlU+RsZ2eoqGhoWlmVpiYUqubnJ6hoqFQTIW9urZar62xsri3c3KvqKegt3iapKSmq29xrKmlpbimeZ2hpqdzca2op6a6p6Z9oJ+kdHGwqqmrv6inoX2io3V2sKqqqMKuq6qof6Vyda+oq6nEsq2rq6+FK1dEWl1gXUZoZmloaVooSFtbWl9HZ2ppamxKSCBJTFJZgJ2enZueZl9OT4qQkrKfn5ygnmNgUpNQjZGynqGhnZ9oYVSXlFCQqpyboaCjYmNdmpeWVaqXmp6goEpMhr24tLRYq62wtrlubqamo6GftHWdoKOmb26kp6imoLWkeJ6gpG5wpKejqKa7qKN7oKRycKampqmnv6qlqX6lcnKoqqeoqcWvqqusgitXSF1gYmBfSWdnampdKUlcWmBdYEhpaWhlTEofTE9UXGKAlZSUk2VhT1CJj5GVtqChoaFlYVKQUIySkbGhnp6caGVXlJJTj5Kvm6ChoWZlXpWVlFeRq5ugn6BmZWeampeUVqqZmJ+jSUyFwby5tLNaqq6xtW5vnKeppaGftHidoKNwbZypp6elo7mkeqCldHCfqKenqqa8p6p9pXJ1nqinqKqqwKurrn4rV0ZdXF5hYF5GZWZmWilHW1xgX2JgSmlpa0lLIE1OVVphaoCOjo9nZE5RiIyQlpezoqKfZGBUj1CKi4+WtaGgnmdkW5eQUo2QjrKgo6BoZ12WlJRUjo6unqGeaGdnnJiWlFaQrZ6doGVmcJ+amZaXVKianp5JS4fBwby5t7Fcra20bHOVp6Wlp6Ogs3uipG5xlKippqqoorepfKJuc5Wpq6moqae/qqp/K1VDXF1fYF9gW0hpZlwoRltbW2BgYF1IamdJSR1NTlNZYmtxfoaFZl9NToqMkZOYlrWhomJhUZFPjYySlJSzoJ5kY1eUkVKJjY2Us56fZ2hfmZSRU46NkbKgoGdlZ5yZlJNUjJCwnaJmZG6dm5WVlVaOp5ueYmV5oJ6cmJiXVKmamklJhsDAwLu3trFdr7Ntb4ynpaSnpaKguH6mbnGOqaulpaioorusfClWRF1cYGBhYFxcRmlZKENaXF9gX15fXUloRUccTExVWWRrcXmAiGRfTU6Kio6Ul5WZtqBjYlGQUYyOkpOZlbShZWVXlJFQio6SlJW2n2VmWpeUkFKJkJCStaBqZ2WalZiRU4uOkrKgZmVxnZqYk5NWjJGwnmJmd52fl5aXk1aOrppjZn6dm56ampOUV62eSUqGvb7AwL24trddtG1vjqipqKanpKSjvn4mVEBaWl5fX2BbXF1FWidDWFhbXltfXl9bRURFHElNUlhhbHB6d4BjXUtMjI6PkpaWmJe4YWFOkU2KjZCUlZeVtmRkVJGOUYiOjpKTk7RmaF2Xko5Sio2SkpO2ZmZnmpSTkFOJjY6StWZlcZyXmJKRVIuOkbFgaXmfm5qZlJJVj5CxYWN+n5yfmZWUklePsWBlgJ6bn52bmZeVWLFHSoXCwcHAwLy4uLtdFj1Cea+xrrCvqqytr0RIj7KWm5ubmpycnZ5CmUixk5WYmZqYmZucgLu6TKuxsLW3tbi2u7einLhvmJudoKSjpKm7pp66onCYmZyeoqWjt6Wiu6efcZmbnZ6ko7mkpb6noaB1mJmen6W8pKXCq6SkoHWXm56htqSjwK+pqKCfdJSbmbamp8CurqmmpZ95mpu3p6fErq+tqqekpnagt6mlxrGsr62pqKioeiJBWz9iZmhmaGhpZ2k+GD96sK+wsbKwr7KyXkNHtJaYm6Cem6CgokSAu1Gur7S0tbW2uLhpu6C4bZydoqGlpKinarmkvKRwm5ydnqOjo228pb2no3eWnJuhpaRuuqe+qaKhdpebnqChbLqlwKymo6J4mZyfomu4qcGvqaeioXiYmp9uvKfBsKyqpqWhepugbb2pwbCur6qoo6R7oW69q8Ozr66tqaaoqn4oU0JCZWhrbWlqampsWSFAQWBoamtrbGxrbkRCHHmvsLCxsLGysrRFRIBSr7KzuLa1tbS3aGi6u3Cbo6Okqaenqmxqu72oc5qen6Kno6Vwb7q7q6J1mp2goqikcnG6waynpXqbmp+jp3Jxu7+uq6elfJicn6Fvb7vAsq2no6N7lpuebW+9wbCzq6eln3ycn3FwvsCyrrCrp6Wkfp5wcb7FtbCvsK+npqqBMYqJpq+vra+uqqqqq5EviKGsrrGur62xsLGTjy2grK2wsK+usbGys66tf9LV2t3h3t/i5LOztN3Qz9HQ0tbT1de4ubfi29HOy83Q1dbWt7m45drW0MrKztHX1rm3uOrb2NTOyMfM0Na6trfv3dfWz87GzNHUsri57ODb19TQz8bMzbK5t+3g4NvX1NHOzM61u7ru4d/g3drU09DTtby67+Lf4eHe2dna0TdjX1BQdXRyc3N0c3VpMF1QT29yc3Z0dXZ0ZmUvSkttc3V2d3V1c1RRUC1/sa+ysrKvsLBSU1CFZLO0sri3tbm6eXdzur18pKqqq66usHp6ebu9rn+kpKirr617eXu8va6rgqOlpqqwfX58vMKyqqyEpKOoqX1/fLvBs6+qrIWgo6d6fX66wbezraumhKSmfH18vcO2tbKvqauKqXp9fbvFt7S0r66vsIkzWl1MZFFvcHFwb29xZjNcTWBNbnJzcXNxcWZhLExdTGxvcHNzdXFOUE0qTn+tq66qrq2ua2ZlUVOwm6Glp6Wmp1JQTIa8X6+utbO3t7h1dnS2p716oaOnqqyud3R2tai8qX+goqOpr3h3ebWtvq6ogZ6loql3enq0r8CtqqeCoKCleHx6ta7Bsa2spoOjpnh8d7etwbaxrqmqh6h6d3q3rMOztrGrra6GMVxdTGFkTmxva3FvcGAwWEteYVBqcGxvb25iXy5HWmFMbW5vbnFwT0tMJVBSf6ekpKSmp2llY09SkrGeo6KgpqZqaWVXmFSsnaCipaSmUlFOhbq5XquurrO3uHZydK6nord8nqCiqqt3dXSwqqW5p32doaWmdHF1r6youKmmfp6honR0d6+sq72vqKR/o6V4d3ivq6zErqqpqYKpdnl4sauswrWvqq6vhi1ZWUldYWFNaWpsaW1hL1ZIXGBiTGttbG5vXV0tRltcXk1qaWxrbUpLRyJNVFh/n52gnqJmZWBRUY6RsqGhn6KiaGRiV5VRkq6cnqCjomhqaVyal1Gqm5ufoqNOTVCGu7q0XKutr7S3cXNyqqakobd9naKkqXNxb6iqpqS4onyfn6J1cHKoqqmou6elf6CmdHV0qamqqr+qqKmBpHV0daeqrarCsKyuroEtWFhHXmBiYUlnaWtsXitVR1pbX2BJZ2hoaltbKEhYWlxgSWhnaGlISkkeTVFbYICVkpOWZWFfUFGIkZSzop2eoGdhY1eSUIyPsZuhoJ9mZmRdlJFRkayanKGgZWdnZZqXklSnl5ucoExHS4a7uLSyWqissrNtbm6epaWhobJ5naCicm9toKWopKK3onieo3BzcZ2np6qmuqmmfKVxcW+fpqinqb2rq61/LFlVRVlhYWBfSGlnaV0sVUhcYGFgYkloaWtdWipLWF9fYF9MaWppSkpKIU1VW2Jqf4yPjGNkXVFQiY6QlLWfn59mZmJYk1GOjZKwoZ+hZ2hlXZWSUI6PrJyipGZmZ2WYlpVVkKmcnKRpZ2ZxnZqWl1qnm5ufS0xOhcG8uLOvW6qvsmxtb5Wmpqeln7F8oKZvbnCVp6eqqKS2qXynbnNylqWnp6anu6mrfSpWVEVdXV9fYV5HaGZbK1NHW1xgYWBfSGpsWlsqSFhaXmNeXUpmZ0dJSiBQUVtfbXN/h4hkY15TUIuOkJSYtaGcaGNgVo9QiY6RlrWeoGRmYV+UkFOMkJOwop9namdnmJKSVJCQrp+faWhmb5yXlpRVj6mdnmJoZXeemZmYllelnJpLTE2GwL65trS0W66wb29vjaeoqKekoLh9pm5ycI6rp6iopaS7q4EpVFVDXV5dYGBbXEZnXCpURlpeXmFhXmBIaFlZKEdVW19fXl1eSWhJR0sdT1JZYWxweICIY2BeUE+KjI+SlpizoWZlZFWSUImMkJWXs55mZmVbkpBRiI+QkrGfaWdnZpiVkVaNjpKznmZmZnGal5SSWI6QrZ1jZGV4oZyXlZVVi6qcY2RmfZ6cmZiXkVitm0lJTobAwr64uLSyX7NvcG6OqKakpqOkort9KVVTQ1lfYF1fXF5cRlcqUUNXXl5fXmFgXUhbVydGV1pcYV5gXV9HREdIG09RWF1pc3d3f2JfXk9NiYyPkpSVlrRnY2JWkk+Ji5GTlZe1Y2djX5SQU4uNkJCYs2RlZmSYk5FTjIyPkbZmZ2RwmpeUk1WLjpKxY2Zld56YlpOSVouQrmJjZX2enZqVlpJWka9maGV9m5+dnZqWllivSExMhsDAvr29t7q5XhVAP0J5qq2trqupqaxES4yPspuenZqbnZqgQpZIjbKXl5yam52cnkiWl0ytlJaZmpybnJ2AvLq2TKysrrK4uLm7tqKfn7hxl5yaoKWipbeloKG2oXKVmpyhoqS2qKiju6WidZianqCkuaOlp7+opKB0mZmenrSmpKbCrKaloHWYm5+zpaalwa6npaKhepuftaWlpsWtsKunpKN5nreopqnGr62sqaemqHsjQFpaP2VoZ2loaWlqQRdBQnqtr6+rra2tsGBCSY+wm5+fnp+enZ5dRJdMrJmamp6bnJ+gQ4C8uVKrsK+ztba4umu5paO1cpqcn6GlpqNtt6aku6N1l52eoaSja7appbemoXSYnZ2kpm+3qai/p6Ofd5aaoKFtt6imv6qopKF2l5mgbLamqMKwqqejo3mbnm24qarDr66pp6Oifp9ut6usw7KvrKuoqKl9KFdCXUBqaWpqbmtpa1wkQlxAZmlqa2xra2xEQx1Beausra2rrq6xY19FS6+anJ+goqGhoUVDf7lUr62ztLS3trlvbLakuHWcn6Klp6ipbnC4pbakdZufnaGmpnBzuKm+p6R4m56epKhyb7ipv6qmon2anp+ib3C2rMGtqKiie5ubnnBzuam+sq2npaWAnJ9xcresw6+wramkpX6gbnC8rMOxr6+tqqqpgixbWkZGbG1sb25ubm5eKFdCRWhrbm1ubG5uXlgkQUJnamxvcG5vbkdHRCJ6rrCur66sr7BJRkaAWbCxsbW0tbW2cnNrtbx2nqKip6mqq3Bxb7e7qHmboKSkpqhxcXG5uqune5+doaWmdnd0t8GtqKh/np6ipHV1dbjAsq2mpX6anqBydnO5wrKtqqWjgZ+gdXZ1uMKws66rp6iBonNydLrBtLCxr6qprIMxi4mHpa+trq2sqK2ukzCHiKWvsa2wrrGvsJKSLYmgrrCvr6+wrrKQko8vm6ytrq6vr7Cys62rpoDS1tnc397g4rS2t7je0NDR0tHV1ta3ubm249nQzM7N09bVtLa4ueXc2NDKy87S17e3ubzq3NfT0MjJ0NGyubW47N7Z09PPxsrPs7i4uO7h3dfUzs/Lz7K4uLjv4eHd2NTV0s+2u7y77uLi4t7b29rROmFfXU5UcXRycnVzdWc2Xl1PU3NxcnN1eXNqYzRcT05ucnN1cnN1Z2NkMExPbXF3dnR1dlNUUE8tf6ysq6+urq1WWFVRhWSwsLK1t7m3enh0dbW7faSkqayvsHt6e3W3t6x+oaSnqbF7eXp8tLytp4Kio6aoe317e7jAsayqhqCiqXl+fH23v7SvqquGo6Z7fH59tsK4sa+sq4qme35+erbCt7S0r6+vijRgYV5PaFFub3JycXNoM11bS2NSb3BxcW9yZGUwWk1kTm5tdHNxcmRiXC5LZE5ubnFxc3NTT1JOKVOApaampqeobmtpZVhUr52gpaelqVZVUFCGuGCsrrCytbV3dnh0sqS4e6Klp6mud3d3ebCouax/nqCoqXV6dnuvrLuspYGdoad5eHh4r626ra2mgaOkeXx5eLKuwrKuqqqFp3l7e3mwr8C2s6uvroQzW1xZS2VjTW1vbm9wYzJZW01iZU5vcG1xcGJeL1hMYGJNbnBtbW9iXVwvTV5hTWtvb3BwUVBMTiZTWoCfoKGgoGxoaGZWUpOwnqKkoqRqaWdmXJpVq56doaOlUVFTU4a6tV6rra+ztXN0dXOlqaO1eqChpqt1dHR2qKimuqZ/n6Kld3R0dqirqrqopX6jpXZ2dXaprKy+rKeqgqR2eHV4qq6swLGrrK+EMVpZW0hjX2FNbWtubmEwV1hKY2FkTmxrbG9gXC9RTV1hYU5pa2xrX15bLUdaXF5Ma2ttbU1MS0ojVFlggJWXlpZoZ2ViVFGQkrCfoqWiamtoYF6VVY6rnKChoWpnZ2dmmZdVp5mfoqVOT1JThrq2sV2rq6+zcnNxcZ6mpKC1fp2ho3FxcHGdraeltaJ/oKN2dHV2nqitqbuoqIClcnNzdKCqqKy9q6urgSxYVldHYl1fYkxnZ2heKlVVSmFhXmFGa2psXVwqUEhbXV5eSmtmaltaVilIWF1eXUpnaWtHSktLIFBZX2p/jYqNZGNiYFdSi5CVr6GfoGRnY2FdkVWMj6yenZ9nZmRiZZOSVI2omZ6iZ2lnaG6blpVWp5ebn0xMTU+Gubazslyoqa9rbm9uk6ijoaCxep6jb3JvcpSkpqaitql+pG9ycnGWp6ilprisrH4pVVVZRl9gXmFgSGpmXSpTVkZhYF9dXklqa1taK1JKXF5eYV5MamhcW1gsSlpfYGJgSmdqR0lISiFRWV5ocoCHiWdjY11WUYuOkpO0nZ9maWJjXY9Ti42SsKGfZ2pnZWWUkVWKkKydoGdmZ2RtmZWUV42om51lZ2hkeZyal5RZpJmdS05NTYW9u7eysWCrr29xcHKPp6ijoqC1fqNycG9wkKaoq6qluqqAKlhWVEViYF9fW15HZVorVlNEXWBhYF9gSWpZWSxQRlteYmFfX0tqW1dYKkZZWV1hYF5MaUZHSUofUVhfaXV4f4ZnZmJhVlGGjI+VlbOfZGljYl2TU4qNkZS0n2VnZmRkk49Yi4+SsaBnZmZlb5WTk1aMj6ufY2lnZXiZmJaUWI+pnGRmZ2V9n5qWlpZYqJpKTExMhb2+ubeys16vcW9xb46mpKinpqC7eyhVVVVEX19eX19bXEdcKVNSRV1hX2JeX19KWlooS0RbXmBjYWFeSVZYVShFWFldX2BjXktERUZJHVJXX2lydnl+ZGRgXVRQiYuOkpWXs2dmY19ckU+Li5CRlrVjZWdkYpSRVIiLkZSzZ2RkZm2XkpFVjY2PrmNlZmd4nJeVkliMj6xmZWVlf5yZl5aSV5GqZGRnZX+en5uYlJZZrUxLTEuGvby8uLi2t18PPz9AQnmnpaejpaOlQUqIj4qznJmXmZaZmEOWSIqKr5aXl5ibmptElZNHhq2Vl5iZl5mYSZSQjUupkZOXm5iYm4C+traxS6isrrK4trixpqKcmLVtmJidn6Okr6Kko5y3oW2UmZ2foq6hoqCfu6KecpWam5+toaGhob6noqBzmJqdqqOho6LEqaSjoXaanq6mpKSjw6yrp6Wjdp6uoqKhosOsrqqnqqd3ITxYWVU/YWNjYmdjZTwUQENEeailqKapp6pcREqLibSZnpqbnJqbWUaVRoivlpuemZyanF1Gk4xJp5SXmJycmZtBgLy4tE2qra2xtbe2aLGjn5y2cJeamqCio2axp6OitZ9xlpidn6FqsaWmo7mkoHOXnZ2gabCloqS9paSidpeYnGmzo6Smwaqoo596m59qsqalqL+uqKahonedabOlpqTDq66rpaenfCZTP1tWQWNkZWZoZWZXIkBUVz9nZ2hnZWhqQUIYQkV6qauopKioq2FbREiMspqdnJ2fm51gWkmUSKqWl5qdnJ2fSUOAurdXqq+ss7e0tmpss6KhtXGcmZuhpaVsbLOoo7mid5abnaOjcGuxqKO6paF4lZmgomtusKWnv6iln3uWnp1pcLSppsCrp6GieJqfbm+ypajArauoo6R7nG5wtqmpw6+wq6eoqX0nVFNDW0ZoaWpqa2toWShUQltFaWlra2prbFlYIkJYQGdoa2hra25FQ0IdRXmoqKinqaqpYFxbSkeumpmdn6KeoklHRYC4Wa6ss7G0trZsbWyzobhznZ2gpaenb25tsqe5pXibmqGlpnJubrOnvKemfJienaFvcHGxqL2ppKN6mp2fc3JytKy+r6uoon+dn3NxcrOrwLCuqKWnfqBvcnCzrL+zsaymq6qAMVlYWEdKamttcG1sbF0sWFZFSGxoa29wbm1eWyhRRUVna21vbm5xXVtXJEJDZ2ptbHBtbUdKR0Mheqepq6ipqatOS0hHf1qtrq2zs7a1cXFwarG4daCgoaarq29xcHGyuql5nJ+kpad0c3Rzsr2opn2coaCjdXZzdLG8rKemgKCeoXJ3dHSzwK6rqqd/m6BzdXd0tcC0r6ippoKgcXd1dLW/s7GsqKyqhTGIh4aKqq+rrKqpqquLMYeJiKatrq2sra6ukIoxhYKkra+sra2vro+PjC6DoKuur66vr7COjYqJL5urra6trq6vtLKopqWA0dXZ3OHe4bO4traz3tLR0dHS2Nizt7a2tOHZz83O0NPYuLa3trjl3NjQysvR1a+1t7W36dvX1M7Ky9C1tre2uO7c2tTTz8rQsbe3ubjt4t7a1NTO0LO6ubm47uLi3drZ2tA6X2FjZlZTcXFwdHR0ZzhdXV1TUW5xcXN3eGdmNl1dU1RvcHJ2dXdnZGUxW1BTbXNxdnZ2aGVjYS9PUGxvdHR5dldVVVFSLoCkpKSoqqhVWVdUVIZkrq6usrOyeHZ3d3euuXyipKmrrnd3eXp5rriof6Gjqa16end4frC6raiAo6SmfHp+fnywvrCpqYanpnt8fH58sb+ysamsh6t6fn18fbC+trKsrq2JNV5gX19QZlFuaW9wdGY1Wl5eUmRUb3BycnFkYzZbXE1kVW1vcnFxZmNhNFVRYlFwcnFzdGNjYF0uT2JPbW9xc3RTUlBTUSpbgZycn5+kbHBoamZfVK2fo6Omp1RVVlRRhrVfqq2wsLN2dnZ1dKans36foqWpdXh3d3Wkp7WofZ+gpXZ7d3l7qau5q6aDoah4eXp5eqquvLGpqYSjen16eXurrr+yrq2rgzJfX11cTWNkT25ycHBkMltbWk9jZVBsbm9zZGIxWVpOY2NQcXJtcWNiYDJVSl9jTm1ub25lYF1dLU1fYU9qbXBxUVJTTFImW2OAlJiYmGtraWZmXlOPrp6fpqJobm5pZmaYWKucnp+kUlRWU1KGtbFeqKusr3NzdHR2nqSisXyeoqRzenZ1d6GnpremfqChdnZ2dnafrKq1qKaEo3d1eHV2n6uru6uurYIvWVpbWkpiYWBJa2hpYTFaWFlMYmRjS21sbGFgL1dWTmFkZE1ra21hYV0vVExdYWRPaWpsX15aWC5KWl1gUGxqbU1OTE5MI1tja3+Mjo9pamVlY11SjpGroKKiaWxqZWZlk1WRqZugomZpZ2lmb5WWV6WWnqBMUlBRVIa3s69hqKescXNzcXGVpaSjsnygpG5wc3Nyl6qnprGlgaRyc3FzdJerp6a3q65/KFdYVlZIXV1fW0dkZ1wqV1VTSGBeX19KaGlcXitTUUleXl9fTGpsXVxYKlFIWl9eXkpoalpaWFYqSFhbXV5LampHSkhLTB5XYGdzf4aHYmZiYF9cUomLj66fnmVkZ2NjZpJTi46pnaBlZ2ZmZGySkFSNqJucZGVmZmV1l5aSVqKVm0lLTU1Qhbi0raxfqa5sc3Fvb46mpKGcsXyjbnJxb3COpKaiobapfShXWVdYRV5dXV9eSGdfK1NWV0hgXmBgYUpqXFsrU1FHXV9eXGFJbFpcXClRSFtcX2BhTGhdWVdVKUZaXVpgYkxoSUhLSUkhVWBncXl/iWRoY2FfXFGJiY+Srp1kZmRlYGSMU4mOkqyhZ2VlaGNukZJTjI+pnGNmZ2VndZOUlFSNpZhkZWhkZoGblpiVV6edTE5OTE+FurazsLJgrW1wcHBujqanp6Chtn8qV1ZVVURdX2BeX15FXylWVVRGYF9fXWJgSFtbKFFSRV5cXl9gYEtcXFopT0dZXWBeX2FKWlxWVClIVltdX2BgTEdJSUlKHldbZ3B4doBiZ2JgXllQiYuPlJSwZGdlZF5ij1CKjJCRr2dnZ2Zma5GOU4qOkKtkaGdnY3WWlJJUio6pZWRnaGV9mJeWklmPqGhnaWllf5yZlJWWWatMTkxNUYa5ubaztbRcET5CQENNeaGgnJycnUJHiYqJjLecmZqYm5tDkkmLiYuvnZmXmJqZSJKPSIWKrZeZmJuZnEiSkY9IhamVlZuZm5hOl5WTjkyqk5SWnZudgMG9ubKvTairsLa4uKmjo6CdnbJwl5ycoqSqo6Cknp21nnCWmpyipKKioKKfuqGgb5aanqego6Gjo8Gpo6B1nJ2npKSkpKbErKajpXafpaWmo6KmxK6rp6eneiA7VVVTVj1gYF5hYV87ED5BREh5n5+dn6CiWkVFiIWJs5yamJeZl1pDkEaFia6VmZeZmZhaSI+ORoeqlpSYlpaZWU6Tko5Hpo+UlZmXmD6Auri0sU2oq66zt7dmrKOimpyybZSXnJ+iaKiipqCctqJxlJifoWOqoKKgn7ejoHKVmp5lqKCgoaK9paOfdZqaaKmjn6OkwamnpKJ2oGirpKGhosCsqaWnqHohUT9YWVo+Y2RkYWRlVSM8VFVXP2JjZWRkZj88FEBDS3qioaKgpaJdWkVHhouxlpuanpqcX1lHkEaLr5iXnJ2cnF1cTJOPSaiXlpqdnJ1CRX+9tLRQrKmvsra3aWirpp6ctXOVmZ2gomloraeioLSfdJSanaJmaKqkpaK3pKB1lpydaWmppaOkvaWjn3ianmprqqWlpsGspqSpeaBra6ukpafBr66np6h5JlVTQVpdQ2RmaGdqalgnUz5YXURmZ2dpaGZZViVBVVdCZWppZmhoREJEGkRJeqOioqCkoF5bWkhJiq+Zn56cnaBjYF1MlUmrlZman56fRkdCgLa1Uaetq7Cyt2traq2hnbR0npqgpKZua2ysp6K5oneYm6CjbWtsqaekuKajeJaanG5tbaynqL2npZ56mZ9tb26sqKfArKijpHygbm9vraiowLGspqmpfSpXWVVDX0doZ2xrbGpbK1NVRF1KaWppbGtoWlkoUkRcRWhqa2trbVhYVCVCWEVla2prbWtJRElEHEp5o6GioqKjZ2NeXk5Mq5mZnKCgoU1LS0mAuFmprLGvsrJubW5sq6SydpudoKanbm9ucqumtaR6m5yfo29zcHCsp7qooX2Ym51zcXFuqqq6qqahfZ2fcXJyc6qov62ppqaAoG9zcnWtq8GyrKeqq4MuWVpbWklIaWpra2xsXi5WVVhGS2toa25sa19aK1dVSElpa2tub3FgXF0pUUJGaG5tb29vXlxbVyZER2VqbnBsbkpJSkdHIXmgoaKjo6ZQTktKR39ZrKyssbOycG5vbmyntHecoKKkqG1ub3Nxq7eneJqcoaZwc3Jxday2qKR9naCgcnh0c3OsvqyqpoSknnJxdnV4rb6wq6epgaFydHR0dK28s7Cmq6qEMYWHiIiMqaurqaenq48ygoaFiqeprKqrqayOiDKCg4ilqqirrK2tjoiKL4CFoa6ur6yurI2KioYvgp+qqqqsrLCSj46Mii2bq6ytra6vsrKvrqamgNHT2Nzh37a2tLS1tN3Q0tDQ09i1tLS2tLfi3NDMztDUr7S0s7e24tzYzcnLzrO1trW2t+jb19LQzdCyuLe0t7bu39nT1c7Stba2t7i57ePf2djb0DljYmJiYFJVcHFxc3dqOV1hY2BUVnFzdHZ4Z2I2XWBeUFVucXF2dWZpZTVbXlRVbnFzd3RqaGRkM1tTVHFzdHV0Z2hjYl8uUVJwcXZ2dldXU1hWUy5/nJ6foaFVWFhXVVWFZKqrrLKxdnV4eHZ3pLV7n6alqHh4eH16eaa1qX+go6N5eXt6enyntqumgaake3t8fn5+qr2vqqaIqHp8enp+fq69tK2tsYc1Y2NeYl5PaVRvcXFvZzNeW2BfU2dRcm5xcGhmNl5cXVJoVHFyb3JkY2I1W1xRZFNwb3ByZWJgXzFbUWFUcHJydGdlZmJfLlFgUW50dnRUVFZSU1MsY4GWlpeZcG1vbWhmZlWnnJ6ipVZUV1VWVoayY6iqrax0dHd2d3adpLB8nqGnd3l2eHh8n6awpH+io3l6enh8fKGrt6irhaZ5eXh4eHiirbitrayDMl1bXF5fTmJkUWxsbGIyXF1dWk1iZVBub3BnYjNcWVtOZWRRbm9tYmRfMVdYUWRlU2xvb2NhYlsyVk9iY1Ntbm9iZWRfXi5RXGFUcHBwT1FQVE5TJ2FpgY+Rkmpsa2loZGVSjaidn6FuamptaWdxk1WmnJ2hUlRUVVVUhrOwYKKoqXF0cnRzdpSjo6t9oKJ1dnd3dXeXp6WzqIOkdHd3eHV6mauntaqpgC9XXFhYW0lgYmBLaWpeLlpaWFlJY2BgTWttYF4tV1hYTWFfYU1tbWFeXS5UVUxgY2NPbW9eXl5bLFNNXl9hT2tuYF9eWlktTVxgX1Fta0lMTU9QTiNgaXB/iolnZmhjZWFjUouOppyfamppamhkbZNTi6OZoWdoZmRmZnaWkleilJpPUFFQUVSGr6ytXqaocHJ1cnVzkKSinbF7oXJycHNyco6mpqGyqIAqWFdYVFVGYF9dXkhnWylYV1VYRF1eXV5Ka15bK1VTVEdfYF5fSmxbWlcoUFNIXV5dXU5nXVtZWSlQSlxeYl5LaVxdWlhUJ0xZWV1gUWtHSElNTUweXmhudYCEZWVkZWFfYlCIjI+pnWZnY2NhYWqQU4iNpJpjYmVjZGd0kJBTip+XZmVmZGdlfJWTkFeimUxLTk5OU4a0saquXKhtcG9vb2+NpqCen7J9KVZXVFRVRF9eX11eR1wrVlVVVkZeXmBfXUheWyxUU1JIX19hX19JXFtbKVJRR1xfW2BgTFtcWVcqT0paXmBgYEpbXFpYVCdNWF1dYWJPR0hISE1NIF5mbXZ7gGRkZmVdXWNQhYuMkKtlZWZmYWFrjFGIiYymYmVlZGdjdZCRUoWNpmVlZGZoaXyRkpBWjqZkZ2ZkZ2h+mZWUlFqlS0xMUU9RhbWzrrCxXRFCQkNFTFJ5mJOXlZdESouIjIyRs5mbmZmcRJVIhoeMjLWZl5iVmUaRjUaEiImxmpmYlptJlI+OS4SIrpWYmJqcUJmTkJBMh6uXlpqbm1aZlpSRj0mqj5WYmpuAwMC8uLSxTamtsrS7oKSipZ6hm7Nvl5ifoZ+ho6OjoJ65nnCYmJ6dpaSioaSfu6ahcJugn6Sjo5+lpsCqoqV0oZ+lpaOjpaXDqamqqXcgPFZWVVpWOV5hYmRlQBE/QkRMT3mYmpaXm1tDSISEjY2zmpiamJlbRY5IhouNspiZlZiaV0mMjkmFia6YmZWYml1Ok5GOSImqkZObmZhcU5eUkpFJp5KTmZqbP4DAu7eyrk6nrK+xt2Shn6Oinpuyb5eZnKJkn6KipKCftaB0l5ueZqKjoaSlorikn3SZnmaipKGhpKe/paOkdp9po6SgpKWlw6qnqKt8H048VVRWVj1gYmFiYlIePFJUVlc8XV1hYWI/QRBBRExQeZiYmJqYWlhFR4SJi6+YmJiYmVdWR45HhIesmJuYmZhbWEySj0mIqZGVmJuaXFxUlZGQS6eQlJebmT8/gLu3s7BPpqmttbRnZaCioZ2bsG+Xmp6hZGeeoKKenLSecJOam2ZkoqKjop+4pKB2mZ5nZ6GkoJ+jvKampXeeZ2ijpKWlp8KspaSneyNUUEFYW1xCYWRjZmNVJFBBVldcQWNlZWVnV1QiPFJVV0JlY2NlZUFBPhVDSlF5mpqYmZtcWlZGRoqLrJidmpubXFxXTY5JiKuWmpyam19dWVKTkUuokpacmppDRER/uLOwUaqqr7C0amppo6OenLR0mJqepGlqaaGlop2ynnaXmJ5paGygpaaitqSed5idam1ppKWlp7ympaR7omttbaOmpqXBraWoqn0nVFVRQmBcQmVnZGhpWSdSUUVbXkNoaGhpallUKFE/WVhHZWdmamtYVlMkQldYRGVnZ2dnREhBRRpITXmZmpqbnWNdXFhNS4iumZmcn6FiZWFeVJNKqpeXmp6iR0hIR4C3sVeqq66xtGprbGugop2ydZqboKNrbm5qoaShtaN5l5qfbmxwbqOnpbajoHucnm1vbG+lp6a6qaWlfKFxb25vpKaqvq2oqKmALFhYWFdFXkZnaGppaVwrVldWRmFGZmpsamtcWytTU0RfS2hpa2dsXl1YJ1FDXUVoaW1qbFpZWFQjSFtFZmxrbGtISkZGRR5ReZmamZudYmNjYltYS6qZm56goktNTExIf7ZWpqetrbBtbm5ubKSgs3SanKKkbW1wcG+io7Kme5mbnXBwcnBzpai6qKF8naJtcHBucqSruKmkpnyfcnNxcHOkq7yuqKmqgS5cWVpdXkpKampqb21dMFdZWFpMSmlrbm9tYFkuVlhXSEtra2xub19eWitUVkhLbWptbm5dXltYJ1NHSmhtbnBuXmBdWlYmRkpnbG1zcE1NSktNSyJ6mZqcnZxOUU9PTkmAW6eoqq2tcG9ucW5vobF4m5+hpXBwb3BxcqOypXmZnJ1yc3BydHSjs6eifJ6hdnV2c3h3pburpKeAoXR2dHVydqi4rqaprIEwhIOFhYqJqKymqqmrijKBgYKFh6isq6mrrYyIMX2AgoenqamrrKyKiYUxfYCDo6uqq6msiouHhC+BhKGqq6qnq5KOiIeGMIOgp6qsrK+PkoyLiYgvm6qtra+vsrGwrqippH/R1dnf4bW1s7KxtLHf0dDR0dWxs7Oxs7Oz39vPzM3RsrOztrS2tuXa1c/Nz7GztLKztbnr3NnZ0dC1t7S2t7m77+Da2tzQOWRkYWJiYlJUb3F1dGc7ZWBhYWNSVXBzdnhpaDddX2JlVFVvc3R2Z2hkN1xfYVRYb29yc2dnZGA1Xl1UWHJ1dHdraWlkYzJdVVRudHZ1aGtqYWRjLVVYcnR3elZYWVVVWVguf5WXl5pXWldcWVlYhWWlpaiteHd2d3l3dZ6ufZ+go3l7eHh4e3ufrqWAoKR7enl7eXx9oLCop4WigX98e31+gaG4raysjDdiYV9gYV5SaFFsbm5mM19hYF5hUmdTb3J1Zmc0XV5fW1JmUm9xcmZkZThaXV9SaFZvcXNlYmFiNFtaUmZXb3B0ZmdkZWAxW1JjVnFxc2NoZmViXy9UY1dxc3RSU1ZVVFhXKmqAkJKSb21tbmpqbHBXpJmcoFRXWFdbWlqGrGShoKhydXZ2d3l4lKKte56hdnd3eHp3e5mjrKZ+n3d5dnp6fHyaprCop4YvXl1bXFpcS2VfTWlqZDJaWltdXE1kYk5scGVjMlpYWFtPZ2FPbXFhYWAzWVxdUGRjUW1wYWJhXjFYWFBgZlNtbmJiYl5bL1ZPYWRWbW9jY2JfX10vU2FiWXBzTVBSUFFSVSZob4CFimtpbGlnaGdtVYuimptpaGpramppdpFXoJaYUVFUVVZYWoatqGOkpnN2c3R1c3iRoZ2tfp1ydnh3d3d6kqGhsqeDLVpXWFlZVkdgW19KaWEvWVhaWFlIXmFhS2xeXS1VWFlZSWBiYk1tYF9cL1VWVUtjY2BMbl9bW1otVlZMXWFiTmtgYFxaWixUT2BfYlNuXWBfW1lbLE1dYGNWb0tOSk9OUlIgaG16f4hkamhoZWRkbFOJiqWbY2pmZmdnaHaOVYmflmdpZmdnamh9kY1YoZlNTk9TVlhchaypqmCncHNxdXJ3c46gnZyvgCpXVVZWV1VFXV1dXUdeKlZVU1hWRF5cXl9KXFsoU1RUVEZcX11fSlpeWClPUFRIX1tgYUlbWVdZKE5RSlpdX19MXV5cWVgnUUxbXV9eUFtdXVlYVydOWl5gYlRESEtLS09SHmVtdXd/ZWViZWJhX2tOh4eKpF9lYmRlYmF1ilGEip5jaGNlY2ZlfYuLVYmeY2VmZ2NpZ3+QkI5WnktMTk5PUlWGrqipq10SPEFCRUpPWXmLjYyNQUeKioiNkpC1mZiXmkGUSIiHi5CRtpqZmZlDk41FgoeIjrOWlpmZRpCNiUiEiIyxmJiYmFGVj42LR4iJrZmamJhVl5aRkZJKiamRlZmaX5uYlZWSj0qokJSbmoDAv8C9trWyUKursbeTo6SeoJ6em7JvlZmflKOjoqKgoZ23onKcnJSlo6GloqSivaCicaGUo6Who6WkpMKnqqp3Hz5XVVhYWVc9XmFgYz4RQ0JGSlBaeY6Pk5BcQkqGhoiOkbOZm5qaW0WOSYGIioy4mJeZmFxIkIhIhoiLsJaZmZteTpSRjEmIiauWmJqYXFeXlJCRS4qrlZWYmltempWUkZBKpZKWlZo/f769uLezr0+mrbO0Y5ijoqGhm5uzcZebnmWZoqGioqGeuKBzm59qmaKio5+jobulo3SeaZekpKWkpKW/p6WreCFSPFVUW1hYPV9mZGJTIjxUU1dZVz9iYGNhPT4RQ0RLU1l6j5GOjlpaREiDhouNtJmZmZtaVkeLRoWIiq2YmJmbXVpOkYtIhompmJmamF9dUpORkEuHqJWWnJldYF+Wk5GRTKiSk5edQEGAv7u0sLFNqKmvtGdmmaCjoJ6WsHCWnJtoZ5mjpKWgn7WfdJyhZ2eZoaOkpKC7oaN4n2pomaSioqalvqaoqHchT1A8VVhWWT5iYWJkVSBLPVNYWFk9YmRhZFJNHj1OVFZZPmBiYmM9P0AQQ0pPVXmOkI6PWFdWSEODhoysl5uamV9ZV0yMSYWKrJaZl5lbWVhTjYxJh6qSlZyZWlxdXJSRjk2jkZaXmj9CQIC6tLCtTqaqr7RlZmaXpaCbmq9zlZmaaGlnlaGjoJ21n3WYnWhnZ5ihoqOhuaSkd6BnZ2mXpKOkpr2lqKd1JlNSUz9dXVtBZWRlaVUlUU0/WVtbQmVmY2RVVCVMP1haXENlZGVoVFNRIj1SVVlEYmNlZUBAQD4VS09aeZGSkJJgXFxYTUeGi62Zm5yZYV9dWFSOS4mplpeenmFdXlxfk5FOppWYmp1CR0RFgLmysFOpqayxbGpraJmioZuvd5ebnmtpbGuYpaKgs596m55pa2xrmqSkorejonmebWxta5qlpaS8p6eofCdYWFRVQ1tfRmZnZ2ZcKFRTVEVeXkJnZmdmXFgoUlBFWl5GZmpnZ1tZVChNQVpbR2VoaGhXWFVSI0NXVkVkZmpoREZFQ0IaUVl5kJORlGJjX11ZVEiIqZibnp5eYWJhXVuQS6aVl5ueSUhLS0aAsq5YpKunr2ptbW1smZ+ernaamJ5sbm9scJqlo7OhfJmdb3FwbW2bp6O0pKN8nGxwb25snamruaioqX4rWllVWVZFYEhmaGpuYCtXV1ZYRmFJaWdsalxaK1RVVkdgS2lqbG1bXFgpVVFGXktpaWtrW1xZVyhSRlxJaWpsbV1bWlhXI0dYSmptbm5KSUtGSkgdW3mOkpWUZGRkY2JfXk6nk5iboEpMT09NTYCsWaKkqqpubW1tcGuZoax1l5yfcW1wb3JwmqGwo3qcnXFvb3RxcZ2mtKWlfqByc3JxcXOeqbWmqKp/MFxZWVpdXUdJaWpscGExWlpYW1tMTGxsbXFeYS1WWFpZS0xoamxuX11aMFNXWEhNaGttbF9gXVcsWFNKTmprbG5hX15ZWSdXTE5pb21xYV1gXVtYI0pNbGxvc0xNT0tNTE4geo+Sk5RNUE5ST1FTf1yhoqasbXBvb3Fub5itepmbn3BzcXBxc3SZrKJ7mJxydHVycnR6mq6ioH6cdXV0dnZ4ep2ypqipgTOFhYaEiYeMqKioqKiOMoCBgYeJiaWrqaytiowzgH+Bhoqlq6mpq4qHgzF7foKCpaWqp6qLiIKAL32AhaKpqKmqjYyHg4IvgIGhqKusrI+Oi4iFhy+EnKqsrK6QkJCLiouHLpqoqqyxr7CysaynpqN/0NPZ3rG0srO0tLKz3M/O0dKytLWxsbS0tOHZ0NDQsrSysrK1t7jk2tnQ0bK3trOztLW46tvd3dM5ZGVjX2JjY1RTb3FzZzdiYF5hZWFVVnJzdWpqOWBjYGJiVVdxc3RoZmc5W2FiYldYcHF0ZmllYTddYV9UWHJzcmpoamdjNV5gV1pyc3Vpa2tnZGUzYFdZdHd3aGhoZ2VlZC9aW3R2eFRZV1lWW11eL4COj5FXWVpaXV5eYIZknp2gdXp3dnd6e3yTpH6cn3d5eHt4e359l6mjgZ95fHp9en5+g5mpp6SFN2BhX2FeX15NY1BrcWM2X1xdYWBfUWZTcHNoZjVeXF1eX1FlWG5xZGNjM1xaXl1TZFZvcWZlYWE2XF9eVGhXcHJlYmZhXjRcXVRpV3BxZWdlZGNjMVlVY1xydmdmZWVkY2AuWmZddXhUUlZVVlRbXSxxgIeKamxqa2xra212V5yTllRWVVdaXmBehqNjnZ90d3l2d3h8eZCap36ddXZ3enl1en+RnKmkgzFdXFxbXVtbSWJiT2tkMVtaXFtdXU1lZU9wZGEyWVtaWVxOYWRPbmFgYC5XXVpbTWRiUm1hX2BdL1lXWVBkZFRwZGJfYl8uVlpTYWRWb2NgYl9gXi9aUmJmW3NgY2FhX11eLldjZVp1TkxQUFNYVVkmcHiAiGdqaWpqaWloc1OFm5Rlamtoa2ttbH6LWJ6TUFNTUlZUXWCFpKRioHR1dnV1dXV7j5qaqHstWltaWVpVWEheX15MXy1XWFdZWFdHYWFkTl1fLFVXWFhZSmFhYU5eXV4rVlZZVkxgYWJOYV5dWy5XVlRMYGJgUWBfXV5cKlJWUF9jY1RdXl1cXFkrV1NeXmVZXl1eW1xbWipSX2RkW0hLS0tOUFVTIW51d4BmaGhla2dnZnRRgoObZWZoZ2lqZ2d7h1SEnGRnaGhmZ21sfouKVp1NUVJQVVVZYYampqNeFEBFRkhOVV5neYeJh0VMiYuIjpGRkbacnpxHlU2IhYqMkJG2nZ2fSZSQTYKIi4yStJ2cnEuSkIpNhIqKjbOanJxSlpSQilCFioyzm5ybW5yZkpCPUIeLrZicnWCbm5aUko9Oh6uWnKBsnJiak5WRkk6olZiZf8HAv8C6uLWwUa6ytY2lpqWkqaKioLh0oKOOp6enpKemo6G7qXejj6mppaemp6ilwquueB47VldVWVlZVzxcXl4+EUFARUtTWWV5h4qJWkRKh4aLjpGQtJqZlltHkEeAhY6OkbOXm5lZSI+KRoKFi4yzmJaaXk+Rj4lKhYeMrZqZl11Vl5SMjEuHi6uXnZpeYJiVkZKPTIiol5WaXGeZmZWSko9LppOVlz5/u76+uba0rU6qqrBhjqOioKKfm5yzc5yeYo+lo6Kio6Kft6R0omGPo6OipaSmobypqXcgUDtYVlpZWFg7Xl9iUyA7U1JYW1hXPl9gYz8/EkFFTVJbY3iGiIZcVkRGg4WKkJGxmpqaW1dJikqEiYuOspeYmV5aT46MSIiIi6+ZmJhdX1WTj41Lh4irmZqaXF1hlpGPkEyJp5WZnVtcZpmUkpKQTaWVlpc/RH+/u7q4sq5TqKuwY2iOoqGioZycrnWZnWNnjqShpKain7Wlc55laJGjpaSmpaK5qKt4IVBQOlZZWVpZPGBeYlUgTT5UWFlZWUBjY2NSUR89T1dXWFg+X2JgPz4/E0RLUFdheoiHiFlZU0dHhISJjrCbmpheXVpOi0qHiIuumZqYX11bVo+OTIKJqpucm1xdX16Vj49OiKiUmZthXV9ol5KSkEyllJWaQEFAf7y2s7GtUKWsrGNnZY+lo6KdnLBzmaBlaGeOo6Skop60pHaeZmpmkKOlo6SjuaaoeiBQS008WldZVz9hXl5SIk5NO1haVVY+YmRhU1MfSz1VWFdWPmFgZFBQTR8+UFNVWj5hXmE9QD4/E0dQV2F5hoeHXltYV05IgYqJq5qYnF1fWlhTikiFiKqZm5hcW11aXpCOTIaklZiaX15cWmaTj45LopOVlD9BREOAtrKvrVCkp6tmZmhmkKKjn5qtcpecZGllZo6hoqOer6N2n2RqameOo6Oioreop3gkUlRSTz9cWlpAYGFkViZPUVBCW1hcQmRlZlZWJVJOQVlZWkNjaGVWVlIkTD9XWVpDZmNnU1VSTSE/U1dZRmNmY0FCQEJDFk9bYXmKiopgYF1bWFNJhomrmZicX19hXVtdjUyIpZWYnWFeX19dZpSRS6GUlphFRkVJSX+yrqtWo6aoZWxraGmQo56cr3SYnmlraWtqkqWhoLCkd55na21qa4+lpqazqKZ6KlZXUlRUQlxcRGJoZVsnVFVSVERbXUVlaWdYWSdUUlVFX15GZ2lmV1hYKFBSR1teR2ZoaVlXV1ImTkRZW0llZ2hYWldWUyRFWFtIaGxpRUhIR0VJHVlieYmLimFgY2JeXFxMiqWWl55hZGFkXmBmkE2hlJaYR0lHTE1NgK6rVp+lpWlrbmtsa5GgnKt2nJ5sa3Bubm2SpKKwpHyabW9tbW1wlKSlsaWofC1ZWVpVV1lDXkZnZ2lcK1hXWFlYR1xJaGlqXFstV1NYWEpgSGdoa19dXCtVVVZHXkxnamxaW1dZLFNTRV9MaGlqXVtaW1goUkpdTGlra15cW1lXVyNKW0xpb29GSktNSk1NIGF5iYmKZGRpZWRhXmdMn5KXmUpLTU5QUVF/qlmenqRqbW5wcXBukJ2leJuda25vbW1vdpSeqaB8nG9ycXBzcnaUo66jpIAxXVxcWV1aWktLaGluZC9bW1paW19MS2Zqa2FgMFpZWllbS05obG1gXlwvU1hZXU1QaWptX15dWixVWllKTWtrbV9dYFxZK1dXTlBta21fX19cXlsnVk9PbW9uYV9hYVxZWiRRU25xdU1MT1BQUVNSI3mJjItPUlFSUlRUVYBcmZqdbHFvb21yc3SPoXqYm3BxcnBwc3R4lKOffJt0eHJxcHNze5Sln6F/M4aCg4OEh4iKo6uqqo0ygoF/goWFh6OpqKuLhTJ/eoGCh4ejq6mqi4eEMHp9gYOGpKiqqYqJhIEweX6AgaOmp6eMiYSFfzF/goOeqaurkI2Kh4KCMoCDn6isrY+Lj4mGhIYwgpuoqq6Qjo+MiImKhTCbqKyurrGsr6+pqaajgM/V2LOzs6+ws7O0s9vQ09S0tLOysrS1trTd4NPUtLW0sbK0s7i35eDfzjVjYmNfY2FgY1BRb29oOWNgYmJhYWJUVXByamc6YmBhX2FiUlZxcGtnaTlfX2FgYlVadHRnaGRlOV9iYGJXW3BzZ2hpZV81XGBhV11ydWlqaWlnYjZfYV1ddXpnaGxoaGZmM2BeX3Z7amhpamhlaGYxYWN6fVFVV1pbXGBhZjB/iYpVW1pcXmBgZGiFZZeXdXl8eXp4fH+Aj6F/nHR3eHx1enx+ho+jooMvYWBeW19eYV5KZU1tZThfYF1gX2BdT2VQbmZlNl1cXmBfX1JlUW9kZWQzXF9eYF9QY1VvZGZkYTVdXl1eVmZWcGVnYWJhNFtfXVhqWnFlZWNlZF80XF5Xa2ByZ2RlZ2VkYzJfX2lgdWZkY2ZkZ2NkLmJsZHxNVVRTWFlaYWUqdoCGanBtcGxtbW50fVeVkFJTV1dYXl9kaIafZZZzd3d1d3d4fYCPl51/LV9cWllbXVxbR2FgS2MxXlxaXVpbW0xjZFBhYjJYWV5bW1xLZWVOZmBhMlhaXV1dTWVjUWBfYV8wVlhaXFBiY1NiY2JgXi9ZWltTZGdWYWFiY2JfMVxYVmVoWWFhZGFgYmIuXFdnaWFgYWRlYWFgYC1faWtkSk9PU1RXWltiJ3V5gGhpamtsbW1rb3tUgJVnbGtpaWtub3J+hlaVS1FVU1ZYX2Nnhp2dYRNEQkdITVRcZ2x4gYBGSouLio2SkZGTtp2dRpVJh4eJi5GPk7acnkmRkk2Fh4uKjZO0nJ1Mk4+NTIaGiI6UtJuZVZaWjI1Kg4mMjrabmlialpGMjUyGiI6wmZpimZmWkY+NTYaNrpica5qXl5STjo9NiquamnKenJyZmpaVk0yqlZd/wMLAw8G7ubS1VbS3h6akp6SopaGjn71zpYiopKWjo6Wko6HArHocOlJVVldWVVdWPF1gPA8+QkRIU1pia3qAgFlCRoOEiI6Pkoy2mZxZQ5BGgoOLj5CSs5ucWkmMiUeBh4uOkbGZmlxMj42ISYWEhYy0mptfV5aSjodKhoaLr5qaWl2bl5OPjEyEiq6Wl1xmmJaWkZKMS4WplZlacZeYmZOUko5MpI+WP4C/vb6+ubeyrkyqsmGIpKKko6Sgnpy4dJ5liKKko6OjpKGduql2IEw7WFZYWVdZVTpeYFIfPFNVVVlZXFk7YGM7PxFBREhPW2NqeYGBWFhCSIGFiI2SkLKZmllZRoxHg4eLj5CymJpeXEuNi0iBiImMspeYXF9Wko6LSYSJja6Zm1tcXZOPjY9Mh4mrmZxcXWaYk5CPjkqIqpSXWVxxmpeUkZGQTKWSlT1Af729u7m1sq9Qq7FjZIiloaKko5yatnKcYmeKoaChoaOgnrupeR9OTjtWWFhXWVY+YV9RIEs8U1ZZV1lZQGBlUk8gPlJTVVhWWD9iYD8+PhJFSlBXX2p5goJaV1ZGR4KHiY6RspqaXFtWS4tJgYaKjrKbl15fWlORjEqFh4uvm5ldXl1fkY+NSYeJqpiaXV5capSTkI9OiaiXmFpdXXCZl5SPkFCjj5Q/QkJ/ub24tLOsUqeuY2hihqSjoqCcmrR2n2dnaoqko6Wjop+5qnohT09PPFhZWVlWP15gVCFPTDxYW1dZWj1iY1NOIE09VFZcWFo/ZGNRT08fPlFTVVpZP2FhPj1BPRFIUFdibHqCgF1ZWVNMR4OEiI6vmZpcXlxYVYxJhYeMrpiXXltcWlyMi0uHiKmYnF1dW15nj42OToillJZbX15ab5aTjpJPoZOTPEFCRoC6uLavrFKqrGVoaGWHoaCgn5i0dZtnamdqiKOipZ6gtqZ6H1BPUU48WFZWVT5dX1IfTk5NPVlXVVc+YWFRUSBOSzxUV1haP2FgUVNMH0g+VFZXWUFjYlFPTU0eQFJUUldCYGM7Pj9BPxFPVl5qen6CXF1bV1VTSIODiaualltaXVlYWotJhIanlZlfXVpcWmWPjEuFoZSVVl1dXF1vlI+NTJ+Skj5BREJFf7KvralTpadjZ2ZoZImhn5yYrnSbY2lnaGaHoaGfm7SmeCNSU1FSUz9ZV1dAYmFXJVFRUVFAWVheQ2ZlVlYjUlFQQFlaWERlZlZVVCRMTkJXW1hGZmVYVVJSIktFVVhcRGVmVlVUUFEjQVRYWkdkZz5CQkJFQRdYYGt5g4NgXWBdWldcSYSHpZeaXl5fX11aZYtLhJ+SmF1gXl1cXG6RjEyfkpJERkZHR02AsKymVaalZ2xqa2htiqGcma53m2hsamtsbYmjoZuwpXcmVVZUVVRXP1pbRWRmXCdUV1JRUkNdW0Voa1pZJlNTUldEXFxIZWpZWVgoUlJQRF1aSWdqWlhYVShQUkVaXkhpaFtXWFRUJU9GWVtLaWhWWlpYVVMkSVlcUGpuREdHSUlFTBpga3mCgmJhYGJfXF5mS4Ohk5hdZGNiYGFfb4tLm5GURkhKS0lQT3+mpVeepWlta29sbm+Lmpamd5ptcXBvbnFwjqCcrKN+LFhYVlhYWVhFXkZlZ10qWFdXWFlXRVxIaWpeWytVVlZYV0ZfSWxrWlpaK1RTV1hIYEtoaV1cWlorVVJXSl9NaWlcXF5XVStWVEhcUmdpXFxcWllVKFRPXFNsbVlbW1tcV1glUV1SbnRIR0pKTExPUx5seYGEX2NjY2VjY2JwTJeLkEtNTUxQUlNZgKBYm5tqbW9vbm9ydYqVonqWbm9wbm1wcXmLmKSeeypbWVxbWlxbXEZGaGtdL1xZV1lbXVtLTmlpX18vWFhaXlxbTE5rbWBeYC5ZWVtaXU5Lbm1eXFpcMVRZWl1OTmltXmBdXVgsVllZTVNqbV9gYGFeWS1ZW1RSb29eYF9hX15dKlpSV3J0XV9gYGBeXF0mW1x0eEdMUU9SUFRaXiR6goRKUVBTU1ZZWl9/XpKTcHB0cXByc3Z/iZt5jm9wcXNyc3V8foueln8vgoOCfISDg4eFoqepjDCBgXuAhISGhqOprIqGMHl7f4KEhYSiqKiGhYMxe3yAgIeDpKephYZ/fjB5foGAhZ+nqImFh4CAMHl8gYOgqKaKioeFgnsvfoCCoaipj4uJiISDgzB/hJynqo2Mi4qFg4WEL4Gcp6uLjIqMjYuJh4UvmqirqrOvra2sqqinoX/R17WysrCxsbGxsrDeztWzs7Gyr6+wtLWz5N3OMVxfXV5fXV9fXElNa2U0YV5dXlxeX1xQVG9kZTNdXVxdX19dUFJwZWRjM1tcXF9hX1FSbmRkY2A0XFxcX2FUV25lZGViZDVYXl9fVlhwY2VlZmJbMlldX1ldcWRmZmdjYmEyX2FbXnZjZGNnZGZjZy9jYmF7X2NmZmhnY2RnLGhqf0tVVFhVWllhZG0uf4hPVVZXWFtiZGZvh2OJcnd3d3V4eH+Dh42SgC1aWlxbXFxcW1dHX0lhMFpcXlteWltaSmVOYmEvWVtbXFtaW0xhTmRfYDFZWVpZXFlPZFBgYWBfMFlbWlxcUGVVYWBgYF8vWVdeW1FiV2JlYWBgYS9bXF1XZllfYWFiYV1eMFteWWZhY2BeYmFiYmMvYGBsY1xhYl9jYWFiZCtob2pITU5RU1haWmRsKHeAZWppampsbnFzfH1UiExQVFVYWF9iaXGGjWARP0FFSEtSW2ZscnmAQkiKiYuPkZCQkpS5mUaUTIaFiIqNi5GStp9Iko5Kg4eHi4+QkLaZSpKOik2EhomJkJC1m1GVkYyMToSHiZGTs5dYl5WSjo1NhIaKj7ObYJmYlZKSiU6EiYyynGuVmJeWkI6NTYiLr5txnZyam5aTlI9Liq2YeJ6cnJqcmJaVj0qwmn/BwsK/vb68trm7VbaHp6eko6Sjo6Kin8F4HDlXU1NXV1VaVlQ7XDoPP0FCSVJZYmtxeoBZQEaGhYqJj4+OkLWaWEKPRIKDiIqMkZC2l1pHjYlHg4OJi42Os5tZTZCOikiDhomPjLGYW1aUkI2OR4SFiY20mFtdmJKQj4pMhYiJsZpaZpiYlI6Qi0uGiKyYWHCYl5aUlJGOS4ask1l3m5eXmJOSko9NqpU+f8G+vr++uLW1s1SyY4emo6GhpKCjnJ68dB9QOVNUV1dXV1RUOV9RHTtSUVZZWVZWVjxiOz0QQENIT1lga3N5f1hWQUWDiIeLjo+QsZpaVkiKR4GGioqQj7OYW1lNjYhIg4WJjI6xlltcVZGNiUiDhYiKsZlcW16Wk4+JS4aIjLCZXF1mmJOPkIpNh4asl1hacZialo+QjUyDqJRbW3edl5mVlJCLTamWPT6Avr28u7u1sbRSsGVoiaWjo6KkoJ6evXUdT005U1lXW1dWVTxgUx9LO1NVW1dZWFc9YU9QHzxPVFVZV1dYQmE7Pj8RQkhQVmJqcnmCWVVTR0eCh4mJjY2zmltaWkyLRoGGiYyQs5ZbYFpTjIpLgYeIjbGbXF5bW5CRjE2Eh4usmF5dXmeUkouNTYSJrZdYXFtxmZSRko9NhqiWWF1aeZqXlJCQjk+olT1BQX++ury5t7CyVLFmY2SHpKGho6Gdn7l2H01NTDpZV1dbV1VAYFEgSkw6VVZYV1lWPmBUUCBJOlRVWVhWWkFkUU9NHjxSVFZYWFg/ZDo8PD0QSU1WYWtweoBcV1dUSkeDhYmNkLCaW1xaV1WHSIGDioqxmGBeX1pajYdMhoWKqZxaXFxeZZKOjU2HiKmZW11eXHGVkZKPTYWnlltbXlt4m5eTkY9Op5VAQUJBgLq6trKvsVGqZ2dlaIejoqOenZq3eB5PTk1NOVhYVldXO2BTI05OSztXWFdWWz9jU1EgTEw9V1ZYWVs/YFBRUSBJPlNVWFhXPWBSUFBPHj1RU1dbWEJhPEA/Pz8STlVgaHF6gFlbWVhXUkmBg4iMrJdaW2BaWFuISoOIjKeWXWBbXVtkjotKhIermFhdW1tebZKQjEuHoZRXXF1cXnaSkZCNTqSTQkBDRUV/uLOvrKxSqGVoZ2dniKGhoJqcsnUfUE9OTU04VVhVVz9fUx9PTEtOPFhWV1g9YVNTIE5LSz1YVVVYP2JSUE8fSkk7VVVVV0FiT1FPTB5HPVNSWVdBYFNRUk9LHUBRU1VZRWM7Pj4/QEERVV5ob3mBWVhcWFlUWkaChIejmFtcW1xbWGKFSIGDopJZXFlbXVptiYtKg6CRWltbXV9edZCNjE6dkUFBRENFR3+vqqipVqZkaGplZ2iHn5yZma92IVBSUFFSUDxWV1lAY1YkUFBSVFI+WFhbRWdWVSRRUFBRQFlXWkJkVVVUIk1OUUBZV1hHYlRWUlEiTk1BVllcRmRUV1RRUCFNQ1VYW0lmU1ZTU1JPIEJUWFtLZj9AQ0NFR0QUX2ZueoBdXl9eXVxZZUeChp+TXF1dXVxeW2uHSYCbkF5fXF9fYF50iolOm45DR0RGSUxQf6mmo1ShZ21oamtpboqamJeteSZUVlRSVFNUP1dYRGNcJ1ZSU1RWVUJbXURnV1goU1JSVFVDXV1HZlhXWCVQUVVVRVtbR2VYWFZUJ1BRU0RdXUhnWFlXV1clTk5KWV5Ma1lYWVdWVCZQSFpdTmpVWllZVlZUI09cXlNvQkRERkhLS1EbaG96gV5gYGFhX11ha0t/l41cYWNjYGNjZXWATZmMSUpKSE1QVVZ/nZ9amWlsaWpwbG91ipOUonYnV1ZZWVlVVVdAXUNmXSxYVlZYWldXRWFJZlxdK1dXVlVaWEhfSWhbXForVlZWV1ZJX0tpW1xbWCtTVVhXSV9Na1peXFpWK1ZWV05jT2pcW1tcWVgsVVdMYlVrXVxZWlpbWyZXU2JWb19aXltcW1pdJVZlW3RESEpLUE9PVlwicHmBYGNlZWdnZmlqdk+Qg0ZKTk9QU1dZYoCYWJFpbnBubnB0dnqJjJt4J1ZWV1VVU1dXUkBDZlopWlZXVlNZWldGSGhaWilVVFVXVlVWR0hqWVtbLFRVVlZZVkdNaVxdWlcqVFVVV1ZKTGlcXVtYWStTVllaTk1pWl1WW1lWKllUV05Ra1pbWltaWVgmWFlSVXFdXFxbXVxaXyZcWFt1VltaW1xbW19gH15geUJHSUtLUVFZXWQheIJETEtNTlNWXGBngFuFa25ubW9xb3d6gYmLei6BgYCBgIGDg4KEoKWHMH5+e4B+goKBhqamiIUxfHh+gIGCg4Gip4mEgS91eH1+g4OCoKeGgYF+LXV6fX+BgaGmiYiEgX0xeHt7foOfpomJhoN/fjF3enyEo6WLiYiEg4N/LnqBgZ+pjouHiIaDgYEvfoGdqYiLjImJiIODgyyAmqmMi42JiouIiIWGMZyrqqutq66tqaulp6R/1a+ysq6ssK+ysrS05MwsWVtXWlhcWllVV0dGXzBaW1daWlpZXFpNTGFeL1lYWVpaWl1ZS05fXmEsVldWW1pYWUxQYWBfXTBZWFtaW1xQUmFiY19fL1RcXFtcUlRgX19fX14tV1lbXldaXmBhXV5gXi9dYGJYYV5hYF9hY19jLmBiX2JcXWFhYGFlY2QrY2lqWmFjYGRkZGVpcSp2d0lNT05VV1leZm56Kn9KUFFQVlhdYWdwf4dgET5AREZLVFtja3BxekFMjImHjI+PjpCUk7dDk0uGhYqNjY2RkZK4SJGPSoWFiYqOkZGQt0iRkYxJhIaJjZCNjrNRlpGQjkyFhYiNkZKzWpeUkZCNSoWGi42StGCWmJSOjYtKfoiNj7RrlpWYkpONik2GiouycJ6amZuYkpCLS4uMtHeanZiYnJeSkZBMjbN4nJqZmJqbmJaWlFC1f8DAwMDCvsC7vbzAWRo2VVNUWFVSVFNUVDk5DjxAQklQV2BocHJ5WUFFh4aLio2KjI6QtVZCjkOCiIaLjoyNj7NXSI+NRIGEh4yNj5C0XUyPjYhFgYKKjI2PsVpUlJCMi0mDhoiNj7NaXJeSkIyJSICGiYyzXGiXmJOPjIpIg4mKrlZwl5WVlJCNh0qIiK5Xd5iYlZaTjpCPTIivWHiXnJiXl5KTkZFNrz9/v7+9vb+9ure6uFMaTDhSVFdYV1ZWVVQ8Txs5UFJUVlZYWFZXOzs5Dj5ASFBXYWpxcXpaVEFFgoWHipCNj5GzWVRDi0OBhIqMjZCOs11aSY+KRoKFh46Oj7NZW1SQjYtJhYeIj5CzWltckpGOi0uDiYeOsVpbZpaSkI2LSYWIia1WXG6ZlZKSjo1Lh4iqW111lZiYlY+Pjk6Iq1hZdpuamJWXlo+RTa4/QH/Av7u9u7m3trhXHExKOlVUWVZXVVRVPE8eSzlRVFhWVldXWDxNTR06TVFXVVdWVlc9OTw6EERITlhgaXFxeVZTU0VEhYaHi46PkLReWVZMi0aDhoqMkI+yXF5bUoqLSIWHh4yQrlxfW1yQj4pJhIWIirFeW1tolJGOiUyChYqvWlxcb5iVko+OToOKrFpbXnWVl5SQkYxNiKpbXFp4l5ialZWRklGvP0A/gL28ubu2tba3Vh5NTkw4U1hZWllUVD5RIUpLO1VYV1pYWVc/UE8eSTtSVFhYVFRWPk5MSh06U1RVWVpUVz85PDw+EUlPVV9pb3F5XVtWU0pHgoSJi4+Rrl1eWldSi0eBh4qNkLBcW1pZW4yNSIKFiI2wXFpdW2WTjolMhYaKqlhdWlxxlJKMj02KiKlcXF9bd5mTkZKNUIqnXF5cW3iYmJSPkZBTqT9CQEKAubi5t7O0tFcfTU9QTTdVV1dXWFc9Uh9NTk06VVVaWlhaPlJRHkxKOVZXV1ZaVz5TUE8gSDxTUldYWFk/UE1OSx09UFFVWFlZQjw8PEBAEU9UYGhxcXlZXVhXVFJGgYeFjZCuWlpaWVlbiUaBg4iIrVpbXVxaYoyHS4GKiqpZWltaXHCPjYxLhYinXFxeXFx4ko6PjFCHp1teXF5cd5eWk4+OT6c9QkRDRoC2t7OvsK9VH09NT01POlRYU1NXPVQeTUxMTz1UV1hYWEBTUx5NTEw7VlVXWlk/UFFQHktMPVVYWFdbQVJQUE8dSD9TV1dXW0NTVFBMTB1BUVRUW1lGOz8+Pz5DElFdZnFyelpaWFpVVFdEfoOFjKpbW1lbWlZhhUqBhYqmWFtZXFxaa4mMTIOHoFpcXlpdXnaPjopPh6BcW11eXV54kZCLkFCiQUBCRkdJf7SvqautUh5OTkpOTk04VlRWVj1TIU1PS01OO1dUV1c/UlAfTExMTTpVVldYP1JSTx5LSUo9VllXWUJTU1BOHUtJP1NaVFdDUVFPTk4dSUBUWFlYRlFTUE5NTBxCUlRZWUo8PD0+QUNHEF5lbXF5W1paWVtUVmJHfICEnldZWltdWVtrhEeBgpxbW1xcWl5ccYaDS4CdXF9bXFxeYHWKiYhNnj9CRERGSEt/qKajplIiUlFQUlNRUjtWV1c/VSFSTlBOUlA/WlpbQ1dWJUxOT1JQP1hXW0NWVlAhUE5QT0JYWlxCVlRSUCFLTE5CWVVYR1VUVFNTIk1NRFldWElUVlFTU08gS0dYWV9MVlVTUlJRUR9HWV5fUT1AQUJDRkpNFWZucHlaXl1cXVlaXGtIeX+YXF5fXWFgXl90gUp8ll1cX15hX2NldYWFTZhERUZJSExQV4Cgnp9XJFdTU1VWUVRUO1pZQVkmU1JSU1ZTVUNbXUdYWSZWT1FUVVRAXVtHV1lYJlFUVVNURFtbSFhXVVUkUFRUVEdaWUdYWlhZVyVTUVRIXl9MWFpYWVhZJlJSSl5hUVZYWlpXV1klUk9eYldYWFlaWFdZWSRWY2VZPUNGRkhMTlFaGnBweV5iYWBfZGRjZ3RMeI5dY2FiYmVmZ2x2fkuPQkhISkxQVllff5iaWSNSVVRQVFNTVFA7WkBYJlRUUlNWU1FVQF1GWFclU1FTVFRUVURcR1dXWSZQUlFRVFZEXUVZV1VWJFBQU1RTRV9JVVhXVFMmUVJRVEleSlhYWFZVVCdSUlVNYE9VV1tXV1ZWJVNXTWNWVVpXV1hXV1ciWFZlWVRWV1lXV1pcYB9caGI/RURGSUtPU1thG3J5YGFhYGVjZmhrc3ZLgENFSUlLT1RcYWeAiFkgU1RSVFZUUVRPTT08WSNSUFBUVFJSUlE/Q1ZWJU5QU1BTUVVTQURXVVUlT1FQUVJUVERGV1ZWUyVQUVBUU1VESFhYVlVVJVJUUlFWSUtYV1dWVFUkTlNWV01OVlRYVVZVUyNTWFhQVFVUV1hXVlVWIltbV1xRVlRXWFlXW14gXWJiU1ZWVVlZWlxhaSJtcj5DQkZITVBSXWR0G3g/R0dIS1BSWWBld4BVK4J+fX1/gX6Cf4J/oIUtfHt5foF/fn+BgqCEgy14d3t6fYGAg4GihYF+LnZ5eX6Agn6CoYSCfXwudXt7foF/hKCIg4J/ei92fH2AgoCjhYWGgnx7L3h8f3+CooiDhIJ/fn4vc3l8f6KIh4iKg4GAfix6fIShh4iHhYeFg3+AMXyAnoWJhoWFh4iBhIAxf5+Hi4qJh4qJhomHhTOfpqyoqaiqra2opqaqfw==";
  // ==TIPP-BEGIN== Chart → genau eine Action. q wie bei findSpot, zusätzlich optional:
  //   open (Größe des Opens in BB), raise (Größe der letzten Erhöhung in BB), callers (Zahl der Caller),
  //   rp (ICM-Risikoprämie in Prozentpunkten), bf (Wert 1 Start-Bounty in Start-Stacks, Standard 0,25).
  // Ergebnis: { text, act, to } – gezeigt wird nur text.
  const FACING_JAM = new Set(["vs_jam", "call_rejam", "open_call_jam", "two_allin"]);
  const RESPONSE = new Set(["vs_3bet", "vs_squeeze", "call_rejam", "open_call_jam"]);
  // Name einer Chart-Aktion → fold | check | limp | call | callif | raise | allin. null = Name unbekannt, "off" = Bedingung nicht erfüllt.
  function stepOf(name, line, sp, S, q) {
    q = q || {};
    let l = String(name).trim().toLowerCase().replace(/\s+/g, " ");
    const cl = sp ? sp.line : line, bp = q.bp ?? 1, open = q.open ?? 2;
    if (/^cal$/.test(l)) l = "call";
    // --- Bedingungen im Namen
    const bpc = l.match(/if bpwr (.*)$/);
    if (bpc) { const t = bpc[1].replace(/,/g, "."); const ok = [...t.matchAll(/([<>])\s*(\d+(?:\.\d+)?)/g)].some(m => m[1] === "<" ? bp < +m[2] : bp > +m[2]) || /(\d+(?:\.\d+)?) or bigger/.test(t) && bp >= parseFloat(t); if (!ok) return "off"; l = l.replace(/\s*if bpwr.*$/, ""); }
    const th0 = l.match(/^(?:(rejam|push|jam|all in)\s*)?<\s*(\d+)$/); if (th0) { if (S != null && S >= +th0[2]) return "off"; l = th0[1] || "15bb"; }
    if (/soft|fish|opponents weak|weak blinds|^potential|^marginal|next natural/.test(l) && !/^call\/fold/.test(l)) return line === "bb_vs_limp" ? "check" : "off"; // marginal = Fold
    const cov = l.match(/(?:if|when) (?:we cover )?\w+(?: is covered)?, else r\/f/); if (cov && /cover/.test(l)) return q.cov === "covering" ? "call" : "fold";
    if (!RESPONSE.has(line) && line !== "rfi") {                                   // „Call 2x“, „Call vs 2.5x“: gilt nur bis zu dieser Open-Größe
      const sz = l.match(/^call (?:vs )?(?:raise )?\(?<?\s*(\d(?:\.\d+)?)x/); if (sz && open > +sz[1] + .15) return "off";
      if (/^(call )?vs minraise$/.test(l)) return open <= 2.2 ? "call" : "off";
      const two = !/^[345]b/.test(l) && l.match(/(call|flatcall|shove|reshove|all in) vs (?:minraise|openraise)/); if (two) return /call/.test(two[1]) ? "call" : "allin";
    }
    // --- Stufen „30bb“, „<15bb“: Rejam- bzw. Call-Tiefe
    if (/^<?\s*\d+(\s*[-=]\s*\d+)?\s*bbs?\+?$/.test(l)) return ["call_rejam", "vs_jam", "two_allin", "open_call_jam"].includes(cl) ? "call" : "allin";
    if (/legende im viewer leer/.test(l)) return cl === "vs_jam" ? "call" : "allin";
    const thr = l.match(/(?:jam|rejam|all in|shove)\s*<\s*(\d+)/);
    const n = l.replace(/\d+(\.\d+)?\s*(-\s*\d+(\.\d+)?\s*)?bb+s?\b/g, "").replace(/^gto /, "").trim(); // Größen raus, sonst wird aus „13bb“ ein „3b“
    if (RESPONSE.has(line)) {
      const jam = FACING_JAM.has(line);
      if (cl !== "rfi" && cl !== "hu") { if (/^fold|^r\/f/.test(n)) return "fold"; if (jam) return "call"; if (/^call/.test(n)) return "call"; if (/jam|all[ -]in/.test(n)) return "allin"; return /4b/.test(n) ? "raise" : /call/.test(n) ? "call" : null; }
      if (/^(sb )?limp/.test(n)) return "fold";                                    // Hand hätte gelimpt, nicht geöffnet
      if (/^(r|min|raise|openraise|minraise|3x raise|2\.5x raise)\s*\/\s*(f|fold)\b/.test(n) || /^fold (vs|to)/.test(n) || /^openraise$/.test(n)) return "fold";
      if (jam) {
        if (/^(r\/c|minraise\/call|raise \/ jam or call|raise to .*call)/.test(n) || /call ?(vs )?(all[ -]in|jam|rejam|reshove)|callrejam|call or jam|(3b|4b|3bet) or (jam|4b)\b.*|4bet or call|^all[ -]in or/.test(n)) return "call";
        if (/^(open ?)?(jam|shove|push)$|^all[ -]in$|^openshove/.test(n)) return "call";
        return /4b(et)? ?(all|jam)|all[ -]in \(?vs/.test(n) ? "callif" : "fold";
      }
      if (/^all[ -]in or call|call 3b or|call or jam|jam or call|^r\/c/.test(n)) return "call";
      if (/^all[ -]in or non|4b(et)? ?(all|jam)|all[ -]in \(?vs|^(open ?)?(jam|shove|push)$|^all[ -]in$|^openshove/.test(n)) return "allin";
      if (/^call (vs )?(non ai )?3b|^call non ai|\/ ?call (vs )?(<?\dx )?3 ?b|\/call vs blinds|call 3x|call in$/.test(n)) return "call";
      if (/call (vs )?(all[ -]in|rejam|reshove)|callrejam/.test(n)) return "allin"; // würde ein Rejam callen → gegen eine kleine 3-Bet selbst all-in
      return /4b/.test(n) ? "raise" : "fold";
    }
    if (line === "rfi" || line === "hu" && sp && sp.facing === "first") {
      if (/^limp/.test(n)) return "limp";
      if (/^(open ?)?(jam|jamif|shove|push)\b(?! vs)|^openshove|^all[ -]in$/.test(n)) return "allin";
      if (/^jam vs non/.test(n)) return "raise";
      if (/^fold$/.test(n)) return "fold";
      return /^(r\/|min|raise|open|3x|2\.5x|call|fold|4b|non ai|all[ -]in)/.test(n) ? "raise" : null;
    }
    if (line === "bb_vs_limp" || line === "hu" && sp && sp.facing === "limp") {
      if (/check/.test(n)) return "check";
      if (/^all[ -]in$|^(jam|shove)/.test(n)) return "allin";
      return /^\d|raise|iso|bluff|all[ -]in vs/.test(n) ? "raise" : null;
    }
    // --- vor mir wurde geöffnet, gejammt oder 3-gebettet: es zählt der Anfang des Namens
    if (FACING_JAM.has(line)) return /^fold/.test(n) ? "fold" : /^(rejam|reshove|re-?jam)/.test(n) ? (q.hero === -2 ? "call" : "allin") : "call";
    if (/better defends|^passive defend/.test(n)) return "call";
    if (thr) { if (S != null && S < +thr[1]) return "allin"; return /^(3b|4b|squeeze)/.test(l) ? "raise" : /^(flat|call)/.test(l) ? "call" : "off"; }
    if (/^<.*jam/.test(l)) return S != null && S < parseFloat(l.slice(1)) ? "allin" : "call";
    if (/^(cold ?call|call|flat|defend|overcall)/.test(n)) return "call";
    if (/^(3b(et)?|4b(et)?|5b(et)?) ?(all[ -]in|jam|shove)|^all[ -]?in|^(jam|shove|push|rejam|reshove)|rejam( pre)?s?$|close \+?ev combos/.test(n)) return "allin";
    if (/^(3b|4b|5b|squeeze|bluff squeeze|bluff 3b|non ai|mix)|^\d.*raise|^iso/.test(n)) return "raise";
    if (/^fold/.test(n)) return "fold";
    return /check/.test(n) ? "check" : null;
  }
  // Equity 169 × 169 (aus src/eq.bin, 1 Byte je Paar)
  let EQ = null;
  const eq = (h, j) => { if (!EQ) { const b = atob(EQ_B64); EQ = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) EQ[i] = b.charCodeAt(i); } return EQ[h * 169 + j] / 255; };
  // Womit der Gegner jammt: aus seinem eigenen nächstliegenden Chart, nicht gerechnet
  function jamRange(all, q, eff) {
    const jq = q.line === "vs_jam" ? { fmt: "mtt", line: "rfi", hero: q.v1, st: eff } : { fmt: "mtt", line: "rejam", hero: q.line === "open_call_jam" ? q.v2 : q.v1, v1: q.hero, st: eff };
    for (const x of findSpots(all, jq).slice(0, 3)) {
      const w = new Float64Array(169); let t = 0;
      x.r.a.forEach(a => { if (layerApplies(a.n, x.layerSt) === false || stepOf(a.n, jq.line, x.r._sp, x.layerSt, jq) !== "allin") return; for (const k in a.h) { w[HIDX[k]] = Math.min(1, w[HIDX[k]] + a.h[k]); t += CMB[HIDX[k]] * a.h[k]; } });
      if (t >= 20) return w;
    }
    return null;
  }
  function equityVs(h, w) { let s = 0, t = 0; for (let j = 0; j < 169; j++) if (w[j]) { const c = w[j] * CMB[j]; s += c * eq(h, j); t += c; } return t ? s / t : null; }
  const posted = p => p === -2 ? 1 : p === -1 ? .5 : 0;
  // Equity gegen die Jam-Range, nötige Equity ohne und mit Bounty/ICM
  function jamMath(all, q, i, bp, rp) {
    const eff = Math.min(q.st ?? 999, q.vst ?? q.st ?? 999); if (!(eff < 999)) return null;
    const w = jamRange(all, q, eff); if (!w) return null;
    const own = q.line === "vs_jam" ? posted(q.hero) : (q.open || openSize(q)), over = q.line === "open_call_jam";
    const dead = 2.5 - posted(q.hero) - posted(over ? q.v2 : q.v1), call = Math.max(0, eff - own), pot = eff + own + dead + (over ? own : 0);
    return { e: equityVs(i, w), base: call / (pot + call), need: call / (pot + call + bp * eff * (q.bf || .25)) + rp };
  }
  // Lohnt sich ein Rejam unter ICM-Druck? Open- und Call-Range des Öffners kommen aus seinen Charts
  function rejamOk(all, q, i) {
    const eff = Math.min(q.st ?? 999, q.vst ?? q.st ?? 999), take = (line, o, want) => { const x = findSpots(all, Object.assign({ fmt: "mtt", line, st: eff }, o))[0], w = new Float64Array(169); if (!x) return null; for (const a of x.r.a) { if (layerApplies(a.n, x.layerSt) === false) continue; const s = stepOf(a.n, line, x.r._sp, x.layerSt, {}); if (want(s)) for (const k in a.h) w[HIDX[k]] = Math.min(1, w[HIDX[k]] + a.h[k]); } return w; };
    const o = take("rfi", { hero: q.v1 }, s => s === "raise"), c = take("call_rejam", { hero: q.v1, v1: q.hero }, s => s === "call"); if (!o || !c) return true;
    const n = w => w.reduce((t, x, k) => t + x * CMB[k], 0), pc = Math.min(1, n(c) / Math.max(1, n(o))), open = q.open || openSize({ hero: q.v1, st: eff }), dead = 2.5 - posted(q.v1), own = posted(q.hero), e = equityVs(i, c); if (e == null) return true;
    const pot = open + dead, full = 2 * eff + dead - own;                     // Gewinn gegenüber Fold, eigener Blind ist schon weg
    return (1 - pc) * pot + pc * (e * full - (eff - own) - q.rp / 100 * full) > 0;
  }
  // Korrektur gegen ein All-in: Bounty und ICM verschieben nur knappe Entscheidungen, und nur wenn der Chart sie nicht schon enthält
  function correct(all, q, i, act, hit) {
    if (act === "allin" && q.rp >= 4 && ["vs_open", "rejam", "open_call"].includes(q.line)) return rejamOk(all, q, i) ? act : "fold";
    if (!["vs_jam", "call_rejam", "open_call_jam"].includes(q.line)) return act === "callif" ? "call" : act;
    if (!["call", "fold", "callif"].includes(act)) return act;
    const sp = hit.r._sp, hasBp = sp.src === "pko" && sp.bp > 0;
    const bp = q.fmt === "pko" && q.cov === "covering" && q.bp > 0 && !hasBp ? q.bp : 0, rp = q.rp > 0 ? q.rp / 100 : 0;
    const rough = q.line === "vs_jam" && hit.s >= 6;
    if (!bp && !rp && act !== "callif" && !rough) return act;
    const m = jamMath(all, q, i, bp, rp); if (!m) return act === "callif" ? "fold" : act;
    if (act === "callif") return m.e >= m.need + .005 ? "call" : "fold";
    if (rough) return m.e >= m.need + (Math.min(q.st ?? 99, q.vst ?? 99) < 10 ? .005 : .02) + (q.hero === -2 ? 0 : .03) ? "call" : "fold"; // Kurs: ab 10 BB enger als Nash
    if (act === "fold" && m.need < m.base && m.e >= m.need + .005) return "call";
    if (act === "call" && m.need > m.base && m.e < m.need) return "fold";
    return act;
  }
  // Größen aus dem Kurs: Open 2,3x (kurz Min-Raise), SB 3x, 3-Bet 3x in Position und 3,5x ohne, +1 BB je Caller, 4-Bet 2,5x / 2,8x, gegen Limp 3,5x
  const openSize = q => q.hero === -1 ? (q.st != null && q.st <= 25 ? 2.5 : 3) : q.st != null && q.st <= 25 ? 2 : 2.3;
  const inPos = (h, v) => (h < 0 ? h + 20 : h) < (v < 0 ? v + 20 : v) && h >= 0 || h === -2 && v === -1;
  function raiseTo(q, name) {
    const m = String(name || "").match(/\bto\s*(\d+(?:[.,]\d+)?)\s*bb/i); if (m && !/^\s*limp/i.test(name)) return +m[1].replace(",", ".");
    const x = String(name || "").match(/^\s*(\d+(?:[.,]\d+)?)x/i), L = q.line;
    if (L === "bb_vs_limp" || L === "hu" && q.facing === "limp") return x ? +x[1].replace(",", ".") : 3.5;
    if (L === "rfi" || L === "hu" && q.hero === -1) return openSize(q);
    const open = q.open || openSize({ hero: L === "hu" ? -1 : q.v1, st: q.st });
    if (L === "vs_3bet" || L === "vs_squeeze") { const ip = q.v1 == null || inPos(q.hero, q.v1); return (q.raise || openSize(q) * (ip ? 3.5 : 3) + (L === "vs_squeeze" ? 1 : 0)) * (ip ? 2.5 : 2.8); }
    if (L === "cold_3bet") { const ip = inPos(q.hero, q.v2 ?? q.v1); return (q.raise || open * 3) * (ip ? 2.5 : 2.8); }
    const ip = L === "hu" || inPos(q.hero, q.v1);
    return open * (ip && L !== "hu" ? 3 : 3.5) + (L === "open_call" ? (q.callers || 1) : 0);
  }
  const TXT = { fold: "Fold", check: "Check", limp: "Limp", call: "Call", allin: "All-in" };
  // Folge-Entscheidungen aus dem eigenen ersten Chart: 4-Bet gegen meine 3-Bet, Raise gegen meinen Limp, Squeeze gegen meinen Call
  function followStep(name, kind, jam) {
    const n = String(name).toLowerCase().replace(/\s+/g, " ");
    if (kind === "vs_4bet") {
      if (!/^(3b|3bet|squeeze|bluff squeeze|marginal 3b|ev |additional \+ev|all|jam|rejam)/.test(n)) return "fold";
      if (/^(ev |all|jam|rejam)/.test(n)) return "call";
      if (/broke|call 4b or jam|induce|value/.test(n)) return jam ? "call" : "allin";
      if (/^(3b|3bet|squeeze) ?\/? ?call/.test(n)) return jam && /4b/.test(n) ? "fold" : "call";
      return "fold";
    }
    if (kind === "vs_iso") {
      if (!/^limp/.test(n)) return /call|broke|all in/.test(n) ? "call" : "fold";
      if (/broke|jam|all[ -]in/.test(n) && !/fold vs all/.test(n)) return jam ? "call" : /call/.test(n) ? "call" : "allin";
      if (/reraise|3bet/.test(n)) return jam ? (/call|value/.test(n) ? "call" : "fold") : "raise";
      return /call/.test(n) && !jam ? "call" : "fold";
    }
    if (/jam vs squeeze|broke/.test(n)) return jam ? "call" : "allin";
    if (/call squeeze|call vs squeeze/.test(n)) return "call";
    return /^(3b|3bet|jam|all|rejam)/.test(n) ? "call" : "fold";
  }
  const FOLLOW = { vs_4bet: 1, vs_iso: 1, vs_sq_call: 1 };
  const CACHE = new Map();
  function hitsFor(all, q) { const k = JSON.stringify(q); let r = CACHE.get(k); if (!r || r.all !== all) { if (CACHE.size > 800) CACHE.clear(); CACHE.set(k, r = { all, h: findSpots(all, q).slice(0, 6) }); } return r.h; }
  // Chart → { Anteile je Action, Name der stärksten Raise-Aktion, Treffer }
  function mixIdx(all, q, i) {
    const fol = FOLLOW[q.line], limpers = q.line === "vs_limp", src = fol ? q.base : q; if (!src) return null;
    // Limper vor mir: kein eigener Chart → Open-Chart des Limper-Platzes (enger als mein eigener). Limp selbst: Antworten aus dem SB-Chart (einziger Limp-Chart)
    const bq = fol && q.line === "vs_iso" && src.line !== "hu" ? { fmt: "mtt", line: "rfi", hero: -1, st: q.st } : src.line === "vs_limp" ? { fmt: src.fmt, line: "rfi", hero: src.v1 === -1 ? 0 : src.v1, st: src.st, bp: src.bp } : src.line === "two_allin" && src.fmt !== "pko" ? { fmt: "mtt", line: "call_rejam", hero: src.v1, v1: src.hero, st: src.st } : src;
    const free = q.line === "bb_vs_limp" || q.line === "hu" && q.facing === "limp" || limpers && q.hero === -2, zero = free ? "check" : "fold";
    for (const hit of hitsFor(all, bq)) {
      const sp = hit.r._sp, sum = {}, top = {}; let known = 0, any = 0;
      const eline = bq.line === "hu" || sp.line !== "hu" ? bq.line : "bb_vs_limp";
      for (const a of hit.r.a) {
        const f = a.h[HANDS[i]] || 0; let s;
        if (layerApplies(a.n, hit.layerSt) === false) { if (sp.line === "open_call" && q.hero === -2 && /^(jam|rejam|all.?in)\s*<\s*\d+/i.test(a.n)) s = "call"; else continue; } // im BB zu tief zum Jammen → Call
        else { any++; s = stepOf(a.n, eline, sp, hit.layerSt, bq); if (!s) continue; known++; if (s === "off") { if (sp.line === "open_call" && q.hero === -2 && /^jam\s*</i.test(a.n)) s = "call"; else continue; } }
        if (fol) s = followStep(a.n, q.line, q.jam);
        if (s === "fold" && free) s = "check";
        if (limpers && s === "limp") s = free ? "check" : "call";
        if (!f) continue;
        sum[s] = (sum[s] || 0) + f; if (!top[s] || f > top[s].f) top[s] = { f, n: a.n };
      }
      if (any && !known) continue;                                       // Legende nicht lesbar → nächster Chart
      const t = Object.values(sum).reduce((x, y) => x + y, 0); if (t < 1) sum[zero] = (sum[zero] || 0) + 1 - t; else if (t > 1) for (const k in sum) sum[k] /= t;
      return { sum, top, hit, free };
    }
    return null;
  }
  function decideIdx(all, q, i) {
    const m = mixIdx(all, q, i); if (!m) return null;
    let act = Object.entries(m.sum).sort((a, b) => b[1] - a[1])[0][0];
    if (m.free && act === "call") act = "check";
    act = correct(all, q, i, act, m.hit);
    if (q.jam && q.line === "cold_3bet") act = act === "allin" || act === "raise" && /broke|call/i.test(m.top.raise.n) ? "call" : "fold";
    let to = null;
    if (act === "raise") {
      to = Math.round((q.line === "vs_limp" ? 3.5 + (q.callers || 1) - 1 : q.line === "vs_iso" ? (q.raise || 3.5) * 3 : raiseTo(q, FOLLOW[q.line] ? "" : m.top.raise && m.top.raise.n)) * 10) / 10;
      const eff = Math.min(q.st ?? 999, q.vst ?? 999);
      if (q.raise && to < q.raise * 2) to = Math.round(q.raise * 2.5 * 10) / 10;
      if (to >= eff * .4) { act = "allin"; to = null; }                // so viel vom Stack im Pot → kein Raise mehr, sondern All-in
    }
    return { act, to, text: act === "raise" ? "Raise " + String(to).replace(".", ",") + " BB" : TXT[act] };
  }
  function decide(q, hand) { const i = parseHand(hand); return i.length === 1 ? decideIdx(DATA || [], q, i[0]) : null; }
  // Prüfliste: Aktionsnamen, die keine Action ergeben
  function unknownNames(all) { const m = new Map(); for (const r of all) if (r._sp) for (const a of r.a) if (!stepOf(a.n, r._sp.line, r._sp, 20)) m.set(r._sp.line + " | " + a.n, (m.get(r._sp.line + " | " + a.n) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); }
  // ==TIPP-END==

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
    #ryeCharts .rye-act { font-family: var(--font-display); font-weight: 700; font-size: 40px; line-height: 1.1; margin: 4px 0; }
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
          <div class="chiprow"><label class="field" for="ryFHand">Meine Hand<input id="ryFHand" type="text" maxlength="5" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="z. B. AJo"></label></div>
          <div class="rye-act" id="ryFAct" aria-live="polite"></div>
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
    el("ryFBpW").hidden = !pko || !["vs_jam", "rejam", "rfi", "two_allin", "call_rejam", "open_call_jam"].includes(line); el("ryFBpL").textContent = line === "two_allin" ? "BPWR 1. Jammer" : line === "rfi" ? "BPWR (wer dich deckt)" : "BPWR Gegner";
    el("ryFBp2W").hidden = !(pko && line === "two_allin");
    el("ryFVbW").hidden = !(pko && line === "vs_open");
    el("ryFCovW").hidden = !(pko && ["rfi", "rejam", "vs_jam", "call_rejam", "open_call_jam"].includes(line));
    for (const [k, id] of Object.entries(FIDS)) { const i = el(id); if (i.tagName === "INPUT") i.value = fsv[k] ?? ""; else if ([...i.options].some(o => o.value === String(fsv[k]))) i.value = String(fsv[k]); }
    renderAct();
  }
  for (const [k, id] of Object.entries(FIDS)) el(id).addEventListener(el(id).tagName === "INPUT" ? "input" : "change", e => { fsv[k] = e.target.value; lsSet("rye-find", fsv); if (["line", "table", "hero"].includes(k)) renderFind(); else renderAct(); });
  const numOrNull = v => { const x = parseFloat(String(v ?? "").replace(",", ".")); return Number.isFinite(x) ? x : null; };
  function findQuery() {
    const mode = cc.game, line = fsv.line, n = NEED[line], pko = mode === "pko";
    const q = { fmt: pko ? "pko" : "mtt", six: mode === "mtt" && fsv.table === "6", line };
    if (n[0]) q.hero = +fsv.hero; if (line === "bb_vs_limp") q.hero = -2;
    if (n[1]) q.v1 = +fsv.v1; if (n[2] && fsv.v2 !== "") q.v2 = +fsv.v2;
    if (line !== "two_allin") q.st = numOrNull(fsv.st);
    if (n[3] && (pko || line === "vs_jam")) q.vst = numOrNull(fsv.vst);
    if (line === "hu") q.facing = fsv.hero === "-1" ? "first" : fsv.facing;
    if (pko) { q.bp = ["vs_jam", "rejam", "rfi", "two_allin", "call_rejam", "open_call_jam"].includes(line) ? numOrNull(fsv.bp) : null; if (line === "two_allin") { q.bp2 = numOrNull(fsv.bp2); q.v2st = numOrNull(fsv.v2st); } if (line === "vs_open") q.vb = numOrNull(fsv.vb); if (fsv.cov) q.cov = fsv.cov; }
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
  // Nur die Action, sonst nichts
  function renderAct() { const out = el("ryFAct"); let d = null; if (DATA && DATA.length) { try { d = decide(findQuery(), el("ryFHand").value); } catch (e) {} } out.textContent = d ? d.text : ""; }
  el("ryFHand").addEventListener("input", renderAct);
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
    // Genau eine Action: decide(q, "AJo") → { act, to, text }
    decide,
    unknownNames: () => unknownNames(DATA || []),
    tour: () => TV.hands,
  };
  window.RYE.ready = dbGet().then(async d => {
    DATA = Array.isArray(d) ? d : []; index();
    const m = location.hash.match(/[#&]rye=([A-Za-z0-9_-]{40,})/);
    if (m) { try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {} await unlock(m[1], true); }
    else { const k = lsGet("rye-key", null); if (k && lsGet("rye-bundle-v", null) !== (BUNDLE_V || "1")) await unlock(k, true); }
    if (cc.game === "mtt" || cc.game === "pko") render();
    return DATA;
  });
  // ==REVIEW-BEGIN== Turnier-Handhistorien (MTT/PKO): je Hero-Entscheidung genau eine Action
  const TV = { hands: [], busy: false, gen: 0 };
  const bfmt = v => String(Math.round(v * 10) / 10).replace(".", ",");
  const normCard = c => { c = c.trim().replace(/^10/, "T"); return c[0].toUpperCase() + c[1].toLowerCase(); };
  const cardNo = c => "23456789TJQKA".indexOf(c[0]) * 4 + "cdhs".indexOf(c[1]);
  const clsOf = (a, b) => { const x = 12 - (a >> 2), y = 12 - (b >> 2), h = Math.min(x, y), l = Math.max(x, y); return x === y ? x * 14 : (a & 3) === (b & 3) ? h * 13 + l : l * 13 + h; };
  const isTour = b => /^(Poker|PokerStars) Hand #/.test(b) && /Tournament #/i.test(b.slice(0, 400)) && !/spin\s*&?\s*gold/i.test(b.slice(0, 400));
  function parseTour(blk, file) {
    const L = blk.replace(/\r/g, "").split("\n").map(l => l.trim()).filter(Boolean), head = L[0];
    const num = v => parseFloat(String(v).replace(/[,\s$€£]/g, "")), A = "([\\d,]+(?:\\.\\d+)?)";
    const lv = head.match(/\(\s*([\d,.]+)\s*\/\s*([\d,.]+)/); if (!lv) return null; const bb = num(lv[2]); if (!(bb > 0)) return null;
    const btn = +((blk.match(/Seat #(\d+) is the button/) || [])[1] || 0), seats = [];
    for (const l of L) { if (/^\*\*\*/.test(l)) break; const m = l.match(new RegExp(`^Seat (\\d+): (.+?) \\(${A} in chips(?:,\\s*[$€£]?${A}\\s*bounty)?`, "i")); if (m && !/sitting out|out of hand/i.test(l)) seats.push({ no: +m[1], name: m[2], st: num(m[3]) / bb, bounty: m[4] ? num(m[4]) : null }); }
    if (seats.length < 2) return null; seats.sort((a, b) => a.no - b.no);
    const dl = L.map(l => l.match(/^Dealt to (.+?) \[([^\]]+)\]/)).find(Boolean); if (!dl) return null;
    const hero = dl[1], cards = dl[2].trim().split(/\s+/).map(normCard); if (cards.length !== 2) return null;
    const n = seats.length, who = re => { const m = L.map(l => l.match(re)).find(Boolean); return m && m[1]; };
    const sbN = who(/^(.+?): posts (?:the )?small blind/i), bbN = who(/^(.+?): posts (?:the )?big blind/i);
    // Reihenfolge ab dem Platz nach dem BB; Abstand zum Button als Position
    const bi = seats.findIndex(s => s.name === bbN); if (bi < 0) return null;
    const ord = seats.slice(bi + 1).concat(seats.slice(0, bi + 1)), P = {}; ord.forEach((s, k) => { const left = n - 1 - k; P[s.name] = left === 0 ? -2 : left === 1 && (sbN || n === 2) ? -1 : Math.min(6, left - (sbN || n === 2 ? 2 : 1)); });
    const h = { id: (head.match(/Hand #(\w+)/) || [])[1] || head, file, time: (head.match(/\d{1,2}:\d{2}:\d{2}/) || [""])[0], date: (head.match(/\d{4}[\/-]\d{2}[\/-]\d{2}/) || [""])[0], tid: (head.match(/Tournament #(\d+)/i) || [])[1] || "", table: (blk.match(/^Table '?([^'\n]+?)'? \d+-max/m) || [])[1] || "", n, bb, hero, cards, P, seats, mystery: /mystery/i.test(head), order: ord.map(s => s.name), pko: /bounty|\bpko\b|\bko\b|knock\s*out|mystery/i.test(head) || seats.some(s => s.bounty != null), streets: [] };
    if (P[hero] == null) return null;
    let cur = { name: "Preflop", board: [], acts: [], pot: 0 }, pot = 0, inS = {}, put = {}, level = 0; h.streets.push(cur);
    const add = (w, a) => { inS[w] = (inS[w] || 0) + a; put[w] = (put[w] || 0) + a; pot += a; };
    for (const l of L.slice(1)) {
      let m;
      if (/^\*\*\* SUMMARY/.test(l)) break;
      if ((m = l.match(/^\*\*\* (?:FIRST )?(FLOP|TURN|RIVER) \*\*\*/))) { const bd = [...l.matchAll(/\[([^\]]+)\]/g)].flatMap(x => x[1].trim().split(/\s+/)).map(normCard); cur = { name: m[1][0] + m[1].slice(1).toLowerCase(), board: bd, acts: [], pot, put: Object.assign({}, put) }; h.streets.push(cur); inS = {}; level = 0; continue; }
      if (/^\*\*\* SECOND/.test(l)) break;
      if ((m = l.match(new RegExp(`^(.+?): posts (?:the )?(ante|small blind|big blind)[^\\d]*${A}`, "i")))) { const a = num(m[3]) / bb; if (/ante/i.test(m[2])) { put[m[1]] = (put[m[1]] || 0) + a; pot += a; } else { add(m[1], a); level = Math.max(level, inS[m[1]]); } continue; }
      if (!(m = l.match(new RegExp(`^(.+?): (folds|checks|calls ${A}|bets ${A}|raises ${A} to ${A})`, "i")))) continue;
      const w = m[1]; if (P[w] == null) continue; const v = m[2].split(" ")[0].toLowerCase(), st0 = seats.find(s => s.name === w).st;
      const a = { w, pos: P[w], potB: pot, lvl: level, inB: inS[w] || 0, left: st0 - (put[w] || 0), hero: w === hero, putB: Object.assign({}, inS) };
      if (v === "folds") a.t = "fold"; else if (v === "checks") a.t = "check";
      else if (v === "calls") { a.t = "call"; add(w, num(m[3]) / bb); }
      else if (v === "bets") { a.t = "bet"; add(w, num(m[4]) / bb); level = inS[w]; }
      else { a.t = "raise"; add(w, num(m[6]) / bb - (inS[w] || 0)); level = inS[w]; }
      a.to = inS[w] || 0; a.allin = /all-in/i.test(l) || st0 - (put[w] || 0) < .01; cur.acts.push(a);
    }
    return h;
  }
  // ---- Turnier-Zusammenhang: Start-Stack, Bounties, Feld, Final Table. Alles aus den Dateien, nichts zum Eintippen.
  const TINFO = new Map();                                             // Turniernummer → { players, place } aus der GG-Zusammenfassung
  function readSummary(text) {
    const m = String(text).match(/^\s*Tournament #(\d+),?([^\n]*)/); if (!m || /Hand #/.test(text.slice(0, 40))) return false;
    const pl = text.match(/([\d,]+)\s+Players/i), fin = text.match(/finished (?:the tournament )?in (\d+)/i), nm = m[2];
    TINFO.set(m[1], { players: pl ? +pl[1].replace(/,/g, "") : null, place: fin ? +fin[1] : null, pko: /bounty|\bpko\b|\bko\b|knock\s*out|mystery/i.test(nm), mystery: /mystery/i.test(nm) }); return !/spin\s*&?\s*gold/i.test(nm);
  }
  function context(hands) {
    const by = new Map(); for (const h of hands) { if (!by.has(h.tid)) by.set(h.tid, []); by.get(h.tid).push(h); }
    for (const [tid, L] of by) {
      const info = TINFO.get(tid) || {}, key = h => h.date + " " + h.time.padStart(8, "0"); L.sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : a.id < b.id ? -1 : 1);
      const S0 = L[0].seats.find(s => s.name === L[0].hero).st * L[0].bb, last = L[L.length - 1], lastT = L.filter(h => h.table === last.table);
      // Final Table: letzter Tisch, und am Ende saßen dort nur noch so viele wie Plätze übrig waren (oder deutlich weniger als ein voller Tisch)
      const ft = lastT.length > 1 && last.table && (info.place ? info.place <= 9 && last.n <= info.place + 1 : Math.min(...lastT.map(h => h.n)) <= 3 && Math.max(...lastT.map(h => h.n)) > 3);
      L.forEach((h, k) => { h.S0 = S0; if (info.pko) h.pko = true; if (info.mystery) h.mystery = true;
        const w = L.slice(Math.max(0, k - 12), k + 1), avg = w.reduce((s, x) => s + x.seats.reduce((t, y) => t + y.st, 0) * x.bb / x.n, 0) / w.length; h.f = Math.min(1, S0 / avg); // grob: Anteil des Feldes, der noch spielt
        h.icm = ft && h.table === last.table ? "ft" : info.players >= 40 && h.f < .2 && h.f > .145 ? "bubble" : null;
        if (h.mystery && h.f > .15) h.pko = false; });                    // Mystery: Bounties erst im Geld
    }
  }
  // Gewinnbares Bounty in Start-Bounties: aus der Datei, sonst geschätzt. Im PKO wächst die Hälfte jedes Bountys mit, im Schnitt mit der Wurzel des Stacks
  function bountyOf(h, w) { if (!h.pko || !h.S0) return null; const s = h.seats.find(x => x.name === w); if (s.bounty != null) { const min = Math.min(...h.seats.map(x => x.bounty ?? 1e9)); return s.bounty / (h.b0 || min || 1); } return Math.max(1, Math.sqrt(s.st * h.bb / h.S0)); }
  const bountyWorth = h => .25 + .15 * (1 - (h.f ?? 1));                 // Kurs: ein Start-Bounty ist früh 1/4 Start-Stack wert, später bis 1/2
  const bountyBB = (h, w) => { const b = bountyOf(h, w); return b ? b * bountyWorth(h) * h.S0 / h.bb : 0; };
  // Risikoprämie in Punkten. Final Table: ICM (Malmuth-Harville) mit einer üblichen Auszahlung; Bubble: Richtwerte aus dem Kurs, abgeschwächt
  const PAY = [23, 16.5, 12, 9, 6.8, 5.2, 4, 3.1, 2.5];
  function icmEq(st, me) {
    const n = st.length, memo = new Map(), pay = PAY.slice(0, n);
    const go = (mask, place) => { if (place >= n) return 0; const k = mask * 10 + place; if (memo.has(k)) return memo.get(k); let t = 0, v = 0; for (let i = 0; i < n; i++) if (!(mask >> i & 1)) t += st[i]; if (t <= 0) { const left = n - place; let s = 0; for (let i = place; i < n; i++) s += pay[i]; memo.set(k, s / left); return s / left; }
      for (let i = 0; i < n; i++) if (!(mask >> i & 1) && st[i] > 0) v += st[i] / t * (i === me ? pay[place] : go(mask | 1 << i, place + 1)); memo.set(k, v); return v; };
    return go(0, 0);
  }
  function riskPremium(h, a, b) {
    const st = h.seats.map(s => s.st), i = h.seats.findIndex(s => s.name === a), j = h.seats.findIndex(s => s.name === b); if (i < 0 || j < 0 || h.n < 3) return 0;
    let rp;
    if (h.icm === "ft") { h.rpc = h.rpc || {}; const k = i + "|" + j; if (h.rpc[k] == null) { const e = Math.min(st[i], st[j]), up = st.slice(), dn = st.slice(); up[i] += e; up[j] -= e; dn[i] -= e; dn[j] += e; const v = icmEq(st, i), u = icmEq(up, i), d = icmEq(dn, i); h.rpc[k] = Math.max(0, (v - d) / (u - d) * 100 - 50); } rp = h.rpc[k]; }
    else { const avg = st.reduce((x, y) => x + y, 0) / h.n, sz = x => x < avg * .6 ? 0 : x > avg * 1.5 ? 2 : 1; rp = [[5, 8, 10], [6, 12, 20], [2, 6, 25]][sz(st[i])][sz(st[j])] * .5; }
    return h.pko ? rp / 2 : rp;                                           // Kurs: im Bounty-Turnier sind die Bubble-Faktoren etwa halbiert
  }
  // Preflop-Lage vor Aktion k → Anfrage an die Charts
  function queryAt(h, k) {
    const acts = h.streets[0].acts, me = acts[k], w = me.w, before = acts.slice(0, k), S = x => h.seats.find(s => s.name === x).st;
    const folded = new Set(before.filter(a => a.t === "fold").map(a => a.w)), live = h.order.filter(x => x !== w && !folded.has(x));
    const mine = before.filter(a => a.w === w && a.t !== "fold"), raises = before.filter(a => a.t === "raise" || a.t === "bet"), last = raises[raises.length - 1];
    const maxOpp = l => Math.max(...l.map(S)), pos = me.pos, fmt = h.pko ? "pko" : "mtt";
    const mk = (line, vs, o) => { const vst = vs ? S(vs) : maxOpp(live), my = S(w), eff = Math.min(my, vst), q = Object.assign({ fmt, line, hero: pos, st: fmt === "pko" ? my : eff }, o); if (fmt === "pko") { q.vst = vst; if (line === "rfi" || line === "hu" || line === "bb_vs_limp" || line === "vs_limp") q.st = eff, delete q.vst; q.cov = my >= vst ? "covering" : "covered"; const o = bountyOf(h, vs || w); if (o) { q.vb = Math.round(o * 100) / 100; q.bp = Math.round(o / Math.max(.1, eff * h.bb / h.S0) * 20) / 20; q.bf = bountyWorth(h); } } else if (line === "vs_jam") q.vst = eff; if (h.icm && vs) q.rp = Math.round(riskPremium(h, w, vs) * 10) / 10; return q; };
    const lastJam = last && last.allin, callersAfter = r => before.slice(before.indexOf(r) + 1).filter(a => a.t === "call" && a.w !== w && !folded.has(a.w));
    if (!raises.length) {
      const limp = before.filter(a => a.t === "call" && a.w !== w);
      if (mine.length) return null;
      if (h.n === 2) return pos === -1 ? mk("hu", null, { facing: "first" }) : mk("hu", limp[0] && limp[0].w, { facing: "limp" });
      if (!limp.length) return pos === -2 ? null : mk("rfi", null, {});
      if (pos === -2 && limp.length === 1 && limp[0].pos === -1) return mk("bb_vs_limp", limp[0].w, {});
      return mk("vs_limp", limp[0].w, { v1: limp[0].pos, callers: limp.length });
    }
    const o = raises[0], R = { raise: last.to, open: o.to };
    const myR = mine.filter(a => a.t === "raise"), myC = mine.filter(a => a.t === "call");
    if (!mine.length) {
      if (raises.length === 1) {
        const c = callersAfter(o);
        if (o.allin) { const j2 = c.find(a => a.allin); return j2 ? mk("two_allin", o.w, { v1: o.pos, v2st: S(j2.w), bp2: 1 }) : mk("vs_jam", o.w, { v1: o.pos }); }
        if (h.n === 2) return mk("hu", o.w, { facing: "raise", open: o.to });
        const oc = before.filter(a => a.t === "call" && acts.indexOf(a) > acts.indexOf(o)); // auch spätere Folder zählen als Caller nicht
        return c.length ? mk("open_call", o.w, { v1: o.pos, v2: c[0].pos, callers: c.length, open: o.to }) : mk("vs_open", o.w, { v1: o.pos, open: o.to });
      }
      if (o.allin && lastJam) return mk("two_allin", last.w, { v1: o.pos, v2st: S(o.w), bp2: 1 });
      return mk("cold_3bet", last.w, { v1: o.pos, v2: last.pos, raise: last.to, jam: !!lastJam });
    }
    const first = queryAt(h, acts.indexOf(mine[0])); if (!first) return null;
    if (myR.length && acts.indexOf(myR[0]) === acts.indexOf(o)) {
      if (myR.length > 1) return mk("vs_4bet", last.w, { v1: last.pos, base: queryAt(h, acts.indexOf(o)), raise: last.to, jam: !!lastJam, deep: 1 });
      const c = before.slice(acts.indexOf(o) + 1).filter(a => a.t === "call" && !folded.has(a.w));
      if (lastJam) return c.length ? mk("open_call_jam", last.w, { v1: c[0].pos, v2: last.pos, open: o.to }) : mk("call_rejam", last.w, { v1: last.pos, open: o.to });
      return mk(c.length ? "vs_squeeze" : "vs_3bet", last.w, { v1: last.pos, open: o.to, raise: last.to });
    }
    if (myR.length) return mk("vs_4bet", last.w, { v1: last.pos, base: first, raise: last.to, jam: !!lastJam });
    const limped = acts.indexOf(mine[0]) < acts.indexOf(o);
    return mk(limped ? "vs_iso" : "vs_sq_call", last.w, { v1: last.pos, base: first, raise: last.to, jam: !!lastJam });
  }
  const catOf = a => a.t === "raise" || a.t === "bet" ? (a.allin ? "allin" : "raise") : a.t;
  function fixPre(h, a, d) { // Chart-Antwort an die echte Lage anpassen
    if (!d) return null; const toCall = a.lvl - a.inB, max = a.left + a.inB; let t = d.act, to = d.to;
    if (t === "fold" && toCall <= .001) t = "check"; if (t === "check" && toCall > .001) t = "fold"; if (t === "limp" && a.lvl > 1.001) t = "call";
    if (t === "raise" && (to >= max * .75 || to < a.lvl * 1.8 && a.lvl > 1)) { to = Math.max(to, Math.round(a.lvl * 25) / 10); if (to >= max * .4) t = "allin"; }
    const others = h.seats.filter(s => s.name !== a.w && !h.streets[0].acts.slice(0, h.streets[0].acts.indexOf(a)).some(x => x.w === s.name && (x.t === "fold" || x.allin)));
    if (t === "allin" && (!others.length || a.lvl >= max - .01)) t = "call";       // niemand mehr da, der auf eine Erhöhung reagieren kann
    return t === "raise" ? "Raise " + bfmt(to) + " BB" : TXT[t];
  }
  // Range eines Spielers nach seiner Preflop-Linie (Anteil je Hand aus den Charts)
  function preRange(h, w) {
    const R = new Float32Array(169).fill(1), acts = h.streets[0].acts; let seen = false;
    acts.forEach((a, k) => { if (a.w !== w || a.t === "fold") return; const q = queryAt(h, k); if (!q) return; const c = catOf(a), nx = new Float32Array(169); let t = 0;
      for (let i = 0; i < 169; i++) { const m = mixIdx(DATA, q, i); if (!m) return; const s = m.sum; let f = s[c] || 0; if (c === "raise") f += s.allin || 0; if (c === "allin") f += s.raise || 0; if (c === "call") f += s.limp || 0; if (c === "check") f += s.fold || 0; nx[i] = R[i] * f; t += nx[i] * CMB[i]; }
      if (t >= 13) { R.set(nx); seen = true; } else { // Linie kommt im Chart nicht vor → alle Hände, die dort nicht folden
        for (let i = 0; i < 169; i++) { const s = mixIdx(DATA, q, i).sum; R[i] *= 1 - (s.fold || 0) * .97; } seen = true; } });
    if (!seen) for (let i = 0; i < 169; i++) R[i] = 1; return R;
  }
  // 7-Karten-Wert (höher = besser)
  function val7(c) {
    const rc = new Uint8Array(13), sc = [0, 0, 0, 0], sm = [0, 0, 0, 0]; let rm = 0;
    for (const x of c) { const r = x >> 2, s = x & 3; rc[r]++; sc[s]++; sm[s] |= 1 << r; rm |= 1 << r; }
    const str = m => { for (let i = 12; i >= 4; i--) if ((m >> (i - 4) & 31) === 31) return i + 1; return (m & 4111) === 4111 ? 4 : 0; };
    const top = (m, n) => { let v = 0; for (let i = 12; i >= 0 && n; i--) if (m >> i & 1) { v = v * 13 + i; n--; } while (n--) v *= 13; return v; };
    const fs = sc.findIndex(x => x >= 5); if (fs >= 0) { const s = str(sm[fs]); if (s) return 8e6 + s; }
    let q = -1, t = -1, t2 = -1, p = -1, p2 = -1; for (let i = 12; i >= 0; i--) { if (rc[i] === 4) q = i; else if (rc[i] === 3) t < 0 ? t = i : t2 < 0 && (t2 = i); else if (rc[i] === 2) p < 0 ? p = i : p2 < 0 && (p2 = i); }
    if (q >= 0) return 7e6 + q * 13 + top(rm & ~(1 << q), 1); if (t >= 0 && (p >= 0 || t2 >= 0)) return 6e6 + t * 13 + Math.max(p, t2);
    if (fs >= 0) return 5e6 + top(sm[fs], 5); const s = str(rm); if (s) return 4e6 + s; if (t >= 0) return 3e6 + t * 169 + top(rm & ~(1 << t), 2);
    if (p2 >= 0) return 2e6 + p * 169 + p2 * 13 + top(rm & ~(1 << p | 1 << p2), 1); if (p >= 0) return 1e6 + p * 2197 + top(rm & ~(1 << p), 3); return top(rm, 5);
  }
  function rng(seed) { let x = seed | 1; return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; }; }
  // Equity gegen die Ranges der Gegner, fester Startwert → gleiche Lage, gleiche Antwort
  function equityMC(cards, board, ranges, n = 1500) {
    const my = cards.map(cardNo), bd = board.map(cardNo), dead = new Set([...my, ...bd]), r = rng(my[0] * 7919 + my[1] * 104729 + bd.reduce((a, b) => a * 53 + b, 7));
    const lists = ranges.map(R => { const o = [], cum = []; let t = 0; for (let b = 1; b < 52; b++) if (!dead.has(b)) for (let a = 0; a < b; a++) if (!dead.has(a)) { const w = R(a, b); if (w > 0) { t += w; o.push(a, b); cum.push(t); } } return { o, cum, t }; });
    if (lists.some(l => !l.t)) return .5; let win = 0, cnt = 0;
    for (let k = 0; k < n; k++) {
      const used = new Set(dead), opp = []; let ok = true;
      for (const l of lists) { const x = r() * l.t; let lo = 0, hi = l.cum.length - 1; while (lo < hi) { const m = lo + hi >> 1; l.cum[m] < x ? lo = m + 1 : hi = m; } const a = l.o[2 * lo], b = l.o[2 * lo + 1]; if (used.has(a) || used.has(b)) { ok = false; break; } used.add(a); used.add(b); opp.push([a, b]); }
      if (!ok) continue; const full = bd.slice(); while (full.length < 5) { const c = r() * 52 | 0; if (!used.has(c)) { used.add(c); full.push(c); } }
      const v = val7(my.concat(full)); let best = 0, tie = 1; for (const o of opp) { const x = val7(o.concat(full)); if (x > best) best = x; if (x === v) tie++; } cnt++; if (v > best) win++; else if (v === best) win += 1 / tie;
    }
    return cnt ? win / cnt : .5;
  }
  const sizeText = (a, pct) => { const amt = a.potB * pct / 100; return amt >= a.left * .67 ? "All-in" : "Bet " + pct + " %"; };
  // Sofort-Antwort postflop: Equity gegen die eingeengten Ranges, Pot Odds und Kursregeln (kleine Bets, Draws nicht bet-folden)
  function quickPost(h, si, a) {
    const st = h.streets[si], before = st.acts.slice(0, st.acts.indexOf(a)), folded = new Set(h.streets.slice(0, si).flatMap(s => s.acts).concat(before).filter(x => x.t === "fold").map(x => x.w));
    const opp = h.order.filter(w => w !== h.hero && !folded.has(w)); if (!opp.length) return null;
    const board = st.board.map(cardNo);
    const ranges = opp.map(w => { const R = h.rg[w] || (h.rg[w] = preRange(h, w)); let bets = 0; h.streets.slice(1, si + 1).forEach(s => s.acts.slice(0, s === st ? before.length : undefined).forEach(x => { if (x.w === w) bets += x.t === "bet" ? 1 : x.t === "raise" ? 2 : x.t === "call" ? .7 : 0; }));
      const cut = Math.min(.85, 1 - Math.pow(.72, bets)); if (!cut) return (x, y) => R[clsOf(x, y)];
      // wer setzt oder callt, hat das obere Ende seiner Range, dazu wenige Bluffs
      const vs = []; for (let y = 1; y < 52; y++) if (!board.includes(y)) for (let x = 0; x < y; x++) if (!board.includes(x)) { const f = R[clsOf(x, y)]; if (f > 0) vs.push([val7([x, y, ...board]), f]); }
      vs.sort((p, q) => p[0] - q[0]); let t = vs.reduce((s, x) => s + x[1], 0) * cut, lim = 0; for (const x of vs) { t -= x[1]; lim = x[0]; if (t <= 0) break; }
      return (x, y) => { const f = R[clsOf(x, y)]; return f > 0 ? (val7([x, y, ...board]) >= lim ? f : f * .25) : 0; }; });
    const e = equityMC(h.cards, st.board, ranges), call = Math.min(a.left, a.lvl - a.inB), n = opp.length, behindAllin = opp.every(w => { const s = h.seats.find(x => x.name === w); return (st.put[w] || 0) + (before.filter(x => x.w === w).slice(-1)[0] || { to: 0 }).to >= s.st - .01; });
    if (call > .001) {
      const agg = before.filter(x => x.t === "bet" || x.t === "raise").slice(-1)[0], vil = agg ? agg.w : opp[0], S = w => h.seats.find(x => x.name === w).st, frac = call / Math.max(call, a.left);
      const bty = behindAllin && S(h.hero) >= S(vil) ? bountyBB(h, vil) : 0, rp = h.icm ? riskPremium(h, h.hero, vil) / 100 * frac : 0;
      const need = call / (a.potB + call + bty) + rp + (h.streets.length > 1 && call >= a.left - .01 ? .02 : .01) + (si < 3 && call < a.left * .3 ? 0 : .01);
      if (!behindAllin && call < a.left - .01 && e > .8 + .03 * (n - 1)) { const to = (a.lvl * 2.8); return to >= (a.left + a.inB) * .45 ? "All-in" : "Raise " + bfmt(to) + " BB"; }
      return e >= need ? "Call" : "Fold";
    }
    if (behindAllin) return "Check";
    const pre = h.streets[0].acts.filter(x => x.t === "raise"), ag = pre.length && pre[pre.length - 1].w === h.hero, ip = !st.acts.slice(st.acts.indexOf(a) + 1).some(x => x.w !== h.hero) || before.length >= n;
    const first = !st.acts.slice(0, st.acts.indexOf(a)).some(x => x.t === "check");
    if (si === 1 && pre.length && !ag && first && opp.some(w => pre[pre.length - 1].w === w)) return "Check"; // zum Angreifer checken
    if (si === 3 && n === 1 && e < (first ? .1 : .16) && a.left > a.potB * .4) return sizeText(a, 66);        // River ohne Showdown-Wert: bluffen
    if (e >= .66 + .05 * (n - 1)) return sizeText(a, si === 1 ? 33 : 66);
    if (si === 1 && ag && n === 1 && (e >= .5 || ip && e >= .42 || e < .3 && ip)) return sizeText(a, 33);
    return "Check";
  }
  // Entscheidungen einer Hand
  function analyze(h) {
    h.rg = {}; h.decs = [];
    h.streets.forEach((st, si) => st.acts.forEach((a, k) => { if (!a.hero) return; const d = { si, k, a, name: st.name, text: null };
      if (si === 0) { const q = queryAt(h, k), i = clsOf(cardNo(h.cards[0]), cardNo(h.cards[1])); d.q = q; d.text = q ? fixPre(h, a, decideIdx(DATA, q, i)) : a.lvl - a.inB > .001 ? null : "Check"; }
      else d.text = quickPost(h, si, a);
      h.decs.push(d); }));
    const f = h.streets[1]; h.post = null;
    if (f && h.decs.some(d => d.si > 0)) { const out = new Set(h.streets[0].acts.filter(a => a.t === "fold").map(a => a.w)), inn = h.order.filter(w => !out.has(w)); if (inn.length === 2 && inn.includes(h.hero)) h.post = inn; }
  }
  // Postflop zu zweit: der Solver der App rechnet die Hand nach und überschreibt die Sofort-Antwort
  let LAST = null;
  async function solveHand(h) {
    const f = h.streets[1], [x, y] = h.post, oop = h.order.length === 2 ? (h.P[x] === -2 ? x : y) : (p => p(x) < p(y) ? x : y)(w => (h.P[w] === -1 ? -2 : h.P[w] === -2 ? -1 : 10 - h.P[w])), ip = oop === x ? y : x;
    const left = w => h.seats.find(s => s.name === w).st - (f.put[w] || 0), stack = Math.min(left(x), left(y)); if (stack < .5) return;
    const RR = w => { const R = Float32Array.from(h.rg[w] || (h.rg[w] = preRange(h, w))); if (w === h.hero) { const i = clsOf(cardNo(h.cards[0]), cardNo(h.cards[1])); R[i] = Math.max(R[i], .1); } return R; };
    const pre = h.streets[0].acts.filter(a => a.t === "raise"), agOop = pre.length ? pre[pre.length - 1].w === oop : false;
    const pp = w => w === oop ? "O" : "I", cn = LF.canon(f.board.map(cardNo));
    // größter Baum, der schnell genug ist
    const same = LAST && LAST.id === h.id && LAST.live() ? LAST : null; let job, hs;
    if (same) { job = same.job; hs = same.hs; } else { LAST = null;
    const oR = RR(oop), iR = RR(ip), limped = !pre.length; let cfg, est;
    for (let lv0 = 0; lv0 < 4; lv0++) { const big = lv0 === 0 ? "33, 75" : "33", o = limped ? "33" : agOop ? big : "", p = limped ? "33" : agOop ? (lv0 < 3 ? "33" : "") : big;
      const sizes = [lv0 < 2 ? { oop: o, ip: p, raise: "3", max: 2 } : { oop: o, ip: p, raise: "", max: 1 }, { oop: "66", ip: "66", raise: "", max: 1 }, { oop: "75", ip: "75", raise: "", max: 1 }];
      cfg = pfConfig({ oopR: oR, ipR: iR, board: cn.cards, pot: f.pot, stack, sizes, rake: 0, rakeCap: 0 }); est = await PF.call({ cmd: "estimate", cfg }); if (est.bytes < 2.6e8) break; }
    h.mb = Math.round(est.bytes / 1e6);
    job = { kind: "flop", cache: new Map(), perm: cn.perm, cfg, board: f.board, oopPos: "O", ipPos: "I" };
    const su = await PF.call({ cmd: "setup", cfg, maxBytes: 9e8 }); if (!su.ok) return; const t0 = performance.now();
    const res = await PF.call({ cmd: "run", maxIter: 80, target: 1.5, every: 10 }); if (res.stopped) return; h.ms = Math.round(performance.now() - t0); h.ex = res.expl;
    hs = await PF.call({ cmd: "hands" }); job.hands = { h: hs.h, w: hs.w };
    const seen = pfs.result; LAST = { id: h.id, job, hs, live: () => !lv.resident && pfs.result === seen }; }
    const hp = h.hero === oop ? 0 : 1, c = h.cards.map(z => lvMapCard(job, cardNo(z))), lo = Math.min(...c), hi = Math.max(...c), hc = hs.h[hp], N = hc.length / 2; let hx = -1; for (let i = 0; i < N; i++) if (hc[2 * i] === lo && hc[2 * i + 1] === hi) hx = i; if (hx < 0) return;
    for (const d of h.decs) { if (!d.si) continue;
      const snap = h.streets.slice(1, d.si + 1).map((s, i) => ({ board: s.board, acts: s.acts.slice(0, i + 1 === d.si ? d.k : undefined).map(a => ({ pos: pp(a.w), t: a.t, to: a.to, allin: a.allin })) }));
      const path = await lvPath(job, snap); if (path.fail) continue;
      const n = await lvNode(job, path.node); if (n.type !== 0 || n.player !== hp) continue;
      const tot = path.reach[1 - hp].reduce((s, v) => s + v, 0); if (tot < .3) continue;     // Gegner käme so nie hierher → Sofort-Antwort behalten
      const v = await PF.call({ cmd: "values", node: path.node, player: hp, reach: path.reach[1 - hp] }); if (!v.values) continue;
      const vil = h.post.find(w => w !== h.hero), S = w => h.seats.find(x => x.name === w).st, toC = d.a.lvl - d.a.inB, evs = n.children.map((ch, k) => v.values[k * N + hx]);
      if (toC > .001 && (h.icm || h.pko)) { const ci = n.children.findIndex(ch => ch.type === 2 || ch.type === 5 && ch.amt <= d.a.lvl + .01), c1 = Math.min(d.a.left, toC);
        if (ci >= 0) { const allin = d.a.left <= toC + .01 || S(vil) - (h.streets[d.si].put[vil] || 0) - d.a.lvl < .01, bty = allin && S(h.hero) >= S(vil) ? bountyBB(h, vil) : 0;
          if (bty) { const rw = path.reach[1 - hp], oc = hs.h[1 - hp], back = new Map(); for (let i = 0; i < rw.length; i++) if (rw[i] > 0) back.set(oc[2 * i + 1] * 52 + oc[2 * i], rw[i]); // Karten im Solver-Bild
            const inv = c => { for (let s = 0; s < 4; s++) if (lvMapCard(job, (c >> 2) * 4 + s) === c) return (c >> 2) * 4 + s; return c; }, m2 = new Map(); for (const [k, x] of back) { const p = inv(k / 52 | 0), q = inv(k % 52); m2.set(Math.max(p, q) * 52 + Math.min(p, q), x); }
            evs[ci] += bty * equityMC(h.cards, h.streets[d.si].board, [(x, y) => m2.get(Math.max(x, y) * 52 + Math.min(x, y)) || 0], 800); }
          if (h.icm) evs[ci] -= riskPremium(h, h.hero, vil) / 100 * c1 / Math.max(c1, d.a.left) * (d.a.potB + c1); } }
      let b = -1; evs.forEach((x, k) => { if (b < 0 || x > evs[b]) b = k; }); d.evs = n.children.map((ch, k) => ({ y: ch.type, amt: ch.amt, ev: evs[k] }));
      const ch = n.children[b], a = d.a, call = a.lvl - a.inB;
      let t = ch.type === 0 ? "Fold" : ch.type === 1 ? "Check" : ch.type === 2 ? "Call" : ch.type === 5 || ch.amt >= (a.left + a.inB) * .9 ? "All-in" : ch.type === 3 ? "Bet " + (p => [33, 66, 75].find(z => Math.abs(z - p) <= 3) || p)(Math.round(ch.amt / a.potB * 100)) + " %" : "Raise " + bfmt(ch.amt) + " BB";
      if (t === "Fold" && call < .001) t = "Check"; if (t === "Check" && call > .001) continue; if (t === "All-in" && call > .001 && call >= a.left - .01) t = "Call";
      d.text = t; d.solved = true; }
  }
  // Gelöste Hände bleiben auf dem Gerät, damit sie beim nächsten Laden sofort da sind
  const SOLV = "2"; let KEPT = lsGet("rye-solved", null); if (!KEPT || KEPT.v !== SOLV) KEPT = { v: SOLV, h: {} };
  function keep(h) { KEPT.h[h.id] = h.decs.map(d => d.solved ? d.text : 0); const k = Object.keys(KEPT.h); if (k.length > 4000) for (const x of k.slice(0, 500)) delete KEPT.h[x]; lsSet("rye-solved", KEPT); }
  function recall(h) { const k = KEPT.h[h.id]; if (!k || k.length !== h.decs.length) return; k.forEach((t, i) => { if (t) { h.decs[i].text = t; h.decs[i].solved = true; } }); h.solved = true; }
  const lvFree = () => !lv.running && !pfs.busy && !lib.busy && !lv.queue.some(j => j.status === "wait");
  async function solveAll() {
    if (TV.busy) return; TV.busy = true; const gen = TV.gen;
    try { for (const h of TV.hands) { if (TV.gen !== gen) break; if (!h.post || h.solved) continue; while (!lvFree()) { await new Promise(r => setTimeout(r, 1500)); if (TV.gen !== gen) return; }
      if (lv.resident) { lv.resident.status = "evicted"; lv.resident = null; }
      const jobMark = lv.running = { done: Promise.resolve(), H: h }; try { await solveHand(h); } catch (e) { h.err = String(e && (e.message || e.error) || e); } finally { if (lv.running === jobMark) lv.running = null; } h.solved = true; if (!h.err) keep(h); paintHand(h); lvPump(); } }
    finally { TV.busy = false; if (TV.gen !== gen) solveAll(); }
  }
  // ---- Anzeige: Hand und je Entscheidung nur die Action
  const RED = { h: "♥", d: "♦", s: "♠", c: "♣" }, cHtml = cs => cs.map(c => `<span class="tv-c${/[hd]/.test(c[1]) ? " r" : ""}">${c[0]}${RED[c[1]]}</span>`).join("");
  const handHtml = h => `<div class="tv-h"><span>${esc(h.time.slice(0, 5))} · ${POSNAME[h.P[h.hero]]} · ${bfmt(h.seats.find(s => s.name === h.hero).st)} BB</span><b>${cHtml(h.cards)}</b></div>` + h.decs.filter(d => d.text).map(d => `<div class="tv-d"><span>${d.si ? cHtml(d.si === 1 ? h.streets[1].board : h.streets[d.si].board.slice(-1)) : "Preflop"}</span><b>${esc(d.text)}</b></div>`).join("");
  let tvBox = null;
  function paintHand(h) { const e = tvBox && tvBox.querySelector(`[data-tv="${TV.hands.indexOf(h)}"]`); if (e) e.innerHTML = handHtml(h); }
  function renderTour() {
    if (!tvBox) { tvBox = document.createElement("div"); tvBox.id = "tResults"; tvBox.className = "sres"; (el("cResults") || el("sResults")).after(tvBox); }
    const hs = TV.hands.filter(h => h.decs && h.decs.some(d => d.text)); tvBox.hidden = !TV.hands.length; if (!TV.hands.length) return;
    tvBox.innerHTML = `<style>#tResults .tv-g{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:10px}#tResults .tv-x{border:1px solid var(--line,#ccc);border-radius:12px;padding:10px 12px}#tResults .tv-h,#tResults .tv-d{display:flex;justify-content:space-between;align-items:baseline;gap:10px}#tResults .tv-h{color:var(--muted);font-size:13px;margin-bottom:4px}#tResults .tv-d b{font-family:var(--font-display);font-size:24px;line-height:1.25}#tResults .tv-c{font-family:var(--font-mono);font-weight:700;margin-right:3px;color:var(--ink,inherit)}#tResults .tv-c.r{color:#c62828}</style><h2 class="cash-h">Turniere</h2>` +
      (!DATA || !DATA.length ? `<p class="hint">Entsperre zuerst deine Ranges unter „Mehr → Range-Charts → Turnier“.</p>` : `<div class="tv-g">${TV.hands.map((h, i) => hs.includes(h) ? `<div class="tv-x" data-tv="${i}">${handHtml(h)}</div>` : "").join("")}</div>`);
  }
  function runTour() { TV.gen++; context(TV.hands); if (DATA && DATA.length) { for (const h of TV.hands) if (!h.decs) try { analyze(h); recall(h); } catch (e) { h.err = String(e.message || e); h.decs = []; } } renderTour(); if (DATA && DATA.length) solveAll(); }
  function addTour(text, file) {
    const blocks = String(text).replace(/\r/g, "").split(/\n(?=(?:Poker|PokerStars) Hand #)/), rest = []; let n = 0;
    for (const b of blocks) { if (!isTour(b)) { rest.push(b); continue; } const h = parseTour(b, file); if (h && !TV.hands.some(x => x.id === h.id)) { TV.hands.push(h); n++; } }
    return { rest: rest.join("\n"), n };
  }
  if (typeof window.parseHH === "function" && typeof window.loadSessionFiles === "function") {
    const pHH = window.parseHH, load = window.loadSessionFiles;
    window.parseHH = (text, file) => readSummary(text) ? [] : pHH(addTour(text, file).rest, file);
    window.loadSessionFiles = async function (files) {
      const n0 = TV.hands.length; const r = await load.apply(this, arguments); const n = TV.hands.length - n0;
      if (n) { await window.RYE.ready; TV.hands.sort((a, b) => (a.date + a.time.padStart(8, "0") + a.id) < (b.date + b.time.padStart(8, "0") + b.id) ? -1 : 1); for (const h of TV.hands) h.decs = null; runTour(); const s = el("sStatusText"), other = sess.items.length || sessC.hands.length; if (s) sStatus("ok", (other ? s.textContent.replace(/\.$/, "") + " und " : "") + n + " Turnierhände."); }
      return r;
    };
    el("sClear") && el("sClear").addEventListener("click", () => { TV.hands = []; TV.gen++; renderTour(); });
  }
  // ==REVIEW-END==
  // ==VIDEO-BEGIN== Turniertische im Video: gleicher Tischleser wie Rush & Cash, aber eigene Antwort – nur die Action
  const VT = { mode: lsGet("rye-vmode", "auto"), by: {}, queue: [], busy: false };
  const vtTab = () => vr.multi || document.body.classList.contains("tm-on") ? vr.curTable || 0 : 0;
  const vtOn = () => VT.mode === "mtt" || VT.mode === "pko" || VT.mode === "auto" && (VT.by[vtTab()] || 0) > 1;
  const NAMES9 = ["UTG", "UTG+1", "UTG+2", "LJ", "HJ", "CO", "BTN", "SB", "BB"];
  // Ante im Pot, solange die Blinds noch vor den Spielern liegen: gibt es bei Turnieren, nicht bei Rush & Cash und nicht bei Spin & Gold
  function vtDetect(raw) {
    if (!raw || (raw.board || 0) > 0 || raw.pot == null) return; const s = raw.seats || [], b = s.map(x => +x.bet || 0), t = vtTab();
    if (!b.some(x => Math.abs(x - .5) < .03) || !b.some(x => x >= .97)) return;
    const dead = raw.pot - b.reduce((a, x) => a + x, 0), up = !raw.prize && (s.length > 6 || dead >= .17 && dead <= 2.2);
    VT.by[t] = Math.max(-6, Math.min(6, (VT.by[t] || 0) + (up ? 1 : Math.abs(dead) < .1 ? -1 : 0)));
  }
  // Stick und Kamera können ein laufendes Spiel zeigen: dort erst antworten, wenn die Hand vorbei ist (nur Auswertung, nie während des Spiels)
  const vtText = (H, d) => !(DATA && DATA.length) ? "Ranges entsperren" : vr.cam && !H.done && !H.heroFolded ? "…" : d.text || "–";
  // Tracker-Hand → gleiche Form wie eine Handhistorie, die offene Entscheidung als letzte Aktion
  function vtHand(H, d) {
    const n = H.order.length, P = {}; H.order.forEach((p, k) => { const left = n - 1 - k; P[p] = left === 0 ? -2 : left === 1 ? -1 : Math.min(6, left - 2); });
    const avg = H.slots.reduce((a, s) => a + s.start, 0) / H.slots.length, pko = VT.mode === "pko";
    const h = { id: H.id + H.cards + (H.table || 0), n, bb: 1, hero: H.heroPos, P, order: H.order.slice(), pko, S0: pko ? Math.max(5, avg * .4) : null, f: .4, seats: H.slots.map(s => ({ name: s.pos, st: s.start, bounty: null })), streets: [], cards: [H.cards.slice(0, 2), H.cards.slice(2, 4)].map(normCard), time: "" };
    let pot = H.ante || 0; const put = {}; const upto = d ? d.street : H.street;
    for (let si = 0; si <= upto; si++) {
      const st = H.streets[si], inS = {}; let level = 0; if (si === 0) { for (const [p, v] of [["SB", .5], ["BB", 1]]) if (P[p] != null) { inS[p] = v; put[p] = v; pot += v; } level = 1; }
      const cur = { name: ["Preflop", "Flop", "Turn", "River"][si], board: st.board.slice(), acts: [], pot, put: Object.assign({}, put) };
      const push = (w, t, to, allin) => { if (P[w] == null) return; const s = h.seats.find(x => x.name === w), a = { w, pos: P[w], potB: pot, lvl: level, inB: inS[w] || 0, left: s.st - (put[w] || 0), hero: w === h.hero, t }; if (to != null && to > (inS[w] || 0)) { const add = Math.min(to - (inS[w] || 0), a.left); inS[w] = (inS[w] || 0) + add; put[w] = (put[w] || 0) + add; pot += add; level = Math.max(level, inS[w]); } a.to = inS[w] || 0; a.allin = !!allin || s.st - (put[w] || 0) < .06; cur.acts.push(a); };
      const acts = d && si === d.street ? st.acts.slice(0, d.nActs) : st.acts;
      // gefoldet ist, wer schon beim ersten Bild keine Karten mehr hatte: Reihenfolge der Plätze einhalten
      const seq = si === 0 ? acts.map((a, i) => ({ a, i })).sort((x, y) => { const r0 = acts.findIndex(z => z.t === "raise" || z.t === "bet"), fx = x.a.t === "fold", fy = y.a.t === "fold"; return fx && fy || r0 >= 0 && (x.i > r0 && y.i > r0) ? x.i - y.i : H.order.indexOf(x.a.pos) - H.order.indexOf(y.a.pos) || x.i - y.i; }).map(x => x.a) : acts;
      for (const a of (si === 0 && acts.filter(a => a.t === "raise").length > 1 ? acts : seq)) push(a.pos, a.t, a.to, a.allin);
      if (d && si === d.street) push(h.hero, "fold");
      h.streets.push(cur);
    }
    const gone = new Set(h.streets.flatMap(s => s.acts.slice(0, -1).concat(s === h.streets[upto] ? [] : s.acts.slice(-1))).filter(a => a.t === "fold").map(a => a.w)), inn = h.order.filter(w => !gone.has(w)); h.post = upto > 0 && inn.length === 2 && inn.includes(h.hero) ? inn : null; h.rg = H.rg || (H.rg = {}); return h;
  }
  function vtDecide(H, d) {
    d.nActs = H.streets[d.street].acts.length; d.tv = true;
    try { const h = vtHand(H, d), st = h.streets[d.street], a = st.acts[st.acts.length - 1], k = st.acts.length - 1;
      if (d.street === 0) { const q = queryAt(h, k); d.text = q ? fixPre(h, a, decideIdx(DATA, q, clsOf(cardNo(h.cards[0]), cardNo(h.cards[1])))) : a.lvl - a.inB > .001 ? null : "Check"; d.q = q; }
      else if (st.board.length >= 3 && st.board.every(Boolean)) { d.text = quickPost(h, d.street, a); if (h.post) { h.decs = [{ si: d.street, k, a, name: st.name, text: d.text, vd: d }]; VT.queue = VT.queue.filter(x => x.id !== h.id); VT.queue.push(h); vtPump(); } }
    } catch (e) { d.err = String(e && e.stack || e); }
  }
  async function vtPump() {
    if (VT.busy) return; VT.busy = true;
    try { while (VT.queue.length) { while (!lvFree() || TV.busy && lv.running) await new Promise(r => setTimeout(r, 400)); const h = VT.queue.pop(); const mark = lv.running = { done: Promise.resolve(), H: h }; if (lv.resident) { lv.resident.status = "evicted"; lv.resident = null; }
      try { await solveHand(h); } catch (e) {} finally { if (lv.running === mark) lv.running = null; } for (const d of h.decs) if (d.solved && d.vd) { d.vd.text = d.text; d.vd.solved = true; } if (vr.cur && vr.cur.cash) window.renderVPanel(vr.cur); renderTimeline(); if (typeof tmRender === "function") tmRender(true); } } finally { VT.busy = false; }
  }
  const vtCards = H => cHtml([H.cards.slice(0, 2), H.cards.slice(2, 4)].map(normCard));
  function vtInstall() {
    if (typeof window.cashFrame !== "function" || typeof CASH === "undefined" || typeof ct === "undefined") return;
    CASH.POST_ORDER.splice(CASH.POST_ORDER.indexOf("UTG") + 1, 0, "UTG+1", "UTG+2", "LJ");
    const o = { pos: CASH.posNames, cls: CASH.classify, ev: CASH.evaluate, frame: window.cashFrame, panel: window.renderVPanel, row: window.cashTimelineRow, seats: window.cashSeatsFromRaw, read: window.handleRead, field: window.tmField, quad: window.quadField, bar: window.mtBar, lvS: window.lvStart, lvT: window.lvTurnStart, lvN: window.lvNeed };
    CASH.posNames = n => n > 6 ? NAMES9.filter(x => n >= 9 || x !== "UTG+2" && (n === 8 || x !== "UTG+1")) : o.pos(n);
    CASH.classify = function () { return vtOn() ? { none: false, tv: true } : o.cls.apply(this, arguments); };
    CASH.evaluate = function (ctx) { return ctx && ctx.tv ? { tv: true, notes: [] } : o.ev.apply(this, arguments); };
    window.lvStart = H => H.tv ? (H.lvStarted = true) : o.lvS(H); window.lvTurnStart = H => H.tv ? void 0 : o.lvT(H); window.lvNeed = (H, d) => H.tv ? void 0 : o.lvN(H, d);
    window.cashSeatsFromRaw = raw => { // Heads-up kennt der Rush-&-Cash-Leser nicht
      const S = o.seats(raw); if (S || !vtOn()) return S; const s = (raw.seats || []).filter(x => typeof x.stack === "number"); if (s.length !== 2) return S;
      const hi = Math.max(0, s.findIndex(x => x.hero)), two = [s[hi], s[1 - hi]]; let d = two.findIndex(x => x.dealer); if (d < 0) d = two.findIndex(x => Math.abs((x.bet || 0) - .5) < .02); if (d < 0) return S;
      return { n: 2, seats: two.map((x, i) => ({ pos: i === d ? "SB" : "BB", stack: x.stack, bet: x.bet || 0, cards: x.cards !== false, hero: i === 0, ang: x.ang })), heroPos: d === 0 ? "SB" : "BB", notes: [], order: ["SB", "BB"] };
    };
    // Turniertische jeder Größe gehen an den Handtracker, auch zu zweit, zu dritt und im Tischmodus mit mehreren Tischen
    window.handleRead = function (r, t, manual) {
      if (r && r.ok && r.raw) { vtDetect(r.raw); if (vtOn()) { const raw = r.raw, T = vtTab(); if (raw.seats.length < 2) return; vr.seatHist = (vr.seatHist || []).concat(raw.seats.length).slice(-12); vr.game = "cash"; vr.pending = null; if (vr.tables[T]) vr.tables[T].tour = true; return window.cashFrame(raw, t, manual); } if (vr.tables[vtTab()]) vr.tables[vtTab()].tour = false; }
      return o.read.apply(this, arguments);
    };
    const vtLast = i => { for (let j = vr.spots.length - 1; j >= 0; j--) { const s = vr.spots[j]; if ((s.table || 0) === i && s.cash && s.H.tv) return s; } return null; };
    const vtBoard = sp => sp.d.street ? sp.H.streets[sp.d.street].board.filter(Boolean).map(normCard) : [];
    window.tmField = function (i) {
      const T = vr.tables[i]; return T && T.tour ? box(i, vtLast(i), "tmf", "tmf-head") : o.field.apply(this, arguments);
    };
    const box = (i, sp, cls, head) => { const b = sp ? vtBoard(sp) : []; return `<div class="${cls} idle"><div class="${head}"><b>Tisch ${i + 1}</b></div>${sp ? `<div class="tv-v"><div>${vtCards(sp.H)}${b.length ? `<span class="tv-b">${cHtml(b)}</span>` : ""}</div><div class="tv-a">${esc(vtText(sp.H, sp.d))}</div></div>` : `<p class="muted">Turnier erkannt</p>`}</div>`; };
    if (o.quad) window.quadField = function (i) { const T = vr.tables[i]; return T && T.tour ? box(i, vtLast(i), "qfield", "qf-head") : o.quad.apply(this, arguments); };
    window.mtBar = function () { const r = o.bar.apply(this, arguments), bar = el("vTabBar"); if (bar && !bar.hidden) bar.querySelectorAll("[data-vtc]").forEach(b => { const sp = vr.spots[+b.dataset.vtc]; if (!sp || !sp.cash || !sp.H.tv) return; const x = vtBoard(sp); b.innerHTML = `<b>Tisch ${(sp.table || 0) + 1}</b><span>${vtCards(sp.H)}${x.length ? " · " + cHtml(x) : ""}</span><b>${esc(vtText(sp.H, sp.d))}</b>`; }); return r; };
    window.cashFrame = function (raw, t, manual) {
      if (!vtOn()) return o.frame(raw, t, manual);
      if (ct.hand) ct.hand.tv = true; const r = o.frame(raw, t, manual), H = ct.hand; if (!H) return r;
      if (!H.tv) H.tv = true;
      if (H.street === 0 && raw.pot != null) { const dead = raw.pot - (raw.seats || []).reduce((a, x) => a + (+x.bet || 0), 0); if (dead > .3 && dead < 2.5) H.ante = dead; }
      let fresh = false; for (const d of H.decs) if (!d.tv) { vtDecide(H, d); fresh = true; } if (fresh) { window.renderVPanel(vr.cur); renderTimeline(); }
      const l = el("vLive"); if (l) l.textContent = l.textContent.replace("Rush & Cash erkannt", "Turnier erkannt").replace("6-max-Tisch", "Turniertisch");
      return r;
    };
    window.renderVPanel = function (sp) {
      if (!(sp && sp.cash && sp.H.tv)) return o.panel.apply(this, arguments);
      const m = el("vMultiWrap"); if (m) m.hidden = true; const H = sp.H, d = sp.d, b = d.street ? H.streets[d.street].board.filter(Boolean).map(normCard) : [];
      el("vPanel").innerHTML = `<div class="tv-v"><div>${vtCards(H)}${b.length ? `<span class="tv-b">${cHtml(b)}</span>` : ""}</div><div class="tv-a">${esc(vtText(H, d))}</div></div>`;
    };
    window.cashTimelineRow = function (sp, tr) {
      if (!sp.H.tv) return o.row.apply(this, arguments);
      tr.innerHTML = `<td class="mono">${Math.floor(sp.t / 60)}:${String(Math.floor(sp.t % 60)).padStart(2, "0")}</td><td>${["Preflop", "Flop", "Turn", "River"][sp.d.street]}</td><td>${vtCards(sp.H)}</td><td class="mono">${esc(sp.H.heroPos)}</td><td colspan="4"><b>${esc(vtText(sp.H, sp.d))}</b></td>`;
    };
    const wrap = el("vPanel"); if (wrap && !el("vtMode")) { const s = document.createElement("div"); s.className = "vtmode"; s.innerHTML = `<style>.vtmode{margin:0 0 10px}.tv-v{text-align:center;padding:14px 6px}.tv-v .tv-c{font-family:var(--font-mono);font-weight:700;font-size:20px;margin-right:4px}.tv-c.r{color:#c62828}.tv-b{margin-left:16px}.tv-a{font-family:var(--font-display);font-weight:700;font-size:64px;line-height:1.1;margin-top:6px}</style><label class="field" for="vtMode">Tischart<select id="vtMode"><option value="auto">automatisch</option><option value="mtt">Turnier</option><option value="pko">Turnier mit Bounty (PKO)</option><option value="cash">Rush &amp; Cash / Spin &amp; Gold</option></select></label>`; wrap.before(s); el("vtMode").value = VT.mode; el("vtMode").onchange = e => { VT.mode = e.target.value; lsSet("rye-vmode", VT.mode); }; }
  }
  try { vtInstall(); } catch (e) { console.warn("Turnier-Video:", e); }
  // ==VIDEO-END==
  window.renderCashCharts();
})();
