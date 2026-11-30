// Leilão FFWS online: o servidor manda em tudo (relógio, lances, trocas, campeonato).
const express = require("express"), http = require("http"), fs = require("fs"), path = require("path");
const { randomBytes, createHash, timingSafeEqual } = require("node:crypto");
const { Server } = require("socket.io");
const PUB = path.join(__dirname, "public"), THEMES = require("./data/themes.json"), DATA = {};
for (const id of Object.keys(THEMES)) DATA[id] = require(`./data/${id}.json`);
const app = express(), srv = http.createServer(app), io = new Server(srv);
app.use(express.static(PUB));
const nz = s => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
app.get("/api/data", (q, r) => { // fotos: public/photos/<tema>/{jogadores,coaches,analistas}/NOME.png
  const photos = {};
  for (const id in THEMES) {
    photos[id] = { p: {}, c: {}, a: {} };
    for (const [k, dir] of [["p", "jogadores"], ["c", "coaches"], ["a", "analistas"]]) {
      try { fs.readdirSync(path.join(PUB, "photos", id, dir)).forEach(f => { if (/\.(png|jpe?g|webp)$/i.test(f)) photos[id][k][nz(path.parse(f).name)] = `/photos/${id}/${dir}/${encodeURIComponent(f)}`; }); } catch {}
    }
  }
  r.json({ themes: THEMES, teams: Object.fromEntries(Object.entries(DATA).map(([id, d]) => [id, d.teams])), photos, catalog: Object.fromEntries(Object.entries(DATA).map(([id,d])=>[id, [["p",d.players],["c",d.coaches],["a",d.analysts]].flatMap(([k,items])=>items.map(({n,team,role,fl})=>({n,team,k,role:role||(k==="c"?"COACH":"ANALISTA"),fl}))) ])) });
});

const MAPS = ["Bermuda", "Kalahari", "Nexterra", "Solara"], rooms = Object.create(null), MAXT = 14;
const storeDir = process.env.FFWS_DATA_DIR || path.join(__dirname, "var");
const storeFile = path.join(storeDir, "site.json");
let site = { notice: null, overrides: {}, feedback: [] };
if (fs.existsSync(storeFile)) site = { ...site, ...JSON.parse(fs.readFileSync(storeFile, "utf8")) };
const playerKey = (theme, index) => theme + ":" + index;
for (const [theme, data] of Object.entries(DATA)) data.players.forEach((p, i) => {
  if (Object.hasOwn(site.overrides, playerKey(theme, i))) p.r = site.overrides[playerKey(theme, i)];
});
function saveSite(next) {
  fs.mkdirSync(storeDir, { recursive: true });
  fs.writeFileSync(storeFile + ".tmp", JSON.stringify(next), { mode: 0o600 });
  fs.renameSync(storeFile + ".tmp", storeFile);
  site = next;
}
const digest = value => createHash("sha256").update(value).digest();
const adminNick = process.env.ADMIN_NICK;
const adminPassword = process.env.ADMIN_PASSWORD;
const adminAttempts = new Map();
const feedbackAttempts = new Map();
function rateLimit(map, key, max, window) {
  const now = Date.now();
  const item = map.get(key);
  if (!item || item.until <= now) {
    map.set(key, { count: 1, until: now + window });
    return false;
  }
  return ++item.count > max;
}
setInterval(() => {
  for (const map of [adminAttempts, feedbackAttempts]) {
    for (const [key, item] of map) if (item.until <= Date.now()) map.delete(key);
  }
}, 60000).unref();
const bounded = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
const participants = r => r.members.filter(m => !m.spectator);
const availableTeam = r => r.teams.find(t => !t.sid);
function claimTeam(r, m, t) {
  m.tid = t.id;
  m.logo = t.logo;
  t.sid = m.sid;
  t.name = m.name;
  r.cur?.pass.delete(t.id);
}
function removeMember(r, m) {
  clearTimeout(m.grace);
  r.members = r.members.filter(y => y !== m);
  const t = r.teams[m.tid];
  if (t) {
    t.name = t.logo;
    t.sid = null;
    t.greed = .65 + Math.random() * .7;
    r.offers = r.offers.filter(o => o.from !== t.id && o.to !== t.id);
  }
  chatAdd(r, { system: true, text: m.name + " saiu da sala." });
  electHost(r);
  if (r.members.length) return push(r);
  clearInterval(r.iv);
  clearTimeout(r.to);
  clearTimeout(r.ch?.nextTimer);
  r.ch = null;
  delete rooms[r.code];
}
function electHost(r) {
  const connected = m => io.sockets.sockets.has(m.sid);
  if (participants(r).some(m => m.sid === r.host && connected(m))) return;
  const next = participants(r).find(connected);
  if (next) r.host = next.sid;
  else if (!participants(r).length) {
    const watcher = r.members.find(connected);
    if (!watcher) return;
    watcher.spectator = false;
    if (r.st === "lobby") watcher.logo = freeLogo(r, watcher);
    else claimTeam(r, watcher, availableTeam(r));
    r.host = watcher.sid;
  }
}
const sh = a => a.map(x => [Math.random(), x]).sort((x, y) => x[0] - y[0]).map(x => x[1]);
const R = a => a[Math.floor(Math.random() * a.length)];
const clean = s => String(s || "").replace(/[<>&"'`]/g, "").trim().slice(0, 18);
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const mkCode = () => { let c; do c = Array.from({ length: 4 }, () => R(CODE_LETTERS)).join(""); while (rooms[c]); return c; };
const cap = d => Math.min(MAXT,d.teams.length,Math.floor(d.players.length/5),d.coaches.length,d.analysts.length);
const filled = t => t.p.length + (t.c ? 1 : 0) + (t.a ? 1 : 0);
const maxBid = t => t.budget - (t.sob ? 0 : 6 - filled(t)); // reserva R$ 1 por vaga que falta
const elig = (t, i) => i.k == "p" ? t.p.length < 5 : i.k == "c" ? !t.c : !t.a;
const bonus = (t, p) => p.k == "p" && p.team && ((t.c && t.c.team == p.team) || (t.a && t.a.team == p.team)) ? 2 : 0; // coach/analista do mesmo time: +2
const er = (t, p) => p.r + bonus(t, p);
const str = t => t.p.slice(0, 4).reduce((s, p) => s + er(t, p), 0) / 4 + new Set(t.p.slice(0, 4).map(p => p.role)).size * 1.5 + (t.c ? t.c.r * .08 : 0) + (t.a ? t.a.r * .05 : 0) + (t.p[4] ? er(t, t.p[4]) * .05 : 0);
const val = (b, i) => Math.round(Math.pow(Math.max(i.r - 62, 0) / 34, 1.5) * 26 * b.greed * (i.k == "p" ? 1 : .55)) + 1;
const nm = (r, id) => r.teams[id].name;
const dat = r => DATA[r.cfg.theme];

// ---------- o que cada pessoa enxerga ----------
function view(r, m) {
  const hide = r.cfg.hideOver, hp = (t, p) => p && { ...p, r: hide ? null : er(t, p), b: hide ? 0 : bonus(t, p) }, hs = s => s && { ...s, r: hide ? null : s.r };
  const o = { mi: r.members.indexOf(m), code: r.code, st: r.st, host: m.sid == r.host, cfg: r.cfg, spectator: !!m.spectator, me: m.tid ?? -1, members: r.members.map(x => ({ id: x.sid, name: x.name, logo: x.logo, host: x.sid == r.host, ready: !!x.ready, spectator: !!x.spectator, connected: io.sockets.sockets.has(x.sid) })) };
  if (r.st == "lobby") { o.chat = r.chat || []; return o; }
  o.teams = r.teams.map(t => ({ id: t.id, name: t.name, logo: t.logo, budget: t.budget, n: filled(t), bot: !t.sid, mb: maxBid(t), p: t.p.map(p => hp(t, p)), c: hs(t.c), a: hs(t.a), s: r.st == "auction" || hide ? null : +str(t).toFixed(1) }));
  if (r.st == "auction") {
    const c = r.cur;
    o.cur = c && { it: hs(c.it), bid: c.bid, by: c.by ? c.by.id : null, left: Math.max(0, c.end - Date.now()), pass: [...c.pass] };
    o.idx = r.idx; o.n = r.queue.length; o.sale = r.sale; o.sob = !!r.sob;
  }
  if (r.st == "sobras") o.left = r.left.map(hs);
  if (r.st == "squad") {
    const find = (id, ids) => { const t = r.teams[id], p = t.p.find(x => x.id == ids); return p && hp(t, p); };
    o.offers = r.offers.map(f => ({ id: f.id, from: f.from, to: f.to, give: find(f.from, f.gid), want: find(f.to, f.wid) })).filter(f => (f.from == m.tid || f.to == m.tid) && f.give && f.want);
  }
  if (r.st == "champ") { const c = r.ch; o.ch = { mode: c.mode || "4v4", q: c.q, auto: c.auto, fmt: c.fmt, gr: c.gr, T: c.T, hist: c.hist, last: c.last, S: c.S.map(s => s.n), si: c.si, champ: c.si >= c.S.length ? champion(r) : null, busy: c.busy }; }
  return o;
}
function chatAdd(r, entry) { r.chat = [...(r.chat || []), {...entry, time: Date.now()}].slice(-80); }
const push = r => r.members.forEach(m => io.to(m.sid).emit("state", view(r, m)));
const listOpen = () => Object.values(rooms).filter(r => r.cfg.open).map(r => ({
  code: r.code, host: r.members.find(m => m.sid === r.host)?.name, n: participants(r).length,
  total: r.cfg.total, theme: r.cfg.theme, started: r.st !== "lobby"
}));
const freeLogo = (r, m) => { const used = new Set(r.members.filter(x => x != m).map(x => x.logo)); const ts = dat(r).teams; if (m && m.logo && !used.has(m.logo) && ts.some(t => t.n == m.logo)) return m.logo; return (ts.find(t => !used.has(t.n)) || ts[0]).n; };

// ---------- leilão ----------
function startAuction(r) {
  const D = dat(r), N = r.cfg.total, people = participants(r), hum = people.length, used = new Set(people.map(m => m.logo));
  const bots = sh(D.teams.map(t => t.n).filter(n => !used.has(n)));
  r.teams = [...people.map((m, i) => (m.tid = i, { id: i, name: m.name, logo: m.logo, sid: m.sid })),
    ...Array.from({ length: N - hum }, (_, i) => ({ id: hum + i, name: bots[i], logo: bots[i], greed: .65 + Math.random() * .7 }))]
    .map(t => ({ ...t, budget: 100, p: [], c: null, a: null }));
  const pl = (k, a, n) => sh(a).slice(0, n).map(x => ({ ...x, k, id: k + x.n + x.team, role: k == "p" ? x.role : k == "c" ? "COACH" : "ANALISTA" }));
  r.queue = sh([...pl("p", D.players, N * 7), ...pl("c", D.coaches, Math.min(D.coaches.length, N + 3)), ...pl("a", D.analysts, Math.min(D.analysts.length, N + 3))]);
  Object.assign(r, { st: "auction", left: [], idx: 0, cur: null, tk: 0, sob: 0, sale: null, offers: [], oid: 0, sid: 0 });
  runAuction(r);
}
function runAuction(r) { clearInterval(r.iv); r.iv = setInterval(() => tick(r), 100); next(r); }
function next(r) {
  while (r.idx < r.queue.length) {
    const it = r.queue[r.idx++];
    if (r.teams.some(t => elig(t, it) && maxBid(t) >= 1)) { r.cur = { it, bid: 0, by: null, pass: new Set(), end: Date.now() + 10000 }; return push(r); }
    r.left.push(it);
  }
  clearInterval(r.iv);
  const vac = r.teams.some(t => r.left.some(it => elig(t, it)));
  if (!r.sob && vac) { r.st = "sobras"; return push(r); }
  fill(r); r.st = "squad"; push(r);
}
function bid(r, t, a) { const c = r.cur; c.bid = a; c.by = t; c.end = Math.max(c.end, Date.now() + 4000); push(r); }
const done = (r, c) => !r.teams.some(t => t != c.by && elig(t, c.it) && maxBid(t) > c.bid && !c.pass.has(t.id));
function tick(r) {
  const c = r.cur; if (!c) return;
  if (++r.tk % 30 == 0) push(r); // reenvia o relógio de tempos em tempos
  if (Math.random() < .09) {
    const b = R(r.teams.filter(t => !t.sid && elig(t, c.it) && t != c.by && !c.pass.has(t.id)));
    if (b) { const m = Math.min(val(b, c.it), maxBid(b)); if (c.bid + 1 <= m) bid(r, b, c.bid + (c.bid + 2 <= m && Math.random() < .3 ? 2 : 1)); else { c.pass.add(b.id); push(r); } }
  }
  if (c.end - Date.now() <= 0 || done(r, c)) {
    const { it, bid: p, by } = c; r.cur = null;
    if (by) { by.budget -= p; it.k == "p" ? by.p.push(it) : by[it.k] = it; r.sale = { id: ++r.sid, n: it.n, to: by.name, p }; }
    else { r.left.push(it); r.sale = { id: ++r.sid, n: it.n, to: null, p: 0 }; }
    push(r); r.to = setTimeout(() => next(r), 1000);
  }
}
function fill(r) { // quem não fechou o time recebe as sobras
  r.teams.forEach(t => {
    for (const k of ["p", "c", "a"]) while (k == "p" ? t.p.length < 5 : !t[k]) {
      const i = r.left.findIndex(x => x.k == k); if (i < 0) break;
      const it = r.left.splice(i, 1)[0]; k == "p" ? t.p.push(it) : t[k] = it;
    }
    const rates = [...t.p, t.c, t.a].filter(Boolean).map(item => item.r);
    const base = dat(r).players;
    const average = values => Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
    const rating = average(rates.length ? rates : base.map(p => p.r));
    const fictional = (k, slot, role) => ({
      id: "fictional:" + t.id + ":" + k + ":" + slot, k, n: "Fictício " + slot,
      team: "", role, r: rating, fictional: true
    });
    const roles = ["RUSHER", "RIFLER", "SUPPORT", "SNIPER", "BOMBER"];
    while (t.p.length < 5) t.p.push(fictional("p", t.p.length + 1, roles[t.p.length]));
    if (!t.c) t.c = fictional("c", 6, "COACH");
    if (!t.a) t.a = fictional("a", 7, "ANALISTA");
    if (!t.arr) t.p.sort((a, b) => er(t, b) - er(t, a));
  });
}

// ---------- campeonato 4v4 (Clash Squad, 11 rounds, vence quem fizer 6) ----------
const rank = (c, ids) => ids.slice().sort((x, y) => c.T[y].p - c.T[x].p || (c.T[y].mw-c.T[y].ml)-(c.T[x].mw-c.T[x].ml) || (c.T[y].rw - c.T[y].rl) - (c.T[x].rw - c.T[x].rl));
function rounds(ids) {
  const a = [...ids]; if (a.length % 2) a.push(null);
  const n = a.length, o = [];
  for (let r = 0; r < n - 1; r++) { o.push(Array.from({ length: n / 2 }, (_, i) => [a[i], a[n - 1 - i]]).filter(p => p[0] != null && p[1] != null)); a.splice(1, 0, a.pop()); }
  return o;
}
const res = (c, x) => x == null ? null : typeof x == "number" ? x : x[0] == "W" ? c.W[x.slice(1)] : x[0] == "L" ? c.L[x.slice(1)] : rank(c, c.gr[x[0] == "A" ? 0 : 1])[x[1] - 1];
function mkChamp(r, fmt) {
  const c = { fmt, si: 0, W: {}, L: {}, hist: [], last: null, gr: [], T: {}, busy: 0 };
  r.teams.forEach(t => c.T[t.id] = { p: 0, sw: 0, sl: 0, rw: 0, rl: 0, mw: 0, ml: 0 });
  const ids = sh(r.teams.map(t => t.id)), N = ids.length, S = []; let id = 0;
  const g = (a, b, bo, t) => ({ id: ++id, a, b, bo, t });
  if (fmt == "liga") c.gr = [ids];
  if (fmt == "misto") c.gr = [ids.slice(0, Math.ceil(N / 2)), ids.slice(Math.ceil(N / 2))];
  if (fmt != "copa") { const Rr = c.gr.map(rounds); for (let i = 0; i < Math.max(...Rr.map(x => x.length)); i++) S.push({ n: `${fmt == "liga" ? "Rodada" : "Grupos: rodada"} ${i + 1}`, gs: Rr.flatMap(x => (x[i] || []).map(([a, b]) => g(a, b, 3, 1))) }); }
  if (fmt == "copa") {
    let sz = 1; while (sz < N) sz *= 2;
    const L = [...ids, ...Array(sz - N).fill(null)]; let k = sz / 2, cur = Array.from({ length: k }, (_, i) => g(L[i], L[sz - 1 - i], k == 1 ? 5 : 3));
    for (;;) {
      S.push({ n: k == 1 ? "Final" : k == 2 ? "Semifinais" : k == 4 ? "Quartas de final" : `Rodada de ${k * 2}`, gs: cur });
      if (k == 1) break; k /= 2; const p = cur;
      cur = Array.from({ length: k }, (_, i) => g("W" + p[2 * i].id, "W" + p[2 * i + 1].id, k == 1 ? 5 : 3));
    }
  }
  if (fmt == "misto") {
    if (N == 8) { // chave oficial do FFCM (upper/lower), G1 a G10
      const a = g("A1", "B2", 3), b = g("B1", "A2", 3), cc = g("B3", "A4", 3), d = g("A3", "B4", 3), e = g("W" + cc.id, "L" + a.id, 3), f = g("W" + d.id, "L" + b.id, 3);
      const s2 = g("W" + e.id, "W" + f.id, 3), s1 = g("W" + a.id, "W" + b.id, 5), l = g("W" + s2.id, "L" + s1.id, 5), fi = g("W" + s1.id, "W" + l.id, 5);
      S.push({ n: "Finais: dia 1 (G1 a G4)", gs: [a, b, cc, d] }, { n: "Finais: dia 2 (G5 e G6)", gs: [e, f] }, { n: "Finais: G7 e G8", gs: [s2, s1] }, { n: "Finais: G9", gs: [l] }, { n: "Grande final (G10)", gs: [fi] });
    } else { const a = g("A1", "B2", 5), b = g("B1", "A2", 5); S.push({ n: "Semifinais", gs: [a, b] }, { n: "Grande final", gs: [g("W" + a.id, "W" + b.id, 5)] }); }
  }
  c.S = S; return c;
}
function series(r, a, b, bo) {
  const need = (bo + 1) / 2, m = sh(MAPS), mp = bo == 5 ? [...m.slice(0, 3), ...sh(MAPS).slice(0, 2)] : m;
  let wa = 0, wb = 0, ta = 0, tb = 0; const gs = [];
  while (wa < need && wb < need) {
    const x = (str(r.teams[a]) - str(r.teams[b])) / 10 + (Math.random() - .5) * .8, p = 1 / (1 + Math.exp(-x));
    let ra = 0, rb = 0; while (ra < 6 && rb < 6) Math.random() < p ? ra++ : rb++;
    ra > rb ? wa++ : wb++; ta += ra; tb += rb; gs.push(`${mp[gs.length]} ${ra}-${rb}`);
  }
  return { wa, wb, ta, tb, gs };
}

// ---------- mapa aberto (battle royale) ----------
const PTS = [12, 9, 8, 7, 6, 5, 4, 3, 2, 1]; // 11º e 12º valem 0; cada abate vale 1
const brRank = c => Object.keys(c.T).map(Number).sort((x, y) => c.T[y].p - c.T[x].p || c.T[y].w - c.T[x].w || c.T[y].k - c.T[x].k);
function mkBR(r, fmt, q) { // "pc" = pontos corridos (q quedas) | "cr" = Champion Rush (quedas infinitas)
  const c = { mode: "br", fmt, q, si: 0, hist: [], last: null, gr: [], T: {}, busy: 0, win: null, S: [] };
  r.teams.forEach(t => c.T[t.id] = { p: 0, place: 0, k: 0, w: 0, act: 0 });
  for (let i = 0; i < (fmt == "pc" ? q : 1); i++) c.S.push({ n: `Queda ${i + 1}` });
  return c;
}
function queda(r, c) {
  const n = c.si + 1, alive = r.teams.map(t => ({ t, p: str(t) * (.8 + Math.random() * .4) })).sort((a, b) => a.p - b.p), N = alive.length, ev = [], pl = {}, kills = {};
  r.teams.forEach(t => kills[t.id] = 0);
  const starters = t => t.p.slice(0, 4);
  for (let i = 0; i < N - 1; i++) {
    const v = alive.shift(), tot = alive.reduce((s, x) => s + x.p, 0); pl[v.t.id] = N - i;
    for (const vp of starters(v.t)) { // cada titular do esquadrão eliminado cai para um jogador de outro esquadrão
      let z = Math.random() * tot; const k = alive.find(x => (z -= x.p) < 0) || alive[0], kp = R(starters(k.t));
      kills[k.t.id]++; ev.push({ t: "k", kt: k.t.id, kp: kp.n, vt: v.t.id, vp: vp.n });
    }
  }
  const w = alive[0].t; pl[w.id] = 1;
  const rush = c.fmt == "cr" && c.T[w.id].act > 0; // só vence quem ativou em uma queda anterior
  r.teams.forEach(t => { const x = c.T[t.id], pp = PTS[pl[t.id] - 1] || 0; x.place += pp; x.p += pp + kills[t.id]; x.k += kills[t.id]; if (pl[t.id] == 1) x.w++; });
  ev.push({ t: "b", team: w.id });
  if (c.fmt == "cr") {
    if (rush) { c.win = w.id; ev.push({ t: "w", team: w.id, q: n }); }
    else {
      r.teams.forEach(t => { const x = c.T[t.id]; if (!x.act && x.p >= 110) { x.act = n; ev.push({ t: "a", team: t.id, q: n, pts: x.p }); } });
      if (n >= 60) c.win = brRank(c)[0]; // trava de segurança
    }
    if (c.win == null && c.si + 1 >= c.S.length) c.S.push({ n: `Queda ${n + 1}` });
  }
  return ev;
}
function champion(r) { const c = r.ch; if (c.mode == "br") return c.fmt == "cr" ? c.win : brRank(c)[0]; const l = c.S[c.S.length - 1].gs; return c.fmt == "liga" ? rank(c, c.gr[0])[0] : c.W[l[l.length - 1].id]; }
function play(r) {
  const c = r.ch; if (c.busy || c.si >= c.S.length) return; c.busy = 1; push(r);
  const s = c.S[c.si], br = c.mode == "br", ev = br ? queda(r, c) : [];
  (s.gs || []).forEach(x => {
    const a = res(c, x.a), b = res(c, x.b);
    if (a == null || b == null) { const w = a ?? b; c.W[x.id] = w; ev.push({ t: "bye", team: w }); return; }
    const q = series(r, a, b, x.bo), w = q.wa > q.wb ? a : b, l = w == a ? b : a;
    c.W[x.id] = w; c.L[x.id] = l;
    if (x.t) { c.T[a].mw+=q.wa; c.T[a].ml+=q.wb; c.T[b].mw+=q.wb; c.T[b].ml+=q.wa; c.T[a].rw += q.ta; c.T[a].rl += q.tb; c.T[b].rw += q.tb; c.T[b].rl += q.ta; c.T[w].p += 3; c.T[w].sw++; c.T[l].sl++; }
    ev.push({ t: "s", a, b, wa: q.wa, wb: q.wb, gs: q.gs, bo: x.bo });
  });
  const ms = br ? 260 : 650;
  io.to(r.code).emit("feed", { n: s.n, ev, ms });
  setTimeout(() => {
    if (!rooms[r.code] || r.ch != c) return;
    if (c.last) c.hist.unshift({ n: c.last.n, ev: br ? c.last.ev.filter(e => e.t != "k") : c.last.ev });
    c.last = { n: s.n, ev }; c.si++; c.busy = 0; push(r);
    if (c.auto && c.si < c.S.length) c.nextTimer = setTimeout(() => { if (r.ch === c && c.auto) play(r); }, 15000);
  }, ev.length * ms + 3000);
}

// ---------- conexões ----------
io.on("connection", s => {
  const ctx = () => { const r = rooms[s.data.room]; const m = r && r.members.find(x => x.sid == s.id); return m && {r,m}; };
  const host = () => { const x = ctx(); return x && x.r.host == s.id ? x.r : null; };
  const enter = (r, name, spectator = false, team) => {
    const m = { token: randomBytes(32).toString("hex"), sid: s.id, name: clean(name) || "Técnico", ready: false, spectator };
    if (team) claimTeam(r, m, team);
    else if (!spectator) m.logo = freeLogo(r, m);
    r.members.push(m);
    chatAdd(r, { system: true, text: m.name + " entrou na sala." });
    r.cfg.total = Math.max(r.cfg.total, participants(r).length);
    s.join(r.code);
    s.data.room = r.code;
    s.emit("session", { code: r.code, token: m.token });
    electHost(r);
    push(r);
  };
  s.on("resume", (payload) => {
    if (ctx()) return;
    const { code, token } = payload || {};
    const r = typeof code === "string" && rooms[code];
    const m = r && typeof token === "string" && r.members.find(x => x.token === token);
    if (!m || io.sockets.sockets.has(m.sid)) return s.emit("resumeFailed");
    const old = m.sid;
    clearTimeout(m.grace);
    m.sid = s.id;
    if (r.host === old) r.host = s.id;
    const t = r.teams[m.tid];
    if (t) t.sid = s.id;
    s.join(r.code);
    s.data.room = r.code;
    electHost(r);
    push(r);
  });
  s.on("leaveRoom", () => {
    const x = ctx();
    if (!x) return;
    s.leave(x.r.code);
    s.data.room = null;
    removeMember(x.r, x.m);
    s.emit("leftRoom");
  });
  s.on("list", () => s.emit("rooms", listOpen()));
  s.emit("notice", site.notice);
  const ip = s.handshake.address;
  const adminPlayers = () => Object.fromEntries(Object.entries(DATA).map(([theme, data]) => [
    theme, data.players.map(({ n, team, r }) => ({ n, team, r }))
  ]));
  function commit(next, event) {
    try { saveSite(next); }
    catch (err) { console.error("Falha ao gravar dados do site:", err.message); s.emit(event, false); return false; }
    return true;
  }
  s.on("adminLogin", payload => {
    const { nick, password } = payload || {};
    const limited = rateLimit(adminAttempts, ip, 8, 60000);
    s.data.admin = !limited && !!adminNick && !!adminPassword &&
      typeof nick === "string" && nick.length <= 128 && typeof password === "string" && password.length <= 1024 &&
      timingSafeEqual(digest(nick), digest(adminNick)) && timingSafeEqual(digest(password), digest(adminPassword));
    s.emit("adminResult", s.data.admin);
    if (s.data.admin) s.emit("adminData", { notice: site.notice, feedback: site.feedback, players: adminPlayers() });
  });
  s.on("adminLogout", () => { s.data.admin = false; });
  s.on("adminNotice", payload => {
    if (!s.data.admin) return;
    const title = bounded(payload?.title, 80);
    const description = bounded(payload?.description, 600);
    if (payload !== null && (!title || !description)) return s.emit("adminSaved", false);
    const notice = payload === null ? null : { title, description };
    if (!commit({ ...site, notice }, "adminSaved")) return;
    io.emit("notice", notice);
    s.emit("adminSaved", true);
  });
  s.on("adminOvr", payload => {
    if (!s.data.admin) return;
    const { theme, index, rating } = payload || {};
    const player = typeof theme === "string" && Object.hasOwn(DATA, theme) && Number.isInteger(index) && DATA[theme].players[index];
    if (!player || !Number.isInteger(rating) || rating < 1 || rating > 100) return s.emit("adminSaved", false);
    const overrides = { ...site.overrides, [playerKey(theme, index)]: rating };
    if (!commit({ ...site, overrides }, "adminSaved")) return;
    player.r = rating;
    io.sockets.sockets.forEach(client => { if (client.data.admin) client.emit("adminPlayers", adminPlayers()); });
    s.emit("adminSaved", true);
  });
  let lastFeedback = 0;
  s.on("feedback", payload => {
    const message = bounded(payload?.message, 1200);
    const name = bounded(payload?.name, 40) || "Anônimo";
    if (!message || Date.now() - lastFeedback < 3000 || rateLimit(feedbackAttempts, ip, 60, 60000) ) return s.emit("feedbackResult", false);
    const feedback = [{ name, message, date: Date.now() }, ...site.feedback].slice(0, 1000);
    if (!commit({ ...site, feedback }, "feedbackResult")) return;
    lastFeedback = Date.now();
    s.emit("feedbackResult", true);
    io.sockets.sockets.forEach(client => { if (client.data.admin) client.emit("adminFeedback", feedback); });
  });
  s.on("create", payload => {
    let { name, open, theme, total, mode, fmt, roomName } = payload || {};
    if (ctx()) return;
    if (Object.keys(rooms).length >= 300) return s.emit("err", "busy");
    theme = typeof theme === "string" && Object.hasOwn(DATA, theme) ? theme : "br";
    mode = mode === "br" ? "br" : "4v4";
    const formats = mode === "br" ? ["pc", "cr"] : ["liga", "copa", "misto"];
    fmt = formats.includes(fmt) ? fmt : formats[0];
    const c = mkCode();
    rooms[c] = { code: c, host: s.id, st: "lobby", members: [], cfg: {
      total: Math.max(fmt === "misto" ? 4 : 2, Math.min(cap(DATA[theme]), Math.floor(+total) || 4)),
      roomName: clean(roomName), mode, fmt, theme, hideOver: false, open: !!open
    }, teams: [], offers: [] };
    enter(rooms[c], name);
  });
  s.on("join", payload => {
    let { code, name, spectator } = payload || {};
    if (ctx()) return;
    const r = rooms[String(code || "").toUpperCase().trim()];
    if (!r) return s.emit("err", "noroom");
    if (r.members.length >= 60) return s.emit("err", "full");
    if (spectator === true) return enter(r, name, true);
    if (r.st !== "lobby") {
      const team = availableTeam(r);
      if (!team) return s.emit("joinAsSpectator");
      return enter(r, name, false, team);
    }
    if (participants(r).length >= cap(dat(r))) return s.emit("err", "full");
    enter(r, name);
  });
  s.on("kick", id => {
    const r=host(); if(!r || r.st!=="lobby" || typeof id!=="string" || id===s.id) return;
    const m=r.members.find(x=>x.sid===id); if(!m)return;
    clearTimeout(m.grace); r.members=r.members.filter(x=>x!==m);
    const target=io.sockets.sockets.get(id); if(target){target.leave(r.code);target.data.room=null;target.emit("kicked");}
    chatAdd(r,{system:true,text:m.name+" foi removido pelo líder."});push(r);
  });
  s.on("chat", value => {
    const x=ctx();if(!x || x.r.st!=="lobby" || typeof value!=="string")return;
    const {r,m}=x, msg=value.trim().slice(0,300);if(!msg || Date.now()-(m.lastChat||0)<800)return;
    m.lastChat=Date.now();chatAdd(r,{name:m.name,logo:m.logo,text:msg});push(r);
  });
  s.on("cfg", o => {
    if (!o || typeof o !== "object") return;
    const r = host(); if (!r || r.st != "lobby") return;
    if (o.total != null) r.cfg.total = Math.min(cap(dat(r)), Math.max(r.cfg.fmt === "misto" ? 4 : 2, participants(r).length, Math.floor(+o.total) || 1));
    if (o.mode === "br" || o.mode === "4v4") { r.cfg.mode=o.mode; r.cfg.fmt=o.mode==="br"?"pc":"liga"; }
    if ((r.cfg.mode==="br"?["pc","cr"]:["liga","copa","misto"]).includes(o.fmt)) r.cfg.fmt=o.fmt;
    if (r.cfg.fmt === "misto") r.cfg.total = Math.max(4, r.cfg.total);
    if (o.hideOver != null) r.cfg.hideOver = !!o.hideOver;
    if (o.open != null) r.cfg.open = !!o.open;
    if (typeof o.theme === "string" && Object.hasOwn(DATA, o.theme) && o.theme != r.cfg.theme && participants(r).length <= cap(DATA[o.theme])) { r.cfg.theme = o.theme; r.cfg.total = Math.min(r.cfg.total,cap(dat(r))); participants(r).forEach(m => { m.logo = null; }); participants(r).forEach(m => { m.logo = freeLogo(r, m); }); }
    push(r);
  });
  s.on("badge", logo => { const x = ctx(); if (!x || x.m.spectator || x.r.st != "lobby") return; const { r, m } = x; if (dat(r).teams.some(t => t.n == logo) && !r.members.some(y => y != m && y.logo == logo)) { m.logo = logo; push(r); } });
  s.on("ready", () => { const x = ctx(); if (!x || x.m.spectator || x.r.st != "lobby") return; x.m.ready = !x.m.ready; push(x.r); });
  s.on("start", () => {
    const r = host(); if (!r || r.st != "lobby") return;
    if (!participants(r).every(m => m.ready && io.sockets.sockets.has(m.sid))) return s.emit("err", "notready");
    if(r.cfg.total>cap(dat(r))) return s.emit("err","format");
    startAuction(r);
  });
  s.on("bid", amount => {
    const x = ctx(); if (!x) return; const { r, m } = x, c = r.cur, t = r.teams[m.tid];
    amount = Math.floor(+amount);
    if (r.st != "auction" || !c || !t || !(amount > c.bid) || amount > maxBid(t) || !elig(t, c.it) || c.by == t || c.pass.has(t.id)) return;
    bid(r, t, amount);
  });
  s.on("pass", () => {
    const x = ctx(); if (!x) return; const { r, m } = x, c = r.cur, t = r.teams[m.tid];
    if (r.st != "auction" || !c || !t || c.by == t) return; c.pass.add(t.id); push(r);
  });
  s.on("swap", payload => {
    let { i, j } = payload || {}; // troca a posição de dois jogadores do seu time (titulares 0-3, reserva 4)
    const x = ctx(); if (!x) return; const { r, m } = x, t = r.teams[m.tid]; i = +i; j = +j;
    if (!t || !["auction", "squad", "champ"].includes(r.st) || (r.st == "champ" && (r.ch.busy || r.ch.si >= r.ch.S.length))) return;
    if (!(Number.isInteger(i) && Number.isInteger(j) && i >= 0 && j >= 0 && i < t.p.length && j < t.p.length && i != j)) return;
    [t.p[i], t.p[j]] = [t.p[j], t.p[i]]; t.arr = 1; push(r);
  });
  s.on("sobras", mode => {
    const r = host(); if (!r || r.st != "sobras") return;
    if (mode == "auction") { r.sob = 1; r.teams.forEach(t => t.sob = 1); r.queue = sh(r.left); r.left = []; r.idx = 0; r.cur = null; r.st = "auction"; runAuction(r); }
    else { fill(r); r.st = "squad"; push(r); }
  });
  s.on("trade", payload => {
    let { i, to, j } = payload || {};
    const x = ctx(); if (!x || x.r.st != "squad") return; const { r, m } = x, a = r.teams[m.tid], b = r.teams[+to];
    if (!a || !b || a == b || !a.p[+i] || !b.p[+j]) return;
    const give = a.p[+i], want = b.p[+j];
    if (!b.sid) { // bot aceita se receber um jogador de nota igual ou maior
      if (give.r >= want.r) { a.p[+i] = want; b.p[+j] = give; a.arr = b.arr = 1; push(r); } else s.emit("err", "tradeno");
      return;
    }
    r.offers.push({ id: ++r.oid, from: a.id, to: b.id, gid: give.id, wid: want.id }); push(r);
  });
  s.on("tradeans", payload => {
    let { id, ok } = payload || {};
    const x = ctx(); if (!x || x.r.st != "squad") return; const { r, m } = x, f = r.offers.find(o => o.id == id && (o.to == m.tid || o.from == m.tid));
    if (!f) return; r.offers = r.offers.filter(o => o != f);
    if (ok && f.to == m.tid) {
      const a = r.teams[f.from], b = r.teams[f.to], i = a.p.findIndex(p => p.id == f.gid), j = b.p.findIndex(p => p.id == f.wid);
      if (i >= 0 && j >= 0) { [a.p[i], b.p[j]] = [b.p[j], a.p[i]]; a.arr = b.arr = 1; r.offers = r.offers.filter(o => ![o.gid, o.wid].some(z => z == f.gid || z == f.wid)); }
    }
    push(r);
  });
  s.on("champ", o => {
    const r = host(); if (!r || r.st != "squad") return; const N = r.teams.length;
    const { mode = "4v4", fmt, q } = typeof o == "string" ? { fmt: o } : o || {};
    const ok = mode == "br" ? (fmt == "pc" || fmt == "cr") && N >= 2 : fmt == "misto" ? N >= 4 : (fmt == "liga" || fmt == "copa") && N >= 2;
    if (!ok || (mode !== "br" && r.teams.some(t=>t.p.length!==5 || !t.c || !t.a))) return s.emit("err", "format");
    r.ch = mode == "br" ? mkBR(r, fmt, [4, 6, 8, 12].includes(+q) ? +q : 6) : mkChamp(r, fmt); r.st = "champ"; push(r);
  });
  s.on("play", () => { const r = host(); if (r && r.st == "champ") play(r); });
  s.on("auto", () => { const r = host(); if (r && r.st == "champ") { r.ch.auto = 1; play(r); } });
  s.on("pauseAuto", () => { const r = host(); if (r && r.st == "champ") { r.ch.auto = 0; clearTimeout(r.ch.nextTimer); push(r); } });
  s.on("again", () => { const r = host(); if (!r) return; clearInterval(r.iv); clearTimeout(r.to); clearTimeout(r.ch?.nextTimer); r.st = "lobby"; r.teams = []; r.ch = null; r.offers = []; r.members.forEach(m => { delete m.tid; m.ready = false; }); push(r); });
  s.on("disconnect", () => {
    const x = ctx(); if (!x) return; const { r, m } = x;
    const old = s.id;
    m.grace = setTimeout(() => { if (m.sid === old && r.members.includes(m)) removeMember(r, m); }, 120000);
    electHost(r);
    push(r);
  });
});
srv.listen(process.env.PORT || 3000, () => console.log("Leilão FFWS no ar na porta " + (process.env.PORT || 3000)));
