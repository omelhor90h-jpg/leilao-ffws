// Leilão FFWS online: o servidor manda em tudo (relógio, lances, trocas, campeonato).
const express = require("express"), http = require("http"), fs = require("fs"), path = require("path");
const { isIP } = require("node:net");
const { randomBytes, createHash, createHmac, timingSafeEqual, scrypt } = require("node:crypto");
const { promisify } = require("node:util");
const deriveRoomPassword = promisify(scrypt);
const { Server } = require("socket.io");
const MAX_OVR = 99;
const MAX_EFFECTIVE_OVR = 103;
const PUB = path.join(__dirname, "public"), THEMES = require("./data/themes.json"), DATA = {};
for (const id of Object.keys(THEMES)) {
  DATA[id] = id === "yuta" && THEMES[id].locked
    ? { teams: [], players: [], coaches: [], analysts: [] }
    : THEMES[id].rosterSource ? JSON.parse(JSON.stringify(require(`./data/${THEMES[id].rosterSource}.json`)))
    : require(`./data/${id}.json`);
}
let C9_PROFILES = {};
try { C9_PROFILES = JSON.parse(fs.readFileSync(path.join(__dirname, "data/c9_profiles.json"), "utf8")).themes || {}; } catch {}
const c9Player = (theme, name) => C9_PROFILES[theme]?.players?.[name] || null;
const c9Team = (theme, logoName) => C9_PROFILES[theme]?.teams?.[logoName] || null;
const app = express(), srv = http.createServer(app), io = new Server(srv, { maxHttpBufferSize: 65536, perMessageDeflate: { threshold: 1024 }, httpCompression: { threshold: 1024 } }); // estado da sala é JSON: comprimido sai bem menor (menos tráfego de saída)
const { traffic, observeHttp, observeEngine, reportTraffic } = require("./traffic");
app.use(observeHttp);
io.engine.on("connection", observeEngine);
setInterval(() => reportTraffic(Object.keys(rooms).length, io.engine.clientsCount), 60000).unref();
const httpLimits = new Map();
const loopbackProxy = process.env.FFWS_TRUST_LOOPBACK_PROXY === "1";
function clientAddress(address, headers, renderProxy = false) {
  const trusted = renderProxy || (loopbackProxy && ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address));
  if (!trusted) return address;
  const peer = String(headers["x-forwarded-for"] || "").split(",").pop().trim();
  return isIP(peer) ? peer : address;
}
app.use((req, res, next) => {
  const key = clientAddress(req.socket.remoteAddress, req.headers, !!process.env.RENDER);
  const api = req.path.startsWith("/api/");
  if (rateLimit(httpLimits, (api ? "api:" : "asset:") + key, api ? 180 : 2400, 60000)) {
    traffic.httpLimited++; return res.set("Retry-After","60").sendStatus(429);
  }
  next();
});
const { publicText, responseBody } = require("./http-transfer");
const { imagensLeves } = require("./imagens-leves");
function assetCacheControl(file) {
  if (/\.(woff2?|ttf)$/i.test(file)) return "public, max-age=31536000, immutable";
  if (/photos\//i.test(file)) return "public, max-age=86400";
  if (/\.(png|webp|jpe?g)$/i.test(file)) return "public, max-age=2592000";
  if (/\.(js|html|css)$/i.test(file)) return "no-cache";
}
// O campeonato Liga Marinho abre sozinho nesta data; o visual do site já é o dela
const MARINHO_OPENS = Date.parse(process.env.FFWS_MARINHO_OPENS || "2027-01-03T00:00:00-03:00");
if (Date.now() < MARINHO_OPENS) {
  THEMES.marinho.locked = true;
  const open = () => {
    if (Date.now() < MARINHO_OPENS) return setTimeout(open, Math.min(MARINHO_OPENS - Date.now() + 50, 3600000)).unref();
    delete THEMES.marinho.locked; catalogJson = null;
    console.log("Campeonato Liga Marinho no ar.");
  };
  setImmediate(open);
}
app.use(imagensLeves(PUB, assetCacheControl));
app.use(publicText(PUB));
app.use(express.static(PUB, {setHeaders(res, file) {
  const cacheControl = assetCacheControl(path.relative(PUB, file).replace(/\\/g, "/"));
  if (cacheControl) res.setHeader("Cache-Control", cacheControl);
}}));
const nz = s => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
let catalogJson;
app.get("/api/data", (q, r) => { // fotos: public/photos/<tema>/{jogadores,coaches,analistas}/NOME.png
  r.type("json").set("Cache-Control","no-cache"); // sempre confere (ETag): foto ou carta nova aparece na hora
  if (catalogJson) return responseBody(q, r, catalogJson);
  const photos = {};
  for (const id in THEMES) {
    if (THEMES[id].locked) continue;
    photos[id] = photoMap(id);
  }
  catalogJson = {body:Buffer.from(JSON.stringify({ themes: THEMES, teams: Object.fromEntries(Object.entries(DATA).map(([id, d]) => [id, d.teams])), photos, catalog: Object.fromEntries(Object.entries(DATA).filter(([id]) => !THEMES[id].locked).map(([id,d])=>[id, [["p",d.players],["c",d.coaches],["a",d.analysts]].flatMap(([k,items])=>items.map(({n,team,role,role2,fl,photo,igl,iglAlt,alt,note,r})=>({n,team,k,photo,role:role||(k==="c"?"COACH":"ANALISTA"),role2,fl,igl,iglAlt,alt,note,r}))) ])) }))};
  responseBody(q, r, catalogJson);
});

const BUDGETS = [50, 75, 100, 150, 200, 300]; // orçamentos que o dono Apoiador Mega pode escolher
const SOB_ROUNDS = 5, SOB_PER_ROUND = 4, SOB_MS = 15_000, SQUAD_MS = 90_000;
const MAPS = ["Bermuda", "Kalahari", "Nexterra", "Solara"], rooms = Object.create(null), MAXT = 12;
const storeDir = process.env.FFWS_DATA_DIR || path.join(__dirname, "var");
const storeFile = path.join(storeDir, "site.json");
const publicRankingCache = new Map();
const rankOrderCache = new Map();
const resenha = require("./resenha"); // brincadeiras em sala privada; a partida não conta
const { profileKey, rememberBest, profileStats, careerModes } = require("./profile-stats");
let site = { notice: null, overrides: {}, feedback: [], poll: null };
if (fs.existsSync(storeFile)) site = { ...site, ...JSON.parse(fs.readFileSync(storeFile, "utf8")) };
site.feedback = (site.feedback || []).map(item => item.id ? item : { ...item, id: randomBytes(16).toString("hex") });
// denúncias têm lista própria; as antigas, que ficavam junto dos feedbacks, vêm para cá
site.reports = [...(site.reports || []), ...site.feedback.filter(item => item.report)].sort((a, b) => b.date - a.date);
site.feedback = site.feedback.filter(item => !item.report);
// Ranking semanal: quando o desempenho passou a ser salvo pela conta, a linha antiga (pelo nick) ficou parada
// e a da conta cresceu separada. Junta as duas numa só.
function mergeWeeklyAccountRows(coaches = {}) {
  const out = { ...coaches }; let merged = 0;
  for (const [key, row] of Object.entries(coaches)) {
    if (!row?.login || !key.startsWith('["ft:') || !out[key]) continue;
    for (const old of new Set([row.name, row.login].filter(Boolean).map(x => JSON.stringify([String(x).toLowerCase()]))))
      if (old !== key && out[old]) { out[key] = mergeCoachRows(out[key], out[old]); delete out[old]; merged++; }
  }
  return merged ? out : null;
}
if (site.weeklyRanking?.coaches) { const fixed = mergeWeeklyAccountRows(site.weeklyRanking.coaches); if (fixed) site.weeklyRanking = { ...site.weeklyRanking, coaches: fixed }; }
// Ranking mensal novo: começa com o que a semana atual já tem, se ela for deste mês
{ const month = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }).slice(0, 7);
  if (site.monthlyRanking?.week !== month && site.weeklyRanking?.week?.slice(0, 7) === month)
    site.monthlyRanking = { week: month, players: { ...site.weeklyRanking.players }, coaches: { ...site.weeklyRanking.coaches } }; }
for (const k of ["playerKills", "teamKills"]) if (site.records?.[k] && site.records[k].mode !== "br") delete site.records[k]; // recordes de abates numa queda: os antigos também contavam a série inteira do 4v4
const RECORD_FIELDS = { playerDrop:"playerKills", teamDrop:"teamKills", teamPointsDrop:"teamPoints", playerMatch:"csPlayerKills", teamMatch:"csTeamKills" };
function rememberThemeBid(byTheme, bid, mode) {
  if (!THEMES[bid.theme] || !["br", "4v4"].includes(mode)) return false;
  const records = byTheme[bid.theme] || {}, topBids = records.topBids || {};
  if (!(bid.v > (topBids[mode]?.v || 0))) return false;
  byTheme[bid.theme] = { ...records, topBids: { ...topBids, [mode]: bid } };
  return true;
}
function seedThemeRecords(saved, bests) {
  const byTheme = { ...saved.byTheme };
  const remember = (key, mark) => {
    if (!mark?.coach || !THEMES[mark.theme] || !(mark.v > (byTheme[mark.theme]?.[key]?.v || 0))) return;
    byTheme[mark.theme] = { ...byTheme[mark.theme], [key]: mark };
  };
  for (const key of Object.values(RECORD_FIELDS)) remember(key, saved[key]);
  for (const mode of ["br", "4v4"]) {
    const bid = saved.byMode?.[mode]?.topBid;
    if (bid) rememberThemeBid(byTheme, bid, mode);
  }
  for (const best of Object.values(bests || {})) {
    for (const [metric, key] of Object.entries(RECORD_FIELDS)) remember(key, best[metric]);
    if (best.topBid) rememberThemeBid(byTheme, best.topBid, best.topBid.mode);
  }
  return byTheme;
}
site.records = { ...site.records, byTheme: seedThemeRecords(site.records || {}, site.profileBests) };
const playerKey = (theme, index) => theme + ":" + index;
for (const [theme, data] of Object.entries(DATA)) data.players.forEach((p, i) => {
  const rating = site.overrides[playerKey(theme, i)];
  if (Number.isInteger(rating) && rating >= 1) p.r = Math.min(MAX_OVR, rating);
});
function saveSite(next) {
  fs.mkdirSync(storeDir, { recursive: true });
  fs.writeFileSync(storeFile + ".tmp", JSON.stringify(next), { mode: 0o600 });
  fs.renameSync(storeFile + ".tmp", storeFile);
  site = next;
  publicRankingCache.clear();
  rankOrderCache.clear();
}
// "jogador mais escolhido": conta cada vez que um jogador real é arrematado num leilão. Salva com atraso (junta várias vendas num só write).
let pickDirty = false, pickTimer = null;
function markPick(it, theme) {
  if (!it || it.k !== "p" || it.fictional || !it.n) return;
  const picks = (site.playerPicks ||= {}), key = theme + ":" + it.n + ":" + (it.team || "");
  const row = (picks[key] ||= { name: it.n, club: it.team, theme, picks: 0 });
  row.picks++; pickDirty = true;
  if (!pickTimer) pickTimer = setTimeout(() => { pickTimer = null; if (pickDirty) { pickDirty = false; saveSite({ ...site }); } }, 10000);
}
const activeNotice = () => site.notice?.endsAt && site.notice.endsAt <= Date.now() ? null : site.notice;
let noticeTimer;
function scheduleNoticeEnd() {
  clearTimeout(noticeTimer);
  if (!activeNotice()?.endsAt) return;
  noticeTimer = setTimeout(() => {
    if (activeNotice()) return scheduleNoticeEnd();
    io.emit("notice", null);
  }, Math.max(1, site.notice.endsAt - Date.now()));
}
scheduleNoticeEnd();
const digest = value => createHash("sha256").update(value).digest();
const pollIsOpen = poll => !!poll?.open && (poll.endsAt == null || Date.now() < poll.endsAt);
let pollTimer;
function schedulePollEnd() {
  clearTimeout(pollTimer);
  const poll = site.poll;
  if (!pollIsOpen(poll) || poll.endsAt == null) return;
  pollTimer = setTimeout(() => {
    if (site.poll?.id !== poll.id) return;
    if (pollIsOpen(site.poll)) return schedulePollEnd();
    io.emit("sitePoll", publicPoll(site.poll));
  }, Math.max(1, poll.endsAt - Date.now()));
  pollTimer.unref();
}
function publicPoll(poll) {
  if (!poll) return null;
  const counts = poll.options.map(() => 0);
  for (const choice of Object.values(poll.votes)) counts[choice]++;
  return { id: poll.id, question: poll.question, options: poll.options, counts, open: pollIsOpen(poll), endsAt: poll.endsAt ?? null, serverTime: Date.now() };
}
const adminNick = process.env.ADMIN_NICK;
const adminPassword = process.env.ADMIN_PASSWORD;
const adminAttempts = new Map();
const roomPasswordAttempts = new Map();
const feedbackAttempts = new Map();
const reportAttempts = new Map(); // denúncias por IP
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
  for (const map of [adminAttempts, feedbackAttempts, httpLimits, roomPasswordAttempts]) {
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
  r.lots?.forEach(l => l.pass.delete(t.id));
}
function removeMember(r, m, text = "{0} saiu da sala.") {
  clearTimeout(m.grace);
  r.members = r.members.filter(y => y !== m);
  if (r.kickVote?.target === m.token) closeKickVote(r);
  const t = r.teams[m.tid];
  if (t) {
    if (r.ch?.mode === "br" && !r.ch.live) {
      for (const key of ["drops", "rots", "ready", "preRadio"]) {
        if (r.ch[key]) delete r.ch[key][t.id];
      }
    }
    t.name = t.logo;
    t.sid = null;
    Object.assign(t, newBot(), FORMS[t.f] ? { plan: t.f } : {}); // vira bot: segue a formação que o técnico tinha
    r.offers = r.offers.filter(o => o.from !== t.id && o.to !== t.id);
  }
  chatAdd(r, { system: true, name: m.name, text });
  electHost(r);
  if (r.members.length) { if (r.poll) updatePoll(r); else push(r); return; }
  clearInterval(r.iv);
  clearTimeout(r.to);
  clearTimeout(r.poll?.timer);
  clearTimeout(r.ch?.nextTimer); clearTimeout(r.ch?.pickTimer);
  clearTimeout(r.ch?.prepAfkTimer);
  r.ch = null;
  delete rooms[r.code];
}
function electHost(r) {
  const connected = m => io.sockets.sockets.has(m.sid);
  const managers = participants(r);
  if (managers.some(m => m.sid === r.host && connected(m))) return;
  const next = managers.find(connected);
  if (next) {
    r.host = next.sid;
    chatAdd(r, { system: true, name: next.name, text: "{0} agora é o líder da sala." });
  }
  else if (!managers.length) {
    const watcher = r.members.find(connected);
    const team = r.st === "lobby" ? null : availableTeam(r);
    if (!watcher || (r.st !== "lobby" && !team)) return;
    watcher.spectator = false;
    if (r.st === "lobby") watcher.logo = freeLogo(r, watcher);
    else claimTeam(r, watcher, team);
    r.host = watcher.sid;
  }
}
const leaderOffline = r => !io.sockets.sockets.has(r.host);
// ---------- votação para tirar alguém da sala ----------
const KICK_VOTE_MS = 60 * 1000, KICK_RETRY_MS = 2 * 60 * 1000;
const kickVoters = (r, target) => participants(r).filter(m => m !== target && io.sockets.sockets.has(m.sid));
const kickNeeded = n => Math.max(2, Math.floor(n / 2) + 1); // maioria dos técnicos conectados, nunca menos de 2 votos
const kickKey = token => { const a = futuryAuth.identity(site, token); return a ? "ft:" + String(a.login || a.nick || "").toLowerCase() : null; };
const refreshRoom = r => { if (r.poll) updatePoll(r); else push(r); };
function kickTally(r) {
  const v = r.kickVote, target = v && r.members.find(m => m.token === v.target);
  if (!target) return null;
  const voters = kickVoters(r, target), tokens = new Set(voters.map(m => m.token));
  return { v, target, voters, tokens, yes: [...v.yes].filter(t => tokens.has(t)).length, no: [...v.no].filter(t => tokens.has(t)).length, need: kickNeeded(voters.length) };
}
function closeKickVote(r, text) {
  const v = r.kickVote; if (!v) return;
  clearTimeout(v.timer); r.kickVote = null;
  if (text) { (r.kickRetry ||= {})[v.target] = Date.now() + KICK_RETRY_MS; chatAdd(r, { system: true, name: v.name, text }); }
}
// confere a votação; devolve true se já atualizou a sala (alguém foi tirado)
function settleKickVote(r, timeUp = false) {
  if (!r.kickVote) return false;
  const t = kickTally(r);
  if (!t) { closeKickVote(r); return false; }
  if (t.yes >= t.need) {
    closeKickVote(r);
    const key = kickKey(t.target.ftToken); if (key) (r.kicked ||= {})[key] = true;
    const sock = io.sockets.sockets.get(t.target.sid);
    if (sock) { sock.leave(r.code); sock.data.room = null; sock.emit("kicked", { vote: true }); }
    removeMember(r, t.target, "{0} foi tirado da sala por votação.");
    return true;
  }
  if (timeUp || t.voters.length - t.no < t.need) closeKickVote(r, "A votação para tirar {0} da sala não passou.");
  return false;
}
const startVoters = r => participants(r).filter(m => io.sockets.sockets.has(m.sid));
function startVoteTarget(r) {
  if (!leaderOffline(r)) return null;
  if (r.st === "lobby" && !THEMES[r.cfg.theme]?.locked && r.cfg.total <= roomCap(r)) return "lobby";
  if (r.st === "squad" && !squadStartError(r)) return "squad";
  if (r.st === "champ" && !r.ch.busy && !r.ch.auto && r.ch.si < r.ch.S.length) return "round:" + r.ch.si;
  return null;
}
function syncStartVote(r) {
  const target = startVoteTarget(r);
  if (!target) {
    r.startVote = null;
    if (r.st === "squad" && !leaderOffline(r) && r.squadEnd && r.squadEnd <= Date.now() && !squadStartError(r)) {
      startSquadChamp(r);
      return true;
    }
    return false;
  }
  const voters = startVoters(r);
  if (r.startVote?.target !== target) r.startVote = { target, id: randomBytes(10).toString("hex"), votes: new Set() };
  const count = voters.filter(m => r.startVote.votes.has(m.token)).length;
  if (count <= voters.length / 2) return false;
  r.startVote = null;
  if (target === "lobby") startAuction(r);
  else if (target === "squad") startSquadChamp(r);
  else play(r);
  return true;
}
const sh = a => a.map(x => [Math.random(), x]).sort((x, y) => x[0] - y[0]).map(x => x[1]);
const R = a => a[Math.floor(Math.random() * a.length)];
const clean = s => String(s || "").replace(/[<>&"'`]/g, "").trim().slice(0, 18);
const validRoomPassword = value => typeof value === "string" && value.trim().length >= 4 &&
  Buffer.byteLength(value, "utf8") <= 64 && !value.includes("\0");
async function hashRoomPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const hash = await deriveRoomPassword(password, salt, 32);
  return { salt, hash: hash.toString("hex") };
}
async function matchesRoomPassword(password, stored) {
  const expected = Buffer.from(stored.hash, "hex");
  const actual = await deriveRoomPassword(password, stored.salt, expected.length);
  return timingSafeEqual(expected, actual);
}
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const mkCode = () => { let c; do c = Array.from({ length: 4 }, () => R(CODE_LETTERS)).join(""); while (rooms[c]); return c; };
const cap = (d, fmt) => Math.min(fmt === "cf" ? 24 : MAXT, d.teams.length, Math.floor(d.players.length / 4)); // Classificatória + Final: até 24 times (12 jogam cada queda)
const FMTS = { br: ["pc", "cr", "cf"], "4v4": ["liga", "copa", "misto"] }, FINS = ["wb", "cr", "pc"];
const FFCM_CONFIG = { mode: "4v4", fmt: "misto", total: 8, days: 6 };
// Split 1 = 16 times: 8 confrontos MD3 (mata-mata), vencedores vão à fase de grupos + playoffs.
const FFCM1_CONFIG = { mode: "4v4", fmt: "misto", total: 16, days: 7 };
// Temas FFCM (mesmo formato 4v4 Clash Squad): Split 2 = "ffcm", Split 1 = "ffcm1".
const isFFCM = t => THEMES[t]?.mode === "4v4";
const ffcmCfg = t => {
  const clash = THEMES[t]?.clash;
  if (clash) return { mode: "4v4", fmt: clash.fmt, total: clash.total, days: clash.days };
  return t === "ffcm1" ? FFCM1_CONFIG : FFCM_CONFIG;
};
// Capacidade da sala: o FFCM tem total fixo (até 16 no Split 1), acima do MAXT global de 12.
const roomCap = r => isFFCM(r.cfg.theme) ? ffcmCfg(r.cfg.theme).total : cap(dat(r), r.cfg.fmt);
const NFA_WORLD_CONFIG = { mode: "br", fmt: "pc", total: 12, days: 3, q: 6 };
const filled = t => t.p.length + (t.c ? 1 : 0) + (t.a ? 1 : 0);
const rosterSize = t => t.noStaff ? 5 : 7;
const maxBid = t => t.budget - (t.sob ? 0 : rosterSize(t) - 1 - filled(t)); // reserva R$ 1 por vaga que falta
// IGL obrigatório (só nos temas que marcam IGL, t.iglReq): sem IGL até o 4º jogador, a última vaga só aceita IGL
const needIgl = t => !!t.iglReq && t.p.length === 4 && !t.p.some(p => p.igl);
const elig = (t, i) => i.k == "p" ? t.p.length < 5 && (!!i.igl || !needIgl(t)) : !t.noStaff && (i.k == "c" ? !t.c : !t.a);
const keepsIgl = (team, slot, incoming) => !team.iglReq || !team.p[slot]?.igl || !!incoming.igl ||
  team.p.some((player, index) => index !== slot && player.igl);
const ewcStartingIglRequired = r => r.cfg?.theme === "ewc" && r.cfg.mode === "br";
const hasStartingIgl = players => players.slice(0, 4).some(player => !!player?.igl);
const keepsEwcStartingIgl = (r, team, slot, incoming) => !ewcStartingIglRequired(r) ||
  hasStartingIgl(team.p.map((player, index) => index === slot ? incoming : player));
// Carta do time marcada para troca serve para a carta em leilão (jogador por jogador, coach por coach, analista por analista).
const swapFits = (t, i) => !!t.sob && t.out != null && (i.k == "p" ? Number.isInteger(t.out) && t.out < t.p.length && keepsIgl(t, t.out, i) : t.out === i.k && !!t[i.k]);
const canBid = (t, i) => elig(t, i) || swapFits(t, i);
// No Multileilão um humano com o time cheio ainda pode marcar uma carta para troca, então a carta espera por ele.
const mayBid = (r, t, i) => canBid(t, i) || (!!r.sob && !!t.sid && (i.k == "p" ? t.p.length > 0 : !!t[i.k]));
const bonus = (t, p) => p.k == "p" && p.team ? 2 * ((t.c && t.c.team == p.team ? 1 : 0) + (t.a && t.a.team == p.team ? 1 : 0)) + (!p.igl && t.p.some(x => x && x !== p && x.igl && x.team == p.team) ? 1 : 0) : 0; // coach ou analista do mesmo time: +2 cada; capitão (IGL) do mesmo time no elenco: +1
const er = (t, p) => Math.min(MAX_EFFECTIVE_OVR, p.r + bonus(t, p));
// ---------- formações (os 4 titulares) ----------
// R = rush, B = bomba, S = suporte (SUPPORT ou SNIPER). RIFLER conta como rush na formação.
// Titular fora da função tira FORM_OFF da força do time; se ele improvisa naquela função (campo alt), só FORM_ALT.
const FORMS = { "4r": { R: 4 }, "3r1b": { R: 3, B: 1 }, "3r1s": { R: 3, S: 1 }, "2r1s1b": { R: 2, S: 1, B: 1 }, "2r2s": { R: 2, S: 2 }, "1r1b2s": { R: 1, B: 1, S: 2 } };
const FORM_OFF = .04, FORM_ALT = .015, FORM_NOIGL = .05; // sem IGL entre os titulares (temas com IGL)
const roleGroup = role => role === "BOMBER" ? "B" : role === "SUPPORT" || role === "SNIPER" ? "S" : role ? "R" : null;
function formFit(t, f) {
  const need = { ...FORMS[f] }, st = t.p.slice(0, 4), fit = st.map(() => "off");
  st.forEach((p, k) => { const g = roleGroup(p.role); if (need[g] > 0) { need[g]--; fit[k] = "ok"; } });
  st.forEach((p, k) => { const g = roleGroup(p.role2); if (fit[k] === "off" && p.role2 && need[g] > 0) { need[g]--; fit[k] = "ok"; } }); // role2: joga a função de verdade (sem penalidade, não é improviso)
  st.forEach((p, k) => { const g = String(p.alt || "").split("/").map(roleGroup).find(x => need[x] > 0); if (fit[k] === "off" && g) { need[g]--; fit[k] = "alt"; } }); // alt pode ter mais de uma função (ex.: BOMBER/RUSHER)
  const off = fit.filter(x => x === "off").length, alt = fit.filter(x => x === "alt").length, noIgl = !!t.iglReq && !st.some(p => p.igl);
  return { f, fit, off, alt, noIgl, k: 1 - FORM_OFF * off - FORM_ALT * alt - (noIgl ? FORM_NOIGL : 0) };
}
// Estilo de jogo (só muda quando o time anda para a safe; não mexe na força):
// adiantado sai cedo e pega lugar na safe, atrasado joga por dentro da borda e entra por último, agressivo sai cedo
// atrás de briga, misto é o padrão. Bot sem técnico ganha um estilo fixo pelo número do time.
const STYLES = { misto: [.08, .60], adiantado: [.04, .48], atrasado: [.14, .70], agressivo: [.06, .52] };
// prioridade das moedas: salvar (guarda para reviver), recursos (gasta em barracão e não anda até a loja para reviver) ou equilibrado
const COIN_PRIOS = ["salvar", "recursos"], coinPrio = t => COIN_PRIOS.includes(t.cp) ? t.cp : "equilibrado";
const SAVE_REVIVE = .55, RES_REACH = 1.4; // salvar: chance de andar até a loja e reviver (o normal é .33); recursos: alcance maior para abrir barracão
const styleOf = (t, theme) => STYLES[t.sty] ? t.sty : t.sid ? "misto" : (c9Team(theme, t.logo)?.sty || Object.keys(STYLES)[t.id % 4]);
const AUTO_FORM = "2r1s1b"; // automática: 2 rushs, 1 sniper e 1 bomba
const FORMS_ON = true; // formação ligada: escolhida pelo técnico, pesa na força do time
const teamForm = t => FORMS_ON && !t.noFormation ? formFit(t, FORMS[t.f] ? t.f : AUTO_FORM) : { k: 1 };
const str = t => { const members=[...t.p,t.c,t.a].filter(Boolean); return members.reduce((sum,p)=>sum+er(t,p),0)/Math.max(1,members.length) * teamForm(t).k; };
const val = (b, i) => Math.round(Math.pow(Math.max(i.r - 62, 0) / 34, 1.5) * 26 * b.greed * (b.scale || 1) * (i.k == "p" ? 1 : .55)) + 1; // scale: orçamento da sala ÷ 100
// ---------- bots montam o elenco como um técnico ----------
// Cada bot tem uma formação que quer jogar (plan) e um nível técnico (lvl, de .55 a 1). Quanto maior o nível, mais ele paga pela
// função que falta, menos gasta em jogador repetido e mais dinheiro guarda para fechar o time.
const BOT_FORMS = ["2r1s1b", "2r1s1b", "2r1s1b", "3r1s", "2r2s", "3r1b", "1r1b2s"];
const newBot = () => ({ greed: .7 + Math.random() * .5, lvl: .55 + Math.random() * .45, plan: R(BOT_FORMS) });
const groupsOf = p => [roleGroup(p.role), roleGroup(p.role2), ...String(p.alt || "").split("/").map(roleGroup)].filter(Boolean);
function botNeed(t) { // quantas de cada função ainda faltam para os 4 titulares do plano
  const need = { ...FORMS[FORMS[t.plan] ? t.plan : AUTO_FORM] }, rest = [];
  for (const p of t.p) { const g = roleGroup(p.role); if (need[g] > 0) need[g]--; else rest.push(p); }
  for (const p of rest) { const g = groupsOf(p).find(x => need[x] > 0); if (g) need[g]--; } // quem improvisa (alt) cobre o que sobrou
  return need;
}
function botVal(b, i) {
  const v = val(b, i), lvl = b.lvl ?? .7, missing = rosterSize(b) - filled(b);
  let k = 1;
  if (i.k === "p" && !b.noFormation) {
    const need = botNeed(b), miss = Object.values(need).reduce((s, x) => s + Math.max(0, x), 0), free = 5 - b.p.length;
    const main = need[roleGroup(i.role)] > 0, alt = !main && groupsOf(i).some(g => need[g] > 0);
    const worst = b.p.length >= 4 ? Math.min(...b.p.map(p => p.r)) : 0;
    if (main) k = 1 + .3 * lvl; // é a função que falta: paga mais
    else if (alt) k = 1 - .15 * lvl; // improvisa na função
    else if (miss >= free) k = 1 - .9 * lvl; // sem vaga sobrando para essa função: só se sair quase de graça
    else k = (1 - .4 * lvl) * (i.r > worst + 4 ? 1.2 : 1); // reserva (vale mais se for melhor que alguém do elenco)
  }
  const keep = Math.max(0, missing - 1) * Math.round(1 + 3 * lvl); // guarda dinheiro para as outras vagas
  return Math.max(1, Math.min(Math.round(v * k), b.budget - keep));
}
// bot escala os 4 titulares e a formação que deixam o time mais forte (o IGL sempre joga)
function botLineup(t) {
  if (t.noFormation) {
    t.p.sort((a, b) => er(t, b) - er(t, a));
    return;
  }
  let best = null;
  const order = p => (roleGroup(p.role) ? 0 : 1); // quem joga na própria função entra primeiro na conta da formação
  for (let out = 0; out < t.p.length; out++) {
    const st = t.p.filter((_, k) => k !== out).sort((a, b) => order(a) - order(b));
    if (t.iglReq && t.p.some(p => p.igl) && !st.some(p => p.igl)) continue;
    const avg = st.reduce((a, p) => a + er(t, p), 0) / 4;
    for (const f of Object.keys(FORMS)) {
      const p = [...st, t.p[out]], s = avg * formFit({ ...t, p }, f).k;
      if (!best || s > best.s) best = { s, f, p };
    }
  }
  if (best) { t.p = best.p; t.f = best.f; t.plan = best.f; }
}
const nm = (r, id) => r.teams[id].name;
// liga personalizada (Apoiador Mega): junta até 3 ligas de Battle Royale no mesmo leilão
const mixable = id => Object.hasOwn(THEMES, id) && !THEMES[id].locked && !isFFCM(id) && id !== "nfa" && THEMES[id].formation !== false && !THEMES[id].rosterSource;
const mixOf = cfg => (cfg.mix || []).filter(id => id !== cfg.theme && mixable(id)).slice(0, 2);
const photoMaps = {};
function photoMap(id) {
  id = THEMES[id]?.rosterSource || id;
  if (photoMaps[id]) return photoMaps[id];
  const out = { p: {}, c: {}, a: {} };
  for (const [k, dir] of [["p", "jogadores"], ["c", "coaches"], ["a", "analistas"]]) {
    try { fs.readdirSync(path.join(PUB, "photos", id, dir)).forEach(f => { if (/\.(png|jpe?g|webp)$/i.test(f)) out[k][nz(path.parse(f).name)] = `/photos/${id}/${dir}/${encodeURIComponent(f)}`; }); } catch {}
  }
  return photoMaps[id] = out;
}
const mixedData = {};
function mixData(ids) {
  const key = ids.join("+");
  if (mixedData[key]) return mixedData[key];
  const out = { teams: [], players: [], coaches: [], analysts: [] }, teamNames = new Set(), cards = new Set();
  for (const id of ids) {
    const d = DATA[id], photos = photoMap(id);
    for (const t of d.teams) if (!teamNames.has(t.n)) { teamNames.add(t.n); out.teams.push({ ...t, from: id }); }
    for (const [list, k] of [["players", "p"], ["coaches", "c"], ["analysts", "a"]]) for (const x of d[list] || []) {
      const cardKey = k + ":" + nz(x.n) + ":" + x.team; if (cards.has(cardKey)) continue; cards.add(cardKey);
      out[list].push({ ...x, photo: x.photo || photos[k][nz(x.n)] || undefined, from: id });
    }
  }
  return mixedData[key] = out;
}
const dat = r => { const mix = mixable(r.cfg.theme) ? mixOf(r.cfg) : []; return mix.length ? mixData([r.cfg.theme, ...mix]) : DATA[r.cfg.theme]; };

function tradeCard(team, slot) {
  if (slot === "c" || slot === "a") return team[slot];
  if (Number.isInteger(slot) && slot >= 0 && slot < team.p.length) return team.p[slot];
}
function tradeSlot(team, id) {
  if (team.c?.id === id) return "c";
  if (team.a?.id === id) return "a";
  return team.p.findIndex(p => p.id === id);
}
function swapTrade(r, a, i, b, j) {
  const give = tradeCard(a, i), want = tradeCard(b, j);
  if (give.k === "p") {
    if (!keepsIgl(a, i, want) || !keepsIgl(b, j, give) ||
        !keepsEwcStartingIgl(r, a, i, want) || !keepsEwcStartingIgl(r, b, j, give)) return false;
    [a.p[i], b.p[j]] = [want, give];
    a.arr = b.arr = 1;
  } else {
    [a[i], b[j]] = [want, give];
  }
  const touched = (team, id) => (team === a.id && id === give.id) || (team === b.id && id === want.id);
  r.offers = (r.offers || []).filter(f => !touched(f.from, f.gid) && !touched(f.to, f.wid));
  return true;
}

// ---------- o que cada pessoa enxerga ----------
function view(r, m) {
  const hid = t => t.id !== m.tid && !!r.members.find(x => x.sid === t.sid)?.hideMoney; // cada técnico escolhe esconder o próprio saldo
  const hide = t => r.cfg.hideOver && t?.id !== m.tid; // over escondido: cada técnico ainda vê o do próprio time
  const hp = (t, p) => p && { ...p, r: hide(t) ? null : er(t, p), b: hide(t) ? 0 : Math.max(0, er(t, p) - p.r) }, hs = (t, s) => s && { ...s, r: hide(t) ? null : s.r }, blind = s => s && (r.cfg.hideOver ? { ...s, r: null } : s), pd = (t, x) => x && (hid(t) ? { ...x, paid: undefined, ...(r.st == "auction" || r.st == "sobras" ? { r: null, b: 0 } : {}) } : x); // pd: quem esconde o saldo esconde o valor pago e, durante o leilão, o over das cartas dele; carta à venda: over só aparece depois de comprada
  const leader = r.members.find(member => member.sid === r.host);
  const account = futuryAuth.identity(site, leader?.ftToken);
  const futuryTheme = !!account && (account.custom ? account.tag?.toUpperCase() === "FUTURY" : !account.profileTeams?.length);
  const o = { futuryTheme, mi: r.members.indexOf(m), code: r.code, st: r.st, host: m.sid == r.host, cfg: r.cfg, passwordSet: !!r.roomPassword, spectator: !!m.spectator, seat: !!m.spectator && (r.st === "lobby" ? participants(r).length < Math.min(r.cfg.total, roomCap(r)) : !!availableTeam(r)), nextBudgetBonus: m.nextBudgetBonus || 0, me: m.tid ?? -1, members: r.members.map(x => ({ id: x.sid, name: x.name, hideMoney: !!x.hideMoney, futury:memberBadge(x), badges:roomBadges(x), logo: x.logo, host: x.sid == r.host, ready: !!x.ready, spectator: !!x.spectator, connected: io.sockets.sockets.has(x.sid) })) };
  if (!m.spectator && r.startVote && r.startVote.target === startVoteTarget(r)) {
    const { id, votes } = r.startVote, voters = startVoters(r);
    o.startVote = { id, count: voters.filter(voter => votes.has(voter.token)).length,
      required: Math.floor(voters.length / 2) + 1, mine: votes.has(m.token) };
  }
  if (!m.spectator && planTier(memberPlan(m)) >= 3) o.stickers = true;
  if (r.host === m.sid && memberPlan(m) === "mega") o.megaHost = { budgets: BUDGETS, mixable: Object.keys(THEMES).filter(mixable) };
  { const a = !m.spectator && futuryAuth.identity(site, m.ftToken); if (a?.shields && activeSupportPlan(a) === "mega") o.myShields = a.shields.map((x, slot) => x ? { slot, n: "escudo:" + futuryAuth.shieldId(a, slot), name: x.name || "", tag: x.tag || "" } : null).filter(Boolean); }
  o.xteams = shieldTeams(r);
  for (const t of r.megaTeams || []) if (!o.xteams.some(x => x.n === t.n)) o.xteams.push(t);
  for (const x of o.myShields || []) if (!o.xteams.some(t => t.n === x.n)) { const f = shieldById(x.n.slice(7)); if (f) o.xteams.push({ n: x.n, s: f.shield.tag || tagOf(x.name || m.name), logo: futuryAuth.shieldUrl(f.a, f.slot), name: x.name, color: f.shield.color || undefined }); } // meus escudos aparecem na escolha mesmo sem uso
  { const mix = mixable(r.cfg.theme) ? mixOf(r.cfg) : []; if (mix.length) o.xteams.push(...mixData([r.cfg.theme, ...mix]).teams.filter(t => t.from !== r.cfg.theme).map(({ n, s, logo, logoLight }) => ({ n, s, logo, logoLight }))); }
  if (r.st === "champ" && r.ch?.mode === "br" && !m.spectator) {
    const account = futuryAuth.identity(site, m.ftToken), max = account ? REROUTE_USES[activeSupportPlan(account)] || 0 : 0;
    const plan = max ? Math.max(0, max - (r.ch.rerouteUsed?.["ft:" + String(account.nick || "").toLowerCase()] || 0)) : 0, spare = spareLeft(r, m);
    if (max || spare.max) o.reroute = { max: max + spare.max, left: plan + spare.left, spare: spare.left };
  }
  const kt = kickTally(r);
  if (kt) o.kickVote = { id: kt.v.id, name: kt.v.name, by: kt.v.by, ends: kt.v.ends, yes: kt.yes, no: kt.no, required: kt.need,
    target: m.token === kt.v.target, canVote: kt.tokens.has(m.token), mine: kt.v.yes.has(m.token) ? "yes" : kt.v.no.has(m.token) ? "no" : null };
  if (r.st == "lobby") { o.chat = r.chat || []; return o; }
  o.chat = (r.chat || []).slice(-40);
  const coachesByTeam = new Map(r.members.filter(member => !member.spectator && member.tid != null).map(member => [member.tid, member]));
  o.teams = r.teams.map(t => ({ id: t.id, name: t.name, color: shieldColor(t.logo), out: t.out ?? null, futury: memberBadge(coachesByTeam.get(t.id)), badges: roomBadges(coachesByTeam.get(t.id)), logo: t.logo, budget: hid(t) ? null : t.budget, n: filled(t), bot: !t.sid, mb: hid(t) ? null : maxBid(t), f: t.f || null, sty: styleOf(t, r.cfg.theme), styPick: t.sty || null, cp: t.cp || null, ig: t.iglReq ? 1 : 0, form: FORMS_ON && !t.noFormation ? (({ f, fit, off, alt, noIgl }) => ({ f, fit, off, alt, noIgl }))(teamForm(t)) : null, p: t.p.map(p => pd(t, hp(t, p))), c: pd(t, hs(t, t.c)), a: pd(t, hs(t, t.a)), s: r.st == "auction" || hide(t) ? null : +str(t).toFixed(1) }));
  if (r.st == "auction") {
    const c = r.cur;
    o.cur = c && { it: blind(c.it), bids:r.bidFeed, bid: c.bid, by: c.by ? c.by.id : null, left: Math.max(0, c.end - Date.now()), pass: [...c.pass] };
    o.idx = r.idx; o.n = r.queue.length; o.sale = r.sale; o.sob = !!r.sob; if (r.sob) Object.assign(o, { sobRound: r.round || 1, sobRounds: Math.max(1, Math.ceil(r.queue.length / SOB_PER_ROUND)), sobPer: SOB_PER_ROUND, sales: r.sales || [] });
    const me = r.teams[m.tid];
    if (r.lots) Object.assign(o, { lots: r.lots.map(l => ({ i: l.i, it: blind(l.it), bid: l.bid, by: l.by ? l.by.id : null, pass: [...l.pass], room: me ? lotRoom(r, me, l) : 0 })), bids: r.bidFeed, lotLeft: Math.max(0, r.lotEnd - Date.now()) });
  }
  if (r.st == "sobras") {
    o.left = r.left.map(blind);
    o.poolCount = (r.pool || []).length;
    o.poll = { ...pollTally(r), end: r.poll.end, mine: r.poll.votes.get(m.token) };
  }
  if (r.st == "squad") {
    o.postMode = r.postMode;
    o.postResult = r.postResult;
    o.squadEnd = r.squadEnd || null;
    o.squadLeft = r.squadEnd ? Math.max(0, r.squadEnd - Date.now()) : null;
    const find = (id, cardId) => {
      const t = r.teams[id], item = tradeCard(t, tradeSlot(t, cardId));
      return item?.k === "p" ? hp(t, item) : hs(t, item);
    };
    o.offers = r.offers.map(f => ({ id: f.id, from: f.from, to: f.to, give: find(f.from, f.gid), want: find(f.to, f.wid) })).filter(f => (f.from == m.tid || f.to == m.tid) && f.give && f.want);
  }
  if (r.st == "champ") { const c = r.ch; const nextMap = c.mode === "br" && c.si < c.S.length ? mapFor(c.si + 1) : null; const nextLoot = nextMap && !c.live ? groundLootFor(c, nextMap) : []; const nextZone = nextMap && !c.live ? zoneFor(c) : null; const radioPlan = prepRadioView(c, m.tid, nextMap, nextZone); o.ch = { ...radioPlan, mode: c.mode || "4v4", q: c.q, days: c.days || 1, ids: c.mode === "br" && c.si < c.S.length ? stageIds(c, c.S[c.si]) : null, plan: c.plan || null, clsT: c.clsT || null, rep: c.rep || 0, clsRank: c.clsRank || null, ph: c.ph || null, tabs: c.tabs || null, phs: c.cls ? phaseLabels(c) : null, phIds: c.cls ? Object.fromEntries([...PHASES[c.cls].list.map(p => p.key), "final"].map(k => [k, c.phIds[k] || phaseIds(c, k, c.ranks)])) : null, cuts: c.cls && c.ph !== "final" ? phaseCuts(c) : null, fin: c.fin || null, finFmt: c.finFmt || null, rushPts: rushTarget(r, c), rush: c.mode === "br" && rushOn(c, c.S[Math.min(c.si, c.S.length - 1)]), auto: c.auto, nextAt: c.nextAt || null, speed: c.speed || 4, fmt: c.fmt, gr: c.gr, T: c.live && c.liveT ? c.liveT : c.T, hist: c.hist, last: c.last, S: c.S.map(s => s.n), si: c.si, champ: c.si >= c.S.length ? champion(r) : null, busy: c.busy, live:c.live?{...c.live,elapsed:Date.now()-c.live.start}:null, drops: c.drops || {}, rots: m.tid != null && c.rots?.[m.tid] ? { [m.tid]: c.rots[m.tid] } : {}, preRadio: !!(m.tid != null && (c.live ? c.liveCtx?.want?.radio?.[m.tid]?.some(order => order.pre) : c.preRadio?.[m.tid])), rotCount: Object.fromEntries(Object.entries(c.rots || {}).map(([id, l]) => [id, l?.length || 0])), /* rota: só o técnico do time vê a dele; os outros veem só quantos pontos */ ready: c.ready || {}, pick: c.pick ? { left: Math.max(0, c.pick.until - Date.now()) } : null, nextMap, nextZone: nextZone ? { sx: nextZone.sx ?? nextZone.x, sy: nextZone.sy ?? nextZone.y, d: nextZone.d } : null, nextStores: nextMap ? STORES[nextMap] || [] : [], nextCoins: nextMap ? COINS[nextMap] || [] : [], nextLoot, lootWeaponStats: nextLoot.length ? lootWeaponStatsFor(nextLoot, r.cfg.theme) : undefined, nextBarr: nextMap ? BARRACKS[nextMap] || [] : [], nextHearts: nextMap ? HEARTS[nextMap] || [] : [], draft: c.draft ? { stage: c.si, done: !!c.draft.doneAt, order: DRAFT_ORDER, chars: isFFCM(r.cfg.theme) ? FFCM_CHARS : CS_CHARS, list: c.draft.list.map(d => ({ a: d.a, b: d.b, mapNo: d.mapNo, map: d.map, bo: d.bo, ready: !!d.ready?.includes(m.tid), step: d.step, bans: d.bans, picks: d.picks, left: Math.max(0, d.t0 + DRAFT_MS - Date.now()) })) } : null, myPlayers: m.tid != null && m.tid >= 0 ? teamPlayersView(r, c, m.tid) : null }; if (o.ch.champ != null || c.mode === "br") o.ch.mvp = mvpRanking(c); o.ch.autoDay = c.autoDay ?? null; o.ch.curDay = c.S[c.si]?.day ?? null; }
  if (r.rz && r.st === "champ" && r.ch.si >= r.ch.S.length) o.resenha = true; // só no resultado final
  if (o.ch && r.ch.ffcm) o.ch.ffcm = true;
  if (o.ch && r.ch.nfa) o.ch.nfa = true;
  if (o.ch?.mode === "br" && !r.ch.pick) {
    const call = r.ch.drops?.[m.tid], route = r.ch.rots?.[m.tid];
    o.ch.drops = call ? { [m.tid]: call } : {};
    o.ch.rotCount = route?.length ? { [m.tid]: route.length } : {};
  }
  return o;
}
function chatAdd(r, entry) { r.chat = [...(r.chat || []), {...entry, time: Date.now()}].slice(-80); }
// Envia o estado sem repetir o que o navegador já tem: o resultado da última queda e as partes grandes da queda ao vivo
// (eventos, loot, moedas...) só vão quando mudam (mesma referência = já enviado para este socket). O cliente reaproveita a cópia anterior.
const CHAMP_REUSABLE_FIELDS = [
  "S", "T", "mvp", "nextZone", "nextStores", "nextCoins",
  "nextLoot", "lootWeaponStats", "nextBarr", "nextHearts"
];
function omitUnchangedChampFields(ch, previous) {
  const fields = new Map();
  const same = [];
  for (const key of CHAMP_REUSABLE_FIELDS) {
    if (ch[key] === undefined) continue;
    const serialized = JSON.stringify(ch[key]);
    fields.set(key, serialized);
    if (previous?.get(key) !== serialized) continue;
    delete ch[key];
    same.push(key);
  }
  if (same.length) ch.fieldsSame = same;
  return fields;
}
const livePrefixes = new WeakMap();
function sharedLivePrefix(before, after) {
  if (!Array.isArray(before) || !Array.isArray(after) || before.length < 12 || after.length < 12) return 0;
  let matches = livePrefixes.get(before);
  if (!matches) { matches = new WeakMap(); livePrefixes.set(before, matches); }
  if (matches.has(after)) return matches.get(after);
  let length = 0;
  while (length < before.length && length < after.length &&
    (before[length] === after[length] || JSON.stringify(before[length]) === JSON.stringify(after[length]))) length++;
  matches.set(after, length);
  return length;
}
function compactLiveFields(payload, raw, sent, useTails) {
  if (sent.liveRef !== raw || !sent.live) { sent.liveRef = raw; sent.live = {}; }
  const same = [], tails = {};
  for (const [key, value] of Object.entries(payload)) {
    if (!value || typeof value !== "object") continue;
    const before = sent.live[key];
    sent.live[key] = value;
    if (before === value) { same.push(key); delete payload[key]; continue; }
    const prefix = useTails ? sharedLivePrefix(before, value) : 0;
    if (prefix < 6) continue;
    tails[key] = [before.length, prefix, value.slice(prefix)];
    delete payload[key];
  }
  return { same, tails };
}
function emitState(socket, r, m) {
  const o = view(r, m), ch = o.ch, sent = socket.data.sent ||= {};
  if (sent.room !== r.code) { sent.room = r.code; sent.last = undefined; sent.live = null; sent.liveRef = null; sent.liveN = null; sent.hist = undefined; sent.histFirst = undefined; sent.histLength = undefined; sent.champFields = undefined; }
  const deltaTeams = (o.st === "auction" || o.st === "champ") && socket.handshake.auth?.teamsDelta === true;
  const serializedTeams = deltaTeams ? o.teams.map(team => JSON.stringify(team)) : null;
  if (deltaTeams && sent.teamsRoom === r.code && sent.teamsStage === o.st && sent.teams?.length === o.teams.length) {
    const changed = o.teams.filter((_, i) => serializedTeams[i] !== sent.teams[i]);
    if (changed.length < o.teams.length) {
      o.teamsDelta = changed;
      delete o.teams;
    }
  }
  sent.teamsRoom = r.code;
  sent.teamsStage = o.st;
  sent.teams = serializedTeams;
  if (ch) {
    if (socket.handshake.auth?.champFieldsDelta === true) sent.champFields = omitUnchangedChampFields(ch, sent.champFields);
    if (socket.handshake.auth?.historyDelta === true && Array.isArray(ch.hist)) {
      const history = ch.hist;
      const same = sent.hist === history && sent.histFirst === history[0] && sent.histLength === history.length;
      const appended = sent.hist === history && sent.histLength > 0 && history.length > sent.histLength &&
        history[history.length - sent.histLength] === sent.histFirst;
      if (same && history.length) { delete ch.hist; ch.histSame = true; }
      else if (appended && socket.handshake.auth?.historyAppend === true) {
        ch.histNew = [sent.histLength, history.slice(0, history.length - sent.histLength)];
        delete ch.hist;
      }
      sent.hist = history;
      sent.histFirst = history[0];
      sent.histLength = history.length;
    }
    if (ch.last && ch.last === sent.last) ch.last = { same: 1 }; else sent.last = ch.last;
    if (ch.live) {
      const { same, tails } = compactLiveFields(ch.live, r.ch.live, sent, socket.handshake.auth?.liveTails === true);
      if (same.length) ch.liveSame = same;
      if (Object.keys(tails).length) ch.liveTails = tails;
    } else { sent.liveRef = null; sent.live = null; }
  } else { sent.champFields = undefined; }
  socket.emit("state", o);
}
const push = r => {
  if (syncStartVote(r)) return;
  for (const m of r.members) {
    const socket = io.sockets.sockets.get(m.sid);
    if (socket) emitState(socket, r, m);
  }
};
const pushSelf = (r, m) => {
  const socket = io.sockets.sockets.get(m.sid);
  if (socket) emitState(socket, r, m);
};
const pushTeams = (r, tids) => {
  const set = new Set(tids);
  r.members.forEach(m => {
    if (!set.has(m.tid)) return;
    const socket = io.sockets.sockets.get(m.sid);
    if (socket) emitState(socket, r, m);
  });
};
const emitSquadStrengths = (r, exceptM) => {
  for (const m of r.members) {
    if (m === exceptM) continue;
    const socket = io.sockets.sockets.get(m.sid);
    if (!socket) continue;
    socket.emit("squadStrengths", r.teams.map(t => ({
      id: t.id,
      s: r.st == "auction" || (r.cfg.hideOver && t.id !== m.tid) ? null : +str(t).toFixed(1)
    })));
  }
};
const emitPickUpdate = (r, exceptM) => {
  const c = r.ch; if (!c) return;
  const payload = {
    drops: c.drops || {},
    ready: c.ready || {},
    rotCount: Object.fromEntries(Object.entries(c.rots || {}).map(([id, l]) => [id, l?.length || 0]))
  };
  for (const m of r.members) {
    if (m === exceptM) continue;
    const socket = io.sockets.sockets.get(m.sid);
    if (socket) socket.emit("pickUpdate", payload);
  }
};
const emitLivePatch = (r, exceptM) => {
  const c = r.ch; if (!c?.live) return;
  const l = c.live;
  const patch = { n: l.n, winner:l.winner, ev: l.ev, w: l.w, ms: l.ms, healthTicks: l.healthTicks, lootUps: l.lootUps, pickups: l.pickups, lootPicks: l.lootPicks, barrPicks: l.barrPicks, holds: l.holds, engPairs: l.engPairs, detours: l.detours, leaderChanges: l.leaderChanges, roundLeaders: l.roundLeaders, radioPicks: l.radioPicks, geraPicks: l.geraPicks, geraAreas: l.geraAreas, rotCuts: l.rotCuts };
  for (const m of r.members) {
    if (m === exceptM) continue;
    const socket = io.sockets.sockets.get(m.sid);
    if (!socket) continue;
    const sent = socket.data.sent;
    if (sent?.liveRef !== l) { socket.emit("livePatch", patch); continue; }
    if (socket.handshake.auth?.liveTails !== true) {
      for (const [key, value] of Object.entries(patch)) if (value && typeof value === "object") sent.live[key] = value;
      socket.emit("livePatch", patch);
      continue;
    }
    const delta = { ...patch };
    const { tails } = compactLiveFields(delta, l, sent, true);
    if (Object.keys(tails).length) delta.liveTails = tails;
    socket.emit("livePatch", delta);
  }
};
function pushBid(r, entry) {
  const c = r.cur;
  const by = c.by?.id ?? null, pass = [...c.pass], left = Math.max(0, c.end - Date.now());
  const compact = [r.code, r.idx, !!r.sob, c.bid, by, left, pass, !!entry];
  const update = { code:r.code, idx:r.idx, sob:!!r.sob, entry, bid:c.bid, by, pass, left };
  for (const m of r.members) {
    const socket = io.sockets.sockets.get(m.sid);
    if (!socket) continue;
    if (socket.handshake.auth?.compactBids === true) socket.emit("bidUpdate", compact);
    else if (socket.handshake.auth?.bidUpdates === true) socket.emit("bidUpdate",update);
    else emitState(socket, r, m);
  }
}
const OPEN_LIST_LIMIT = 12;
const listOpen = () => Object.values(rooms).filter(r => r.cfg.open).map(r => ({
  code: r.code, host: r.members.find(m => m.sid === r.host)?.name, n: participants(r).length,
  total: r.cfg.total, theme: r.cfg.theme, roomName: r.cfg.roomName, started: r.st !== "lobby"
})).sort((a, b) => {
  const ja = !a.started && a.n < a.total, jb = !b.started && b.n < b.total; // salas em que ainda dá pra entrar
  if (ja !== jb) return ja ? -1 : 1;
  if (a.started !== b.started) return a.started ? 1 : -1;
  return b.n - a.n;
}).slice(0, OPEN_LIST_LIMIT);
const freeLogo = (r, m) => { const used = new Set(r.members.filter(x => x != m).map(x => x.logo)); const ts = dat(r).teams; if (m && m.logo && !used.has(m.logo) && (ts.some(t => t.n == m.logo) || m.logo.startsWith("escudo:"))) return m.logo; return (ts.find(t => !used.has(t.n)) || ts[0]).n; };

// ---------- leilão ----------
function clearCardIgl(card) {
  if (!card) return;
  delete card.igl;
  delete card.iglAlt;
}
const usesIgl = r => ewcStartingIglRequired(r) ||
  (r.cfg.mode !== "4v4" && THEMES[r.cfg.theme]?.iglRequired !== false && dat(r).players.some(p => p.igl));
function assignEwcCaptain(team) {
  // Se não sobrou um IGL do catálogo, o elenco usa um titular como capitão improvisado.
  if (team.iglReq && team.p.length && !team.p.some(player => player.igl)) {
    team.p[0] = { ...team.p[0], igl: 1, iglAlt: 1, assignedIgl: true };
  }
}
function prepareEwcStartingIgl(r) {
  if (!ewcStartingIglRequired(r)) return;
  for (const team of r.teams) {
    if (team.p.length < 4) continue;
    team.iglReq = 1;
    assignEwcCaptain(team);
    if (hasStartingIgl(team.p)) continue;
    const reserve = team.p.findIndex(player => player?.igl);
    if (reserve >= 4) [team.p[3], team.p[reserve]] = [team.p[reserve], team.p[3]];
  }
}
function startAuction(r) {
  if (isFFCM(r.cfg.theme)) Object.assign(r.cfg, ffcmCfg(r.cfg.theme));
  if (r.cfg.theme === "nfa") Object.assign(r.cfg, NFA_WORLD_CONFIG);
  if (!isFFCM(r.cfg.theme) && r.cfg.mode === "4v4") Object.assign(r.cfg, { mode: "br", fmt: "pc" });
  const D = dat(r), N = r.cfg.total, people = participants(r), hum = people.length, used = new Set(people.map(m => m.logo));
  const isClashSquad = r.cfg.mode === "4v4";
  const useIgl = usesIgl(r);
  const bots = sh(D.teams.map(t => t.n).filter(n => !used.has(n)));
  r.teams = [...people.map((m, i) => (m.tid = i, { id: i, name: teamNameOf(m), logo: m.logo, sid: m.sid, bonusBudget: m.nextBudgetBonus || 0 })),
    ...Array.from({ length: N - hum }, (_, i) => ({ id: hum + i, name: bots[i], logo: bots[i], ...newBot() }))]
    .map(t => ({ ...t, budget: (r.cfg.budget || 100) + (t.bonusBudget || 0), scale: (r.cfg.budget || 100) / 100, p: [], c: null, a: null, iglReq: useIgl ? 1 : 0,
      ...(THEMES[r.cfg.theme].formation === false && { noFormation: true }),
      ...(THEMES[r.cfg.theme].staff === false && { noStaff: true }) }));
  for (const member of people) delete member.nextBudgetBonus;
  // Cartas que não entram no leilão ficam em r.pool: elas voltam no Multileilão, se ele vencer a votação.
  const pool = [];
  const card = (k, x) => {
    const item = { ...x, r: Math.min(MAX_OVR, x.r + (k==="p"?(r.ovrProgress?.[JSON.stringify([r.cfg.theme,x.team,x.n])]||0):0)), k, id: k + x.n + x.team, role: k == "p" ? x.role : k == "c" ? "COACH" : "ANALISTA" };
    if (isClashSquad) clearCardIgl(item);
    return item;
  };
  const pl = (k, a, n) => { const all = sh(a).map(x => card(k, x)); pool.push(...all.slice(n)); return all.slice(0, n); };
  // IGL obrigatório: o baralho sempre leva IGLs de sobra (1,5 por técnico, se houver), o resto dos jogadores é sorteado
  const plIgl = n => { const all = sh(D.players).map(x => card("p", x)), want = Math.min(n, Math.ceil(N * 1.5)), igl = all.filter(x => x.igl).slice(0, want), rest = all.filter(x => !igl.includes(x)); pool.push(...rest.slice(n - igl.length)); return [...igl, ...rest.slice(0, n - igl.length)]; };
  // 11 cartas por técnico no leilão (o time continua com 7): 1,5 coach e 1,5 analista por técnico, o resto jogadores.
  const CARDS_PER_TEAM = 11, nc = Math.min(D.coaches.length, Math.ceil(N * 1.5)), na = Math.min(D.analysts.length, Math.ceil(N * 1.5));
  const megaCards = megaRosterCards(r, people, card);
  r.queue = sh([...megaCards, ...(useIgl ? plIgl : n => pl("p", D.players, n))(Math.max(N * 5, N * CARDS_PER_TEAM - nc - na)), ...pl("c", D.coaches, nc), ...pl("a", D.analysts, na)]);
  Object.assign(r, { st: "auction", bidFeed: [], offeredCards: [], postMode: null, postResult: null, poll: null, left: [], pool, idx: 0, cur: null, tk: 0, sob: 0, sale: null, offers: [], oid: 0, sid: 0 });
  runAuction(r);
}
// Apoiador Mega: quem entra na sala com o escudo próprio leva o elenco dele para o leilão (qualquer técnico pode dar lance)
function megaRosterCards(r, people, card) {
  r.megaTeams = [];
  const out = [], names = new Set(dat(r).teams.map(t => t.n.toLowerCase()));
  for (const m of people) {
    if (!String(m.logo || "").startsWith("escudo:")) continue;
    const f = shieldById(m.logo.slice(7)), ro = f?.shield.roster;
    if (!ro || activeSupportPlan(f.a) !== "mega") continue;
    let team = (f.shield.name || "Time de " + m.name).slice(0, 24);
    while (names.has(team.toLowerCase())) team += " ✦";
    names.add(team.toLowerCase());
    r.megaTeams.push({ n: team, s: f.shield.tag || tagOf(team), logo: futuryAuth.shieldUrl(f.a, f.slot), color: f.shield.color || undefined });
    const base = who => { const e = futuryAuth.rosterEntry(ro, who); return { n: e.n, team, r: futuryAuth.rosterOvr(e.xp), photo: futuryAuth.rosterPhotoUrl(f.a, f.slot, who) || undefined, fl: "brazil", mega: { id: m.logo.slice(7), who } }; };
    ro.p.forEach((e, i) => out.push(card("p", { ...base("p" + i), role: e.role, ...(e.igl && { igl: 1 }) })));
    if (THEMES[r.cfg.theme]?.staff !== false) { if (ro.c) out.push(card("c", base("c"))); if (ro.a) out.push(card("a", base("a"))); }
  }
  return out;
}
// evolução do elenco Mega: cada abate vale 1 ponto, o Booyah vale 2; a cada 15 pontos, +1 de OVR (até 99)
function megaXp(card, add) {
  if (!card?.mega || !(add > 0)) return;
  const f = shieldById(card.mega.id), e = f && futuryAuth.rosterEntry(f.shield.roster, card.mega.who);
  if (e && e.n === card.n) e.xp = (e.xp || 0) + add;
}
function runAuction(r) { clearInterval(r.iv); r.iv = setInterval(() => tick(r), 100); next(r); }
function next(r) {
  if (r.sob) return nextLots(r);
  while (r.idx < r.queue.length) {
    const it = r.queue[r.idx++];
    if (r.teams.some(t => mayBid(r, t, it) && maxBid(t) >= 1)) { (r.offeredCards ||= []).push(it.id); r.cur = { it, bid: 0, by: null, pass: new Set(), end: Date.now() + (r.cfg.bidSeconds ?? 10) * 1000 }; r.bidFeed = []; return push(r); }
    r.left.push(it);
  }
  clearInterval(r.iv);
  if (r.sob) return finishRoster(r, "auction");
  // Sempre há votação no fim do leilão: Multileilão (sobras + quem não entrou) x Trocas.
  // As trocas só são liberadas se vencerem.
  if (participants(r).length) {
    r.st = "sobras";
    r.poll = { votes: new Map(), end: Date.now() + 30000 };
    r.poll.timer = setTimeout(() => updatePoll(r, true), 30000);
    return push(r);
  }
  finishRoster(r, r.teams.every(t => filled(t) === rosterSize(t)) ? "full" : "cards");
}
function pollTally(r) {
  const people = participants(r);
  const choices = people.map(m => r.poll.votes.get(m.token));
  return {
    total: people.length,
    auction: choices.filter(v => v === "auction").length,
    trade: choices.filter(v => v === "trade").length
  };
}
function pickMultiCards(queue, teams) {
  const shuffled = sh(queue);
  const maxCards = SOB_ROUNDS * SOB_PER_ROUND;
  const buyers = teams.filter(team => team.sid && team.budget >= 1);
  if (!buyers.some(needIgl)) return shuffled.slice(0, maxCards);
  // Mantém no sorteio opções para quem ainda precisa de um capitão para completar o elenco.
  const captains = shuffled.filter(item => item.k === "p" && item.igl).slice(0, SOB_ROUNDS);
  const analyst = buyers.some(team => !team.a) ? shuffled.find(item => item.k === "a") : null;
  const priorities = new Set([...captains, analyst]);
  const picked = shuffled.filter(item => !priorities.has(item)).slice(0, maxCards - captains.length - Number(!!analyst));
  if (analyst) picked.unshift(analyst);
  captains.forEach((item, round) => picked.splice(round * SOB_PER_ROUND, 0, item));
  return picked;
}
function updatePoll(r, expired = false) {
  const { auction, trade, total } = pollTally(r);
  if (!expired && auction <= total / 2 && trade <= total / 2 && auction + trade < total) return push(r);
  clearTimeout(r.poll.timer);
  r.poll = null;
  if (trade > auction) { r.postMode = "trade"; return finishRoster(r, "trade"); }
  // Multileilão (também em empate ou sem votos): sobras + cartas que não entraram no leilão. Sem trocas depois.
  r.postMode = "auction";
  r.sob = 1;
  r.teams.forEach(t => t.sob = 1);
  const cards = [...r.left, ...(r.pool || [])];
  const queue = cards.filter(it => r.teams.some(t => (elig(t, it) || t.sid) && t.budget >= 1));
  // só 20 cartas entram (5 rodadas de 4); o resto fica nas sobras
  const picked = pickMultiCards(queue, r.teams);
  const queued = new Set(picked);
  Object.assign(r, { queue: picked, left: cards.filter(it => !queued.has(it)), pool: [],
    idx: 0, cur: null, sale: null, tk: 0, st: "auction", round: 0, lots: null, sales: null });
  if (!queue.length) return finishRoster(r, r.teams.every(t => filled(t) === rosterSize(t)) ? "full" : "cards");
  return runAuction(r);
}
function squadStartError(r) {
  const N = r.teams.length, { mode, fmt } = r.cfg;
  if (r.teams.some(t => (mode === "4v4" ? t.p.length : t.p.filter(p => !p.fictional).length) < 4)) return "roster";
  if (!FMTS[mode]?.includes(fmt) || N < (fmt === "misto" ? 4 : 2)) return "format";
  return null;
}
function startSquadChamp(r, socket) {
  if (r.st !== "squad") return;
  const error = squadStartError(r);
  if (error) { socket?.emit("err", error); return; }
  prepareEwcStartingIgl(r);
  const { mode, fmt } = r.cfg;
  const q = r.cfg.q || 6, D = mode === "br" && fmt === "cr" ? 1 : r.cfg.days || 1;
  r.ch = mode === "br" ? mkBR(r, fmt, q, D, r.cfg.fin, r.cfg.cls) : mkChamp(r, fmt, Math.min(10, D));
  clearTimeout(r.to); r.to = null; r.squadEnd = null;
  r.st = "champ"; push(r);
}
function armSquad(r) {
  clearTimeout(r.to);
  r.to = setTimeout(() => {
    if (rooms[r.code] !== r || r.st !== "squad") return;
    if (leaderOffline(r)) push(r);
    else startSquadChamp(r);
  }, Math.max(0, r.squadEnd - Date.now()));
}
function finishRoster(r, result) {
  r.postResult = result;
  fill(r);
  r.st = "squad";
  r.squadEnd = Date.now() + SQUAD_MS;
  armSquad(r);
  push(r);
}
function bid(r, t, a) { const c = r.cur; c.bid = a; c.by = t; c.end = Math.max(c.end, Date.now() + 4000);
  const entry={name:t.name,amount:a,card:c.it.n,fictional:!!c.it.fictional};
  (r.bidFeed ||= []).push(entry);
  if(r.bidFeed.length>50)r.bidFeed.shift();
  pushBid(r,entry); }
const autoTeam = t => !t.sid; // só time sem técnico tem lance automático
const done = (r, c) => !r.teams.some(t => t != c.by && mayBid(r, t, c.it) && maxBid(t) > c.bid && !c.pass.has(t.id));
// ---------- Multileilão: 4 cartas ao mesmo tempo, cada técnico dá lance na que quiser, 15 s fixos ----------
function nextLots(r) {
  const lots = [];
  while (r.idx < r.queue.length && lots.length < SOB_PER_ROUND) {
    const it = r.queue[r.idx++];
    if (r.teams.some(t => mayBid(r, t, it) && maxBid(t) >= 1)) lots.push({ i: lots.length, it, bid: 0, by: null, pass: new Set() });
    else r.left.push(it);
  }
  if (!lots.length) { clearInterval(r.iv); r.lots = null; return finishRoster(r, "auction"); }
  (r.offeredCards ||= []).push(...lots.map(lot => lot.it.id));
  Object.assign(r, { round: (r.round || 0) + 1, lots, lotEnd: Date.now() + SOB_MS, cur: null, bidFeed: [] });
  push(r);
}
// quanto o técnico pode dar neste lote, contando o que ele já lidera nos outros (vaga e dinheiro)
function lotRoom(r, t, l) {
  const other = (r.lots || []).filter(x => x.by === t && x !== l), kind = l.it.k;
  const free = kind === "p" ? 5 - t.p.length : t.noStaff || t[kind] ? 0 : 1;
  const swap = t.out != null && (kind === "p" ? Number.isInteger(t.out) : t.out === kind) ? 1 : 0;
  if (other.filter(x => x.it.k === kind).length >= free + swap) return 0;
  return Math.max(0, t.budget - other.reduce((sum, x) => sum + x.bid, 0));
}
function pushLots(r, bidLot, passedBy) {
  const prices = r.lots.map(lot => [lot.bid, lot.by?.id ?? null]);
  for (const member of r.members) {
    const socket = io.sockets.sockets.get(member.sid);
    if (!socket) continue;
    if (socket.handshake.auth?.lotUpdates !== true) { emitState(socket, r, member); continue; }
    if (passedBy && passedBy.id !== member.tid) continue;
    const team = r.teams[member.tid];
    const limits = team ? r.lots.map(lot => lotRoom(r, team, lot)) : null;
    const passed = team ? r.lots.map(lot => lot.pass.has(team.id) ? 1 : 0) : null;
    socket.emit("lotUpdate", [r.code, r.round, prices, limits, passed, bidLot?.i ?? null]);
  }
}
function lotBid(r, t, l, a) {
  l.bid = a; l.by = t;
  (r.bidFeed ||= []).push({ name: t.name, amount: a, card: l.it.n, fictional: !!l.it.fictional });
  if (r.bidFeed.length > 50) r.bidFeed.shift();
  pushLots(r, l);
}
function allPeoplePassedLots(r) {
  const connected = r.teams.filter(team => team.sid && io.sockets.sockets.has(team.sid));
  return connected.length > 0 && connected.every(team => r.lots.every(lot => lot.pass.has(team.id)));
}
function tickLots(r) {
  if (Date.now() >= r.lotEnd || allPeoplePassedLots(r)) return closeLots(r);
  if (Math.random() < .25) { // bots: escolhem um lote e cobrem, ou passam
    const l = R(r.lots), b = l && R(r.teams.filter(t => autoTeam(t) && l.by !== t && !l.pass.has(t.id) && canBid(t, l.it)));
    if (b) { const m = Math.min(Math.round(botVal(b, l.it) * (l.it.igl && b.iglReq ? (b.p.some(p => p.igl) ? .7 : 1.5) : 1)), lotRoom(r, b, l)); if (l.bid + 1 <= m) lotBid(r, b, l, l.bid + (l.bid + 2 <= m && Math.random() < .3 ? 2 : 1)); else l.pass.add(b.id); }
  }
  // Fecha quando ninguém conectado pode ou quer cobrir nenhum lote.
  if (r.lots.some(lot => r.teams.some(team => {
    if (lot.by === team || lot.pass.has(team.id)) return false;
    if (autoTeam(team)) return canBid(team, lot.it) && lotRoom(r, team, lot) > lot.bid;
    if (!io.sockets.sockets.has(team.sid) || !mayBid(r, team, lot.it)) return false;
    if (canBid(team, lot.it)) return lotRoom(r, team, lot) > lot.bid;
    const committed = r.lots.reduce((sum, item) => sum + (item.by === team ? item.bid : 0), 0);
    return team.budget - committed > lot.bid;
  }))) return;
  closeLots(r);
}
function closeLots(r) {
  const lots = r.lots; r.lots = null; r.lotEnd = null; r.sales = [];
  for (const l of lots) r.sales.push(award(r, l));
  r.sale = r.sales.at(-1);
  if (!r.sales.some(sale => sale.to != null)) return next(r);
  push(r); r.to = setTimeout(() => next(r), 2500);
}
// entrega a carta ao vencedor (ou manda para as sobras); no Multileilão confere de novo vaga e dinheiro
function award(r, c) {
  const { it, bid: p } = c; let by = c.by;
  if (by && (by.budget < p || !canBid(by, it))) by = null;
  if (!by) { r.left.push(it); return { id: ++r.sid, n: it.n, to: null, p: 0 }; }
  if (!resenha.free(r, by)) by.budget -= p;
  it.paid = p; // quanto o técnico pagou pela carta
  let gone = null;
  if (!elig(by, it) && swapFits(by, it)) { // troca: a carta marcada sai e volta para o leilão
    if (it.k == "p") { gone = by.p[by.out]; by.p[by.out] = it; } else { gone = by[it.k]; by[it.k] = it; }
    by.out = null; r.left.push(gone); // a carta trocada vai para as sobras
  } else it.k == "p" ? by.p.push(it) : by[it.k] = it;
  if (!r.rz) markPick(it, r.cfg.theme); // "jogador mais escolhido"
  const coach = r.members.find(m => m.tid === by.id && !m.spectator);
  if (coach && !it.fictional && !r.rz) { // recorde: lance mais caro (geral e por modo: mapa aberto / 4v4)
    const mk = r.cfg.mode === "4v4" ? "4v4" : "br", rec = { v: p, name: it.n, club: it.team, kind: it.k, coach: coach.name, team: by.name, theme: r.cfg.theme, at: Date.now() }, old = site.records || {};
    const top = p > (old.topBid?.v || 0), topM = p > (old.byMode?.[mk]?.topBid?.v || 0);
    const byTheme = { ...old.byTheme };
    const topTheme = !coach.hideMoney && rememberThemeBid(byTheme, { ...rec, mode: mk }, mk);
    const profileBests = {...site.profileBests};
    const keys = [profileKey("c", coach.name)];
    if (it.k === "p") keys.push(profileKey("p", it.n, r.cfg.theme, it.team));
    if (!coach.hideMoney) for (const key of keys) rememberBest(profileBests, key, "topBid", {...rec, mode: mk});
    const changed = keys.some(key => profileBests[key] !== site.profileBests?.[key]);
    if (top || topM || topTheme || changed) saveSite({ ...site, profileBests, records: { ...old, byTheme, ...(top ? { topBid: rec } : {}), byMode: { ...(old.byMode || {}), [mk]: { ...(old.byMode?.[mk] || {}), ...(topM ? { topBid: rec } : {}) } } } });
  }
  return { id: ++r.sid, n: it.n, to: by.name, teamLogo: by.logo, cardId: it.id, p, out: gone ? gone.n : null };
}
function tick(r) {
  if (r.lots) return tickLots(r);
  const c = r.cur; if (!c) return;

  if (Math.random() < .09) {
    const b = R(r.teams.filter(t => autoTeam(t) && elig(t, c.it) && t != c.by && !c.pass.has(t.id)));
    if (b) { const m = Math.min(Math.round(botVal(b, c.it) * (c.it.igl && b.iglReq ? (b.p.some(p => p.igl) ? .7 : 1.5) : 1)), maxBid(b)); if (c.bid + 1 <= m) bid(r, b, c.bid + (c.bid + 2 <= m && Math.random() < .3 ? 2 : 1)); else { c.pass.add(b.id); pushBid(r); } }
  }
  if (c.end - Date.now() <= 0 || done(r, c)) {
    r.cur = null; r.sale = award(r, c);
    push(r); r.to = setTimeout(() => next(r), 1000);
  }
}
function fill(r) {
  // Uma carta real só pode aparecer em um elenco, mesmo se sobrou em duas listas.
  for (const team of r.teams) {
    team.p = team.p.filter(player => !player.fictional);
    if (team.c?.fictional) team.c = null;
    if (team.a?.fictional) team.a = null;
  }
  const taken = new Set(r.teams.flatMap(team => [...team.p, team.c, team.a]).filter(Boolean).map(card => card.id));
  const seen = new Set(taken);
  const offered = new Map((r.offeredCards || []).map((id, index) => [id, index]));
  const remaining = [...(r.left || [])].reverse().concat(r.pool || [], (r.queue || []).slice(r.idx || 0));
  const cards = remaining.filter(card => {
    if (card.fictional || seen.has(card.id)) return false;
    seen.add(card.id);
    return true;
  }).sort((a, b) => (offered.get(b.id) ?? -1) - (offered.get(a.id) ?? -1));
  const order = sh(r.teams).sort((a, b) => Number(!!b.sid) - Number(!!a.sid));

  // Reserve IGLs para os times que ainda precisam de um, enquanto houver vagas.
  const captains = cards.filter(card => card.k === "p" && card.igl);
  for (const team of order) {
    if (!captains.length) break;
    if (team.iglReq && team.p.length < 5 && !team.p.some(player => player.igl)) {
      const captain = captains.shift();
      team.p.push(captain);
      taken.add(captain.id);
    }
  }
  for (const kind of ["p", "c", "a"]) {
    const available = cards.filter(card => card.k === kind && !taken.has(card.id));
    const rounds = kind === "p" ? 5 : 1;
    for (let round = 0; round < rounds && available.length; round++) {
      const batch = kind === "p" ? [...order].sort((a,b) => a.p.length - b.p.length) : order;
      for (const team of batch) {
        if (!available.length) break;
        if (kind === "p" ? team.p.length >= 5 : team[kind]) continue;
        const card = available.shift();
        if (kind === "p") team.p.push(card);
        else team[kind] = card;
        taken.add(card.id);
      }
    }
  }
  r.left = cards.filter(card => !taken.has(card.id));
  r.pool = [];
  r.teams.forEach(t => {
    const rates = [...t.p, t.c, t.a].filter(Boolean).map(item => item.r);
    const base = dat(r).players;
    const average = values => Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
    const rating = average(rates.length ? rates : base.map(p => p.r));
    const clubs = new Map();
    for (const player of t.p) if (player.team) clubs.set(player.team, (clubs.get(player.team) || 0) + 1);
    const club = [...clubs].sort((a,b) => b[1]-a[1])[0]?.[0] || t.logo || "";
    const fictional = (k, slot, role) => ({
      id: "fictional:" + t.id + ":" + k + ":" + slot, k, n: "Fictício " + slot,
      team: club, role, r: rating, fictional: true
    });
    if (r.cfg.mode === "4v4") {
      while (t.p.length < 4) t.p.push(fictional("p", t.p.length + 1, "RUSHER"));
    }
    if (THEMES[r.cfg.theme]?.staff !== false) {
      if (!t.c) t.c = fictional("c", 6, "COACH");
      if (!t.a) t.a = fictional("a", 7, "ANALISTA");
    }
    if (!t.arr) t.p.sort((a, b) => er(t, b) - er(t, a));
    if (r.cfg.theme === "ewc") assignEwcCaptain(t);
    const ig = t.p.findIndex(p => p.igl); if (t.iglReq && ig >= 4) [t.p[3], t.p[ig]] = [t.p[ig], t.p[3]]; // o IGL sempre joga
    if (!t.sid) botLineup(t);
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
const res = (c, x) => x == null ? null : typeof x == "number" ? x : x[0] == "W" ? c.W[x.slice(1)] : x[0] == "L" ? c.L[x.slice(1)] : rank(c, c.gr[x.charCodeAt(0) - 65])[x[1] - 1];
function playerStats(c, team, player) {
  const key = team.id + ":" + player.id;
  if (!c.mvp.has(key)) c.mvp.set(key, {
    team: team.id, n: player.n, fictional: !!player.fictional, kills: 0, revives: 0
  });
  return c.mvp.get(key);
}
function mvpRanking(c) {
  const ranking = [...(c.live && c.liveMvp ? c.liveMvp : c.mvp).values()] /* queda rolando: placar de antes dela, para não adiantar */.sort((a,b) =>
    b.kills - a.kills || b.revives - a.revives || a.n.localeCompare(b.n) || a.team - b.team);
  let rank = 0;
  return ranking.map((player, i) => {
    const prev = ranking[i - 1];
    if (!prev || prev.kills !== player.kills || prev.revives !== player.revives) rank = i + 1;
    return { ...player, rank };
  });
}
function teamPlayersView(r, c, tid) {
  const t = r.teams[tid]; if (!t) return null;
  const src = c.live && c.liveMvp ? c.liveMvp : c.mvp;
  return t.p.map((p, idx) => {
    const st = src?.get(tid + ":" + p.id);
    return { id: p.id, n: p.n, role: p.role, starter: idx < 4, kills: st?.kills || 0, revives: st?.revives || 0, played: st?.played || 0 };
  });
}
function mkChamp(r, fmt, days = 1) {
  const ffcm = isFFCM(r.cfg?.theme) && r.teams.length === ffcmCfg(r.cfg?.theme).total;
  const bracket = ffcm ? THEMES[r.cfg.theme].clash?.bracket : null;
  if (ffcm) fmt = ffcmCfg(r.cfg?.theme).fmt;
  const c = { mode: "4v4", fmt, mvp: new Map(), si: 0, W: {}, L: {}, hist: [], last: null, gr: [], T: {}, busy: 0 };
  r.teams.forEach(t => c.T[t.id] = { p: 0, sw: 0, sl: 0, rw: 0, rl: 0, mw: 0, ml: 0 });
  const ids = sh(r.teams.map(t => t.id)), N = ids.length, S = []; let id = 0;
  const g = (a, b, bo, t) => ({ id: ++id, a, b, bo, t });
  if (fmt == "liga") c.gr = [ids];
  if (fmt == "misto") c.gr = [ids.slice(0, Math.ceil(N / 2)), ids.slice(Math.ceil(N / 2))];
  if (bracket === "fourGroups") {
    c.ffcm = true; c.days = 4;
    c.gr = Array.from({ length: 4 }, (_, i) => ids.slice(4 * i, 4 * i + 4));
    const matches = c.gr.map(rounds);
    for (let i = 0; i < 3; i++) S.push({ day: i === 0 ? 1 : 2, n: `Fase de grupos · Rodada ${i + 1}`,
      gs: matches.flatMap(group => group[i].map(([a, b]) => g(a, b, 1, 1))) });
    const quarter = [["A1","B2"],["C1","D2"],["B1","A2"],["D1","C2"]].map(([a,b])=>g(a,b,3));
    const semis = [g("W"+quarter[0].id,"W"+quarter[1].id,3),g("W"+quarter[2].id,"W"+quarter[3].id,3)];
    S.push({ day:3,n:"Quartas de final",gs:quarter },{ day:4,n:"Semifinais",gs:semis },
      { day:4,n:"Grande final",gs:[g("W"+semis[0].id,"W"+semis[1].id,5)] });
  } else if (bracket === "double") {
    c.ffcm = true; c.days = 2; c.gr = [];
    const q = Array.from({length:4},(_,i)=>g(ids[2*i],ids[2*i+1],3));
    const a=g("W"+q[0].id,"W"+q[1].id,3), b=g("W"+q[2].id,"W"+q[3].id,3);
    const l1=g("L"+q[0].id,"L"+q[1].id,3), l2=g("L"+q[2].id,"L"+q[3].id,3);
    const l3=g("W"+l1.id,"L"+b.id,3), l4=g("W"+l2.id,"L"+a.id,3);
    const lower=g("W"+l3.id,"W"+l4.id,3), upper=g("W"+a.id,"W"+b.id,5);
    const last=g("W"+lower.id,"L"+upper.id,5);
    S.push({day:1,n:"Chave superior · Quartas de final",gs:q},{day:1,n:"Semifinais da chave superior",gs:[a,b]},
      {day:1,n:"Chave inferior · Rodada 1",gs:[l1,l2]},{day:1,n:"Chave inferior · Rodada 2",gs:[l3,l4]},
      {day:2,n:"Semifinal da chave inferior",gs:[lower]},{day:2,n:"Final da chave superior",gs:[upper]},
      {day:2,n:"Final da chave inferior",gs:[last]},{day:2,n:"Grande final",gs:[g("W"+upper.id,"W"+last.id,5)]});
  } else if (ffcm && bracket !== "knockout") {
    c.ffcm = true;
    c.days = ffcmCfg(r.cfg?.theme).days;
    const groupDays = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]];
    if (N === 16) {
      // Split 1: Dia 1 = mata-mata, 8 confrontos MD3 sorteados. Os 8 vencedores vão à fase de grupos.
      c.ffcm16 = true;
      const playins = Array.from({ length: 8 }, (_, i) => g(ids[2 * i], ids[2 * i + 1], 3));
      S.push({ day: 1, n: "Dia 1 · Mata-mata (MD3)", gs: playins });
      // Grupos definidos pelos vencedores do mata-mata (c.gr é preenchido ao fim do Dia 1).
      c.grRef = [playins.slice(0, 4).map(m => "W" + m.id), playins.slice(4, 8).map(m => "W" + m.id)];
      c.gr = [[], []];
      groupDays.forEach((pairs, i) => S.push({
        day: i + 2, n: `Dia ${i + 2} · Fase de grupos`,
        gs: c.grRef.flatMap(group => pairs.map(([a, b]) => g(group[a], group[b], 3, 1)))
      }));
    } else {
      groupDays.forEach((pairs, i) => S.push({
        day: i + 1, n: `Dia ${i + 1} · Fase de grupos`,
        gs: c.gr.flatMap(group => pairs.map(([a, b]) => g(group[a], group[b], 3, 1)))
      }));
    }
  } else if (fmt != "copa") {
    const groupRounds = c.gr.map(rounds);
    for (let i = 0; i < Math.max(...groupRounds.map(group => group.length)); i++) {
      S.push({ n: `${fmt === "liga" ? "Rodada" : "Grupos: rodada"} ${i + 1}`,
        gs: groupRounds.flatMap(group => (group[i] || []).map(([a, b]) => g(a, b, 3, 1))) });
    }
  }
  if (fmt == "copa") {
    const seriesSize = k => k === 1 || (bracket === "knockout" && k === 2) ? 5 : 3;
    let sz = 1; while (sz < N) sz *= 2;
    const L = [...ids, ...Array(sz - N).fill(null)]; let k = sz / 2, cur = Array.from({ length: k }, (_, i) => g(L[i], L[sz - 1 - i], seriesSize(k)));
    for (;;) {
      S.push({ n: k == 1 ? "Final" : k == 2 ? "Semifinais" : k == 4 ? "Quartas de final" : `Rodada de ${k * 2}`, gs: cur,
        ...(bracket === "knockout" ? { day: N > 4 && k < 4 ? 2 : 1 } : {}) });
      if (k == 1) break; k /= 2; const p = cur;
      cur = Array.from({ length: k }, (_, i) => g("W" + p[2 * i].id, "W" + p[2 * i + 1].id, seriesSize(k)));
    }
    if (bracket === "knockout") { c.ffcm = true; c.days = ffcmCfg(r.cfg.theme).days; }
  }
  if (fmt == "misto" && bracket !== "fourGroups" && bracket !== "double") {
    if (N == 8 || c.ffcm16) { // chave oficial do FFCM (upper/lower), G1 a G10
      const a = g("A1", "B2", 3), b = g("B1", "A2", 3), cc = g("B3", "A4", 3), d = g("A3", "B4", 3), e = g("W" + cc.id, "L" + a.id, 3), f = g("W" + d.id, "L" + b.id, 3);
      const s2 = g("W" + e.id, "W" + f.id, 3), s1 = g("W" + a.id, "W" + b.id, 5), l = g("W" + s2.id, "L" + s1.id, 5), fi = g("W" + s1.id, "W" + l.id, 5);
      if (ffcm) {
        const base = c.ffcm16 ? 5 : 4; // Split 1 tem o Dia 1 de mata-mata, então os playoffs começam no Dia 5.
        S.push({ day: base, n: `Dia ${base} · Playoffs (G1 a G4)`, gs: [a, b, cc, d] },
          { day: base + 1, n: `Dia ${base + 1} · Playoffs (G5 e G6)`, gs: [e, f] },
          { day: base + 1, n: `Dia ${base + 1} · Playoffs (G7)`, gs: [s2] },
          { day: base + 2, n: `Dia ${base + 2} · Final superior (G8)`, gs: [s1] },
          { day: base + 2, n: `Dia ${base + 2} · Final inferior (G9)`, gs: [l] },
          { day: base + 2, n: `Dia ${base + 2} · Grande final (G10)`, gs: [fi] });
      } else {
        S.push({ n: "Finais: dia 1 (G1 a G4)", gs: [a, b, cc, d] }, { n: "Finais: dia 2 (G5 e G6)", gs: [e, f] }, { n: "Finais: G7 e G8", gs: [s2, s1] }, { n: "Finais: G9", gs: [l] }, { n: "Grande final (G10)", gs: [fi] });
      }
    } else { const a = g("A1", "B2", 5), b = g("B1", "A2", 5); S.push({ n: "Semifinais", gs: [a, b] }, { n: "Grande final", gs: [g("W" + a.id, "W" + b.id, 5)] }); }
  }
  if (!ffcm && days > 1) { const D = Math.min(days, S.length); S.forEach((x, i) => { x.day = Math.floor(i * D / S.length) + 1; x.n = `Dia ${x.day} · ${x.n.replace(/^Finais: dia \d+ /, "Finais ")}`; }); c.days = D; } // rodadas = dias: as etapas são divididas entre os dias
  c.S = S; return c;
}
// ---------- 4v4 (Clash Squad, regras do FFCM) ----------
// Cada mapa vai a 6 rounds (máx. 11). Cada round acontece numa área (POI) do mapa, na ordem do FFCM,
// e os times trocam de lado a cada 3 rounds. Economia "Estilo Esports": cada jogador recebe por round
// a renda do número do round + bônus de vitória/derrota (+300 por abate, +300 se o time pega o drop),
// compra na loja do mapa e guarda o que sobra. Quem sobrevive mantém arma e colete/capacete.
const CS_POIS = { // em % da imagem do mapa (posição da loja de cada área)
  Bermuda: [["Sentosa", 86.7, 78], ["Clock Tower", 33.1, 61.6], ["Observatory", 12.6, 33.9], ["Peak", 57.7, 51.9], ["Mill", 70.4, 27.9], ["Hangar", 19.8, 52.4], ["Shipyard", 39, 13.6]],
  Nexterra: [["Galeria Deca", 57, 80.2], ["Museu", 15.6, 33.2], ["Fazendinha", 36.6, 48], ["Tirolesa", 64.4, 46.8], ["Planetário", 19.4, 77.7], ["Cidade Velha", 79, 49.1], ["Universidade", 44.7, 22.5]],
  Kalahari: [["Labirinto", 12.2, 58.9], ["Posto de Comando", 61, 65], ["Porto Seguro", 80.6, 54.6], ["Refinaria", 47.7, 51.1], ["Playground", 60.4, 38.4], ["Prisão", 83.1, 35.5], ["Câmara", 72.8, 21.6]],
  Solara: [["Aquário", 89, 65], ["Arco", 36.1, 42.2], ["Piscinão", 51.5, 91.2], ["Enseada", 83.9, 84.9], ["Floresópolis", 42, 63.2], ["Moinho de Vento", 79.6, 21.4], ["Roliúde", 23.8, 77.6]]
};
// Armas de cada loja (prints do jogo, na ordem da loja). M500/USP-2/etc. custam 400/500; as outras são estimadas pela ordem.
const CS_SHOP = {
  Bermuda: ["M500", "USP-2", "Mini UZI", "Águia do Deserto", "G36", "MP5", "AK", "Skorp", "Thompson", "Parafal", "M7", "M1014-III", "MP40", "SCAR-II", "AC80", "M1887", "M590", "M1887-X", "Groza-X", "AWM"],
  Nexterra: ["M500", "G18", "Mini UZI", "Águia do Deserto", "Atiradeira", "MP5", "AUG", "AK", "Skorp", "VSS", "RPK", "M1887", "M1014-III", "SCAR-II", "Winchester-III", "MP40", "Trogon", "Thompson-X", "M1887-X", "Groza-X"],
  Kalahari: ["M500", "USP-2", "Águia do Deserto", "M1917", "G36", "MAC10", "XM8", "UMP", "VSS", "RPK", "M4A1-X", "MAG-7", "M7", "SCAR-II", "M1887", "AC80", "Trogon", "M1887-X", "Harpia", "AWM"],
  Solara: ["M500", "M1873", "M1917", "Mini UZI", "AN94", "MAC10", "XM8", "UMP", "Skorp", "MAG-7", "M14-II", "M7", "MP40", "M1887", "M1014-III", "SKS", "Thompson-X", "M590", "M1887-X", "AWM"]
};
const CS_PRICES = [400, 500, 700, 900, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000, 2200, 2400, 2600, 2800, 3000, 3200, 3500];
const CS_INCOME = [500, 800, 1100, 1400, 1900, 2500, 2700, 2900, 3300, 3600, 9999]; // renda de cada round (1º ao 11º)
const CS_WIN = 600, CS_LOSS = [300, 1000, 2300], CS_KILL = 300, CS_DROP = 300, CS_MAX = 9999;
const CS_ITEMS = { colete: 400, capacete: 200, gel: 200, granada: 100 }; // colete nv.2, capacete nv.2, parede de gel, utilitário
const CS_SHOTGUN = /M1887|M1014|MAG-7|M590|Trogon|M1873|Winchester/, CS_SNIPER = /AWM|M1917|SKS|M14|AC80|VSS|Harpia/;
const CS_SAFE_AT = .6, CS_SAFE_RISK = .35; // a partir de 60% do round a safe pode matar quem está fora; chance cresce até o fim
const CS_ROUND_MS = 12000, CS_GAP_MS = 5000; // duração de cada round no mapa ao vivo; pausa na troca de mapa
const csWeapon = (map, w) => { const k = (CS_SHOP[map] || CS_SHOP.Bermuda).indexOf(w); return { w, price: CS_PRICES[Math.max(0, k)] }; };
const csPower = (map, w) => w ? 1 + .4 * (csWeapon(map, w).price - 400) / 3100 : .85; // arma melhor = mais força (sem arma comprada: pistola de spawn)
// compra de um jogador: arma pela função (rusher prefere escopeta; só o support usa sniper, um por time) e depois proteção/utilitários
const csKind = w => CS_SNIPER.test(w) ? "sniper" : CS_SHOTGUN.test(w) ? "shotgun" : "rifle";
function csBuy(map, pl, budget, role, sniperTaken) {
  const shop = (CS_SHOP[map] || CS_SHOP.Bermuda).map(w => csWeapon(map, w));
  const fits = shop.filter(x => x.price <= budget && x.price > (pl.w ? csWeapon(map, pl.w).price : 0));
  const want = (role === "SUPPORT" || role === "SNIPER") && !sniperTaken ? "sniper" : role === "RUSHER" && Math.random() < .6 ? "shotgun" : "rifle";
  const pick = fits.filter(x => csKind(x.w) === want).at(-1) || fits.filter(x => csKind(x.w) !== "sniper").at(-1);
  if (pick) { pl.w = pick.w; pl.coins -= pick.price; }
}
// Personagens com habilidade ativa (habilidade única ativada, como no FFCM). b = força a mais para quem usa.
const CS_CHARS = [
  { id: "alok", n: "Alok", h: "Som na Caixa", d: "Aura que cura e acelera", b: .06 },
  { id: "skyler", n: "Skyler", h: "Quebradeira", d: "Quebra paredes de gel", b: .06 },
  { id: "chrono", n: "Chrono", h: "Escudo Tunado", d: "Campo que bloqueia 800 de dano", b: .05 },
  { id: "wukong", n: "Wukong", h: "Ilusão", d: "Vira arbusto por 15 s", b: .04 },
  { id: "tatsuya", n: "Tatsuya", h: "Disparo Rebelde", d: "Arrancada rápida (2 cargas)", b: .05 },
  { id: "dimitri", n: "Dimitri", h: "Batida da Cura", d: "Zona de cura; derrubado levanta sozinho", b: .05 },
  { id: "xayne", n: "Xtrema", h: "Dano Radical", d: "Escudo extra temporário", b: .05 },
  { id: "steffie", n: "Steffie", h: "Abrigo de Tinta", d: "Área anti-granada que restaura colete", b: .04 },
  { id: "homer", n: "Homero", h: "Olho de Argos", d: "Drone que causa dano e deixa lento", b: .05 },
  { id: "kenta", n: "Kenta", h: "Proteção do Samurai", d: "Escudo frontal que reduz dano", b: .05 },
  { id: "a124", n: "A124", h: "Emoção da Batalha", d: "Onda que trava habilidades inimigas", b: .04 },
  { id: "iris", n: "Íris", h: "RaStReAdOrAh", d: "Tiro no gel marca inimigos", b: .05 },
  { id: "orion", n: "Órion", h: "Onda Escarlate", d: "Fica imune e suga vida", b: .05 },
  { id: "santino", n: "Santino", h: "Manequim de Transporte", d: "Manequim que troca de lugar com você", b: .04 },
  { id: "ray", n: "Ray", h: "Vínculo do Eclipse", d: "Marca o inimigo e derruba com pouca vida", b: .05 },
  { id: "morse", n: "Morse", h: "Código Furtivo", d: "Modo furtivo com velocidade e escudo", b: .04 },
  { id: "kassie", n: "Kassie", h: "Eletroterapia", d: "Vínculo que cura um aliado", b: .05 },
  { id: "koda", n: "Koda", h: "Visão Boreal", d: "Revela inimigos e acelera", b: .04 },
  { id: "ryden", n: "Ryden", h: "Na Teia da Aranha", d: "Aranha explosiva que prende", b: .04 },
  { id: "ignis", n: "Ignis", h: "Paredão de Fogo", d: "Cortina de fogo que queima e derrete gel", b: .04 },
  { id: "evelyn", n: "Evelyn", h: "Entregando o Ouro", d: "Localiza inimigos em 80 m", b: .04 },
  { id: "kamir", n: "Kamir", h: "Lição do Professor", d: "Mais PE e cura em equipe", b: .04 },
  { id: "nero", n: "Nero", h: "Mente Gélida", d: "Zona que impede gel e causa dano", b: .04 },
  { id: "oscar", n: "Oscar", h: "Impacto Insano", d: "Avanço que quebra gel e empurra", b: .04 }
];
// p = tem foto em public/img/chars/<id>.webp (sem foto o cliente mostra a inicial)
for (const x of CS_CHARS) x.p = fs.existsSync(path.join(__dirname, "public/img/chars", x.id + ".webp")) ? 1 : 0;
const CS_CHAR = Object.fromEntries(CS_CHARS.map(x => [x.id, x]));
// FFCM, 19 mapas dos Dias 1 e 2: +1 ponto percentual com 2 ou 3 vitórias e +2 a partir de 4.
// Desconta 1 ponto percentual com 75% ou mais de derrotas em pelo menos 3 mapas disputados.
const FFCM_CHAR_BONUS = { xayne: .07, chrono: .07, oscar: .06, koda: .06, nero: .06, kenta: .07, a124: .06, iris: .07, tatsuya: .06, santino: .05, morse: .03, ignis: .05, ray: .04 };
const csCharBonus = (id, theme) => (isFFCM(theme) ? FFCM_CHAR_BONUS[id] : undefined) ?? CS_CHAR[id]?.b ?? 0;
const FFCM_CHARS = CS_CHARS.map(char => ({ ...char, b: csCharBonus(char.id, "ffcm") }));
const ffcmPairKey = (player, char) => `${nz(player)}:${char}`;
const ffcmPairStats = new Map();
for (const { teams, maps } of require("./data/ffcm-picks.json")) {
  for (const { winner, picks } of maps) {
    if (!teams.includes(winner)) continue;
    picks.forEach((side, index) => {
      for (const [player, char] of Object.entries(side)) {
        const key = ffcmPairKey(player, char);
        const stats = ffcmPairStats.get(key) || { games: 0, wins: 0 };
        stats.games++;
        if (teams[index] === winner) stats.wins++;
        ffcmPairStats.set(key, stats);
      }
    });
  }
}
function csPlayerCharBonus(player, char, theme) {
  const base = csCharBonus(char, theme);
  if (!isFFCM(theme) || THEMES[theme].clash) return base;
  const stats = ffcmPairStats.get(ffcmPairKey(player, char));
  if (!stats) return base;
  if (stats.games >= 3 && stats.wins / stats.games <= .25) return base - .01;
  return base + Math.min(.03, stats.wins * .02);
}
// Picks e bans de cada série (FFCM): A bane, B bane, A escolhe 1, B escolhe 2, A escolhe 2, B escolhe 2, A escolhe 1.
const DRAFT_ORDER = [[0, "ban"], [1, "ban"], [0, "pick"], [1, "pick"], [1, "pick"], [0, "pick"], [0, "pick"], [1, "pick"], [1, "pick"], [0, "pick"]];
const DRAFT_MS = 20000, DRAFT_BOT_MS = 1200, DRAFT_SETUP_MS = 10000;
const draftFree = d => CS_CHARS.filter(x => !d.bans.flat().includes(x.id) && !d.picks.flat().includes(x.id));
const draftBot = (d, team, theme) => {
  const free = draftFree(d);
  if (team?.p?.length && theme) {
    const favs = new Set(team.p.map(p => (c9Player(theme, p.n)?.ch || "").toLowerCase()).filter(Boolean));
    const hit = free.find(x => favs.has(x.n.toLowerCase()) || favs.has(x.id));
    if (hit) return hit.id;
  }
  const sorted = free.sort((x, y) => csCharBonus(y.id, theme) - csCharBonus(x.id, theme));
  return sorted[Math.floor(Math.random() * Math.min(3, sorted.length))].id;
}; // prioriza personagem real do período C9 ou um dos 3 melhores livres
function draftApply(d, id) {
  const [side, kind] = DRAFT_ORDER[d.step]; if (!draftFree(d).some(x => x.id === id)) return false;
  (kind === "ban" ? d.bans : d.picks)[side].push(id); d.step++; d.t0 = Date.now(); return true;
}
const draftAuto = theme => { const d = { bans: [[], []], picks: [[], []], step: 0 }; while (d.step < DRAFT_ORDER.length) draftApply(d, draftBot(d, null, theme)); return d; };
const FFCM_POI_INDEX = [0, 0, 1, 2, 2, 3, 4, 4, 5, 6, 6];
function csRound(map, n, teams, kit, coins, streak, theme, firstSideA, ffcm, rz) {
  const sideA = (firstSideA + (ffcm ? n - 1 : Math.floor((n - 1) / 3))) % 2;
  const [pn, px, py] = (CS_POIS[map] || CS_POIS.Bermuda)[ffcm ? FFCM_POI_INDEX[n - 1] : (n - 1) % 7];
  // compra
  const buy = teams.map((team, ti) => {
    const avg = coins[ti].reduce((a, b) => a + b, 0) / 4, full = n === 1 || n === 11 || avg >= 2000 || streak[ti] <= -2;
    return team.p.slice(0, 4).map((p, k) => {
      const pl = kit[ti][k]; pl.coins = coins[ti][k];
      const sniperTaken = kit[ti].some((x, j) => j !== k && x.w && csKind(x.w) === "sniper");
      if (full || !pl.w) csBuy(map, pl, !full ? Math.min(pl.coins, 700) : pl.coins >= 2200 && !pl.colete ? pl.coins - 400 : pl.coins, p.role, sniperTaken);
      for (const [it, price] of Object.entries(CS_ITEMS)) if (!pl[it] && pl.coins >= price && (full || it === "capacete")) { pl[it] = 1; pl.coins -= price; }
      coins[ti][k] = pl.coins;
      return { n: p.n, w: pl.w || "", c: pl.colete ? 1 : 0, h: pl.capacete ? 1 : 0, g: pl.gel ? 1 : 0, $: pl.coins, ch: pl.ch || "" };
    });
  });
  // drop evolutivo: cai no meio da área e fica mais forte com os rounds; quem pega ganha força e moedas
  const tier = n <= 3 ? 1 : n <= 7 ? 2 : 3;
  const pw = teams.map((team, ti) => team.p.slice(0, 4).map((p, k) => {
    const pl = kit[ti][k], c9 = c9Player(theme, p.n);
    const c9Edge = c9 ? 1 + Math.min(.08, c9.kpm * .025 + (c9.hsPct || 0) * .001) : 1;
    return Math.max(5, er(team, p) - 45) * c9Edge * teamForm(team).k
      * resenha.teamPower(rz, team.id) * (resenha.isBugged(rz, team, p) ? .05 : 1)
      * (1 + csPlayerCharBonus(p.n, pl.ch, theme)) * csPower(map, pl.w)
      * (pl.colete ? 1.08 : 1) * (pl.capacete ? 1.04 : 1) * (pl.gel ? 1.02 : 1) * (pl.granada ? 1.02 : 1);
  }));
  const sum = x => x.reduce((a, b) => a + b, 0);
  const dropTeam = Math.random() < .8 ? (Math.random() < sum(pw[0]) / (sum(pw[0]) + sum(pw[1])) ? 0 : 1) : null;
  if (dropTeam != null) pw[dropTeam] = pw[dropTeam].map(v => v * (1 + .05 * tier));
  // troca de tiro até um time ficar sem ninguém
  const alive = [[0, 1, 2, 3], [0, 1, 2, 3]], kills = [], times = Array.from({ length: 7 }, () => .3 + Math.random() * .62).sort((a, b) => a - b);
  while (alive[0].length && alive[1].length) {
    // round que demora: a safe já fechou no POI e dá 50 de dano por segundo; quem fica fora pode morrer para ela (sem abate)
    const t = times[kills.length];
    if (t > CS_SAFE_AT && Math.random() < CS_SAFE_RISK * (t - CS_SAFE_AT) / (1 - CS_SAFE_AT)) {
      const vs = Math.random() < .5 ? 0 : 1, v = alive[vs][Math.floor(Math.random() * alive[vs].length)];
      alive[vs].splice(alive[vs].indexOf(v), 1);
      kills.push({ t: +t.toFixed(3), ks: 1 - vs, k: -1, v, w: "Safe", z: 1 });
      continue;
    }
    const pick = ti => { let roll = Math.random() * sum(alive[ti].map(k => pw[ti][k])); return alive[ti].find(k => (roll -= pw[ti][k]) < 0) ?? alive[ti][0]; };
    const a = pick(0), b = pick(1), pa = pw[0][a] ** 2, pb = pw[1][b] ** 2;
    const ks = Math.random() < pa / (pa + pb) ? 0 : 1, kk = ks ? b : a, vk = ks ? a : b;
    alive[1 - ks].splice(alive[1 - ks].indexOf(vk), 1);
    kills.push({ t: +times[kills.length].toFixed(3), ks, k: kk, v: vk, w: kit[ks][kk].w || "Pistola" });
  }
  // o round acaba logo depois do último abate: estica os horários para o último cair em ~88% do round (sem ficar parado com um time só)
  const lastT = kills.at(-1)?.t || .88; if (lastT < .88) for (const k of kills) k.t = +(.3 + (k.t - .3) * (.58 / Math.max(.05, lastT - .3))).toFixed(3);
  const win = alive[0].length ? 0 : 1;
  for (const hit of kills) {
    hit.ht = +(hit.t - .09 - Math.random() * .12).toFixed(3);
    hit.hp = hit.z ? 150 : 40 + Math.floor(Math.random() * 121);
  }
  return { n, pn, poi: [px, py], side: sideA, buy, drop: dropTeam == null ? null : { ti: dropTeam, tier, t: +(.22 + Math.random() * .1).toFixed(3) }, kills, win, alive };
}
// chars: personagem de cada titular (k-ésima escolha do time vai para o k-ésimo titular)
function csGame(r, map, teams, lineups, chars, firstSideA = 0) {
  const kit = [0, 1].map(ti => [0, 1, 2, 3].map(k => ({ ch: chars?.[ti]?.[k] || "" }))), coins = [0, 1].map(() => [0, 0, 0, 0]), streak = [0, 0], sc = [0, 0], rounds = [];
  for (let n = 1; sc[0] < 6 && sc[1] < 6; n++) {
    coins.forEach(list => list.forEach((v, k) => list[k] = Math.min(CS_MAX, v + CS_INCOME[Math.min(10, n - 1)])));
    const rd = csRound(map, n, teams, kit, coins, streak, r.cfg.theme, firstSideA, r.ch.ffcm, resenha.plan(r.rz));
    sc[rd.win]++; rd.sc = [...sc]; rounds.push(rd);
    for (const kl of rd.kills) if (!kl.z) lineups[kl.ks][kl.k].stats.kills++;
    // fim do round: quem morreu perde a arma e a proteção; utilitários são gastos; moedas por resultado, abates e drop
    for (const ti of [0, 1]) {
      const won = rd.win === ti; streak[ti] = won ? Math.max(1, streak[ti] + 1) : Math.min(-1, streak[ti] - 1);
      const bonus = won ? CS_WIN : CS_LOSS[Math.min(2, -streak[ti] - 1)];
      kit[ti].forEach((pl, k) => {
        if (!rd.alive[ti].includes(k)) { pl.w = ""; pl.colete = 0; pl.capacete = 0; }
        pl.gel = 0; pl.granada = 0;
        const myKills = rd.kills.filter(x => x.ks === ti && x.k === k).length;
        coins[ti][k] = Math.min(CS_MAX, coins[ti][k] + bonus + CS_KILL * myKills + (rd.drop?.ti === ti ? CS_DROP : 0));
      });
    }
    delete rd.alive;
  }
  return { map, rounds, ra: sc[0], rb: sc[1] };
}
function csMaps(bo) {
  const maps = sh(MAPS);
  return bo === 5 ? [...maps.slice(0, 3), ...sh(MAPS).slice(0, 2)] : maps;
}
function csStartingSide(games, initialSide = 0) {
  const previous = games.at(-1);
  return previous ? Number(previous.ra > previous.rb) : initialSide;
}
function series(r, a, b, bo, chars) {
  const need = (bo + 1) / 2, mp = csMaps(bo);
  const teams = [r.teams[a], r.teams[b]];
  const initialSide = r.ch.ffcm ? Math.floor(Math.random() * 2) : 0;
  const lineups = teams.map(team => team.p.slice(0, 4).map(player => ({ stats: playerStats(r.ch, team, player) })));
  let wa = 0, wb = 0, ta = 0, tb = 0; const gs = [], games = [];
  while (wa < need && wb < need) {
    const g = csGame(r, mp[games.length], teams, lineups, chars, csStartingSide(games, initialSide));
    games.push(g); g.ra > g.rb ? wa++ : wb++; ta += g.ra; tb += g.rb; gs.push(`${g.map} ${g.ra}-${g.rb}`);
  }
  return { wa, wb, ta, tb, gs, games };
}

// ---------- mapa aberto (battle royale) ----------
// Nomes do catálogo oficial do Free Fire + meta C9, sem entradas duplicadas.
const BR_WEAPONS = [
  "Arma de Escudo", "Quebra-Gel", "Trogon", "RGS50", "Metralhadora", "CG15", "Katana", "AN94",
  "Pistola de Tratamento", "MGL140", "P90", "XM8", "M60", "SPAS12", "Bastão", "SVD",
  "Crossbow", "FAMAS", "M500", "MP40", "M79", "Kar98k", "M1873", "M249",
  "Granada", "M4A1", "AK", "AWM", "SKS", "Groza", "M1014", "UMP",
  "MP5", "M14", "SCAR", "VSS", "USP", "G18", "DESERT EAGLE", "Panela",
  "Machete", "M82B", "M1887", "Thompson", "PARAFAL", "Arma de Plasma", "Canhão de Mão", "Carapina",
  "AUG", "Vector", "Foice", "MAG-7", "Kord", "M1917", "USP-2", "MAC10",
  "AC80", "Bisão", "Arma Laser de Tratamento", "Carga Extra", "M24", "G36", "Fuzil de tratamento", "Bomba Congelante",
  "Lança-chamas", "MiniUZI", "Faca FF", "Granada de Fumaça", "Atiradeira", "Woodpecker", "Kingfisher",
  "Skorp", "M590", "M7", "VSK94", "Winchester", "Gera Raio", "Harpia", "Granada Dragão", "RPK", "HeatGun"
];
// Armas por função e slot: sniper/marksman (longa), rifle (média/longa), close (curta/SMG/12/pistola), throw (arremessáveis).
const W_SNIPER = ["AWM", "Kar98k", "M82B", "M24", "VSK94", "SVD", "SKS", "M14", "VSS", "Woodpecker", "AC80", "Winchester", "Carapina", "Harpia"];
const W_RIFLE = ["M7", "AK", "M4A1", "SCAR", "XM8", "AN94", "FAMAS", "Groza", "PARAFAL", "AUG", "G36", "Kingfisher", "M60", "M249", "Kord", "RPK", "Arma de Escudo", "HeatGun"];
const W_CLOSE = ["Skorp", "M590", "MAG-7", "Trogon", "M1887", "M1014", "SPAS12", "Carga Extra", "MP40", "UMP", "MP5", "P90", "Thompson", "Vector", "MAC10", "MiniUZI", "Bisão", "CG15", "DESERT EAGLE", "M500", "M1917", "USP-2", "Katana"];
const W_THROW = ["Granada", "Bomba Congelante", "Granada Dragão", "M79", "MGL140", "RGS50", "Gera Raio"];
const W_ENTRY_PRIMARY = ["VSS", "SKS", "M14", "XM8", "AN94", "FAMAS", "M4A1", "AK", "SCAR", "Kingfisher"];
const W_ENTRY_CLOSE = ["Skorp", "MiniUZI", "MAC10", "MP5", "UMP", "P90", "M1917", "DESERT EAGLE", "USP-2", "Thompson", "Vector"];
const W_AIRDROP = ["AWM", "M82B", "M79", "M249", "Groza", "Gera Raio", "Granada Dragão", "Bomba Congelante"];
// Pools aleatórios para mochilas (🎒) no chão: mistura realista de armas comuns, meta C9 e raras
const W_BAG_PRIMARY_COMMON = ["M4A1", "AK", "SCAR", "XM8", "AN94", "FAMAS", "AUG", "G36", "PARAFAL", "Kingfisher", "Kord", "M60", "RPK", "SKS", "M14", "VSS", "Winchester", "Carapina"];
const W_BAG_PRIMARY_HIGH = ["M7", "Woodpecker", "AC80", "Kar98k", "VSK94", "SVD", "M24", "Arma de Escudo", "Groza", "M249", "Harpia", "AWM", "M82B"];
const W_BAG_CLOSE_COMMON = ["Skorp", "MP5", "UMP", "P90", "Thompson", "Vector", "MAC10", "MiniUZI", "Bisão", "MP40", "M1014", "SPAS12", "DESERT EAGLE", "M1917"];
const W_BAG_CLOSE_HIGH = ["Skorp", "M590", "MAG-7", "Trogon", "M1887", "Carga Extra"];
const W_BAG_THROW = ["Granada", "Bomba Congelante", "Granada Dragão", "M79", "RGS50"]; // sem Gera Raio: ele só sai na loja (GERA_*)
const BARRACKS_WEAPONS = ["M7", "AWM", "M82B", "M590"];
function rollBagWeapons() {
  const prim = Math.random() < 0.48 ? R(W_BAG_PRIMARY_HIGH) : R(W_BAG_PRIMARY_COMMON);
  const close = Math.random() < 0.45 ? R(W_BAG_CLOSE_HIGH) : R(W_BAG_CLOSE_COMMON);
  const bag = [prim, close];
  if (Math.random() < 0.55) {
    const extra = Math.random() < 0.58 ? R(W_BAG_THROW) : (Math.random() < 0.5 ? R(W_BAG_PRIMARY_HIGH) : R(W_BAG_CLOSE_HIGH));
    if (!bag.includes(extra)) bag.push(extra);
  }
  return bag;
}
function weaponStatInfo(wName, theme) {
  const slot = weaponSlotOf(wName);
  const c9w = C9_PROFILES[theme]?.weapons?.[wName] || C9_PROFILES.globals?.weapons?.[wName];
  const isShotgun = W_SHOTGUN.includes(wName);
  const baseDmg = slot === "sniper" ? (W_HIGH_PEN.includes(wName) ? 132 : 112) : isShotgun ? 138 : slot === "close" ? 96 : slot === "throw" ? 114 : 98;
  return {
    s: slot,
    dmg: baseDmg,
    wr: +(c9w?.wrKill ?? 11.5).toFixed(1),
    top3: +(c9w?.top3Kill ?? 30).toFixed(0),
    kills: c9w?.kills || 0
  };
}
function lootWeaponStatsFor(spots, theme) {
  const out = {};
  for (const sp of spots || []) {
    for (const w of sp[2] || []) if (!out[w]) out[w] = weaponStatInfo(w, theme);
  }
  return out;
}
function weaponQualityTier(wName, theme) {
  if (!wName) return 1;
  if (W_AIRDROP.includes(wName) || ["M7", "M590", "Skorp", "Woodpecker", "AC80", "VSK94", "Kar98k", "Harpia"].includes(wName)) return 3;
  const c9w = C9_PROFILES[theme]?.weapons?.[wName] || C9_PROFILES.globals?.weapons?.[wName];
  if ((c9w?.wrKill ?? 0) >= 13 || (c9w?.kills ?? 0) >= 200) return 2;
  return W_ENTRY_PRIMARY.includes(wName) || W_ENTRY_CLOSE.includes(wName) ? 1 : 2;
}
// Avalia uma arma aleatória para um jogador específico com base nas estatísticas reais (C9 winrate/dano/top3 + função + afinidade do jogador)
function evaluateWeaponForPlayer(p, wName, theme) {
  if (!wName) return 0;
  const r = roleOf(p);
  const slot = weaponSlotOf(wName);
  const c9 = theme ? c9Player(theme, p.n) : null;
  const c9w = C9_PROFILES[theme]?.weapons?.[wName] || C9_PROFILES.globals?.weapons?.[wName];
  const idealD = r === "SNIPER" ? (slot === "close" ? 2 : 6.5) : r === "RUSHER" ? (slot === "close" ? 1.8 : 4.2) : r === "BOMBER" ? (slot === "throw" ? 3.5 : 4.5) : (slot === "close" ? 2.2 : 4.8);
  let score = weaponScore(wName, idealD, r === "BOMBER" ? 0.35 : 0.1, theme);
  // Estatísticas globais/regionais da arma na base C9 (winrate, top3 e colocação média)
  if (c9w) {
    score *= 1 + Math.max(-0.14, Math.min(0.22, ((c9w.wrKill ?? 11.5) - 11.5) * 0.015 + ((c9w.top3Kill ?? 30) - 30) * 0.004));
    if (c9w.avgPlKill) score *= 1 + Math.max(-0.08, Math.min(0.10, (5.8 - c9w.avgPlKill) * 0.03));
  }
  // Encaixe pela função e perfil estatístico do jogador (hsPct, dpm, kpm, fk, passivas)
  const pas = (c9?.passives || []).map(x => String(x).toLowerCase());
  const ch = String(c9?.ch || "").toLowerCase();
  if (r === "SNIPER" && slot === "sniper") score *= 1.24 + Math.min(0.14, ((c9?.dpm || 900) - 900) * 0.00012);
  else if (r === "SNIPER" && slot === "rifle") score *= 0.88;
  else if (r === "RUSHER" && slot === "close") score *= 1.18 + Math.min(0.12, ((c9?.kpm || 1.2) - 1.2) * 0.06);
  else if (r === "RUSHER" && W_SNIPER.includes(wName) && !["Woodpecker", "AC80", "Winchester"].includes(wName)) score *= 0.72;
  else if (r === "BOMBER" && slot === "throw") score *= 1.28;
  if ((c9?.hsPct || 0) >= 6 && slot === "sniper") score *= 1.07;
  if ((ch === "skyler" || pas.includes("moco") || pas.includes("maro") || pas.includes("rafael")) && slot === "sniper") score *= 1.08;
  if ((ch === "oscar" || pas.includes("nikita") || pas.includes("joseph") || pas.includes("luna")) && slot === "close") score *= 1.08;
  if ((ch === "a124" || pas.includes("alvaro")) && slot === "throw") score *= 1.15;
  // Afinidade estatística pessoal do jogador com a arma (histórico real de kills)
  const norm = s => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const nw = norm(wName);
  const sA = (c9?.wSlots?.a || []).map(norm), sB = (c9?.wSlots?.b || []).map(norm), sTh = (c9?.wSlots?.th || []).map(norm), sAll = (c9?.w || []).map(norm);
  if (sA[0] === nw || sB[0] === nw || sTh[0] === nw) score *= 1.26;
  else if (sA.includes(nw) || sB.includes(nw) || sTh.includes(nw)) score *= 1.16;
  else if (sAll.includes(nw)) score *= 1.09;
  return score;
}
function bagSlotFor(wName) {
  const sl = weaponSlotOf(wName);
  return sl === "close" ? "b" : sl === "throw" ? "th" : "a";
}
// Quando o time coleta uma mochila (🎒) com armas aleatórias, cada jogador compara com a arma atual usando estatísticas e escolhe só se melhorar
const WEAP_PICKS = 2; // cada jogador troca de arma no máximo 2 vezes por queda (mochila, barracão, cidade ou loja; arremessável não conta)
const canPick = l => (l?.picks || 0) < WEAP_PICKS;
function chooseFromBackpack(team, bagWeapons, weaponsMap, theme, { barracks = false } = {}) {
  const given = [];
  if (!Array.isArray(bagWeapons) || !bagWeapons.length) return given;
  const roster = [...team.up, ...team.down.map(z => z.player)];
  const usedPlayerSlot = new Set();
  for (const cand of bagWeapons) {
    const slot = bagSlotFor(cand);
    let bestPl = null, bestGain = barracks ? -Infinity : 0.03, bestCandScore = 0;
    for (const plObj of roster) {
      const key = plObj.id + ":" + slot;
      if (usedPlayerSlot.has(key)) continue;
      const wl = weaponsMap.get(plObj);
      if (!wl || (!barracks && slot !== "th" && !canPick(wl))) continue; // já pegou as 2 armas desta queda
      const curWep = wl[slot] || null;
      if (curWep === cand) continue;
      const candScore = evaluateWeaponForPlayer(plObj, cand, theme);
      const curScore = curWep ? evaluateWeaponForPlayer(plObj, curWep, theme) : 0;
      const gain = candScore - curScore;
      const aliveBias = team.up.includes(plObj) ? 0.02 : 0;
      if (gain + aliveBias > bestGain) {
        bestGain = gain + aliveBias;
        bestPl = plObj;
        bestCandScore = candScore;
      }
    }
    if (bestPl) {
      const wl = weaponsMap.get(bestPl);
      const prev = wl[slot] || null;
      wl[slot] = cand; if (slot !== "th" && !barracks) wl.picks = (wl.picks || 0) + 1;
      wl.tier = Math.max(wl.tier || 1, weaponQualityTier(wl.a, theme), weaponQualityTier(wl.b, theme));
      usedPlayerSlot.add(bestPl.id + ":" + slot);
      given.push([bestPl.n, { slot, from: prev, to: cand, tier: wl.tier, score: +bestCandScore.toFixed(2) }]);
    }
  }
  return given;
}
const roleOf = p => { const r = String(p.role || "").toUpperCase(); return r === "SUPPORT" ? "SNIPER" : r; };
const matchBrWeapon = (wName) => {
  if (!wName) return null;
  const u = String(wName).toUpperCase().replace(/[^A-Z0-9]/g, "");
  return BR_WEAPONS.find(w => w.toUpperCase().replace(/[^A-Z0-9]/g, "") === u) || null;
};
const weaponSlotOf = (wName) => W_SNIPER.includes(wName) ? "sniper" : W_CLOSE.includes(wName) ? "close" : W_THROW.includes(wName) ? "throw" : "rifle";
// Eficiência da arma por distância (d em % do mapa) e winrate real da base C9
function weaponScore(wName, d, vCov, theme) {
  if (!wName) return 0.9;
  const slot = weaponSlotOf(wName);
  const c9w = C9_PROFILES[theme]?.weapons?.[wName] || C9_PROFILES.globals?.weapons?.[wName];
  const wr = c9w?.wrKill ?? 11.5;
  const tierEdge = Math.max(0.84, Math.min(1.18, 1 + (wr - 11.5) * 0.012));
  let rangeFit = 1;
  if (d != null) {
    if (d < 3) rangeFit = slot === "close" ? 1.28 : slot === "throw" ? (vCov > 0.15 ? 1.25 : 0.95) : slot === "rifle" ? 0.96 : 0.62;
    else if (d < 6) rangeFit = slot === "rifle" ? 1.2 : slot === "sniper" ? 1.08 : slot === "throw" ? 1.12 : 0.92;
    else rangeFit = slot === "sniper" ? 1.35 : slot === "rifle" ? 1.05 : slot === "throw" ? 0.75 : 0.5;
  }
  return tierEdge * rangeFit;
}
function playerHabitBonus(p, theme, d, vCov) {
  const c9 = theme ? c9Player(theme, p.n) : null;
  if (!c9) return 1;
  const ch = String(c9.ch || "").toLowerCase();
  const pas = (c9.passives || []).map(x => String(x).toLowerCase());
  let b = 1;
  if ((ch === "a124" || pas.includes("alvaro")) && vCov > 0.2) b *= 1.08;
  if ((ch === "skyler" || pas.includes("moco") || pas.includes("maro") || pas.includes("rafael")) && d != null && d >= 4) b *= 1.06;
  if ((ch === "oscar" || pas.includes("nikita") || pas.includes("joseph")) && d != null && d < 3) b *= 1.06;
  return b;
}
const loadout = (p, theme, dropLv = 2) => {
  const r = roleOf(p), c9 = theme ? c9Player(theme, p.n) : null;
  const slots = c9?.wSlots;
  const c9A = (slots?.a || []).map(matchBrWeapon).filter(w => w && !W_THROW.includes(w) && !W_CLOSE.includes(w));
  const c9B = (slots?.b || []).map(matchBrWeapon).filter(w => w && W_CLOSE.includes(w));
  const c9Th = (slots?.th || []).map(matchBrWeapon).filter(w => w && W_THROW.includes(w));
  // No pouso, o jogador encontra armas aleatórias do chão da cidade e escolhe a melhor com base nas estatísticas
  const primCandidates = dropLv >= 4
    ? [R(W_BAG_PRIMARY_HIGH), R(W_BAG_PRIMARY_COMMON)]
    : [R(W_ENTRY_PRIMARY), r === "SNIPER" ? R(["VSS", "SKS", "M14", "Kar98k"]) : R(W_ENTRY_PRIMARY)];
  const closeCandidates = dropLv >= 4
    ? [R(W_BAG_CLOSE_HIGH), R(W_BAG_CLOSE_COMMON)]
    : [R(W_ENTRY_CLOSE), R(W_ENTRY_CLOSE)];
  const a = primCandidates.sort((x, y) => evaluateWeaponForPlayer(p, y, theme) - evaluateWeaponForPlayer(p, x, theme))[0];
  const b = closeCandidates.sort((x, y) => evaluateWeaponForPlayer(p, y, theme) - evaluateWeaponForPlayer(p, x, theme))[0];
  const th = dropLv >= 4 && Math.random() < 0.45 ? R(W_BAG_THROW) : (r === "BOMBER" || Math.random() < .35 ? "Granada" : null); // granada é comum no chão: um terço pousa com uma
  const tier = Math.max(dropLv >= 4 ? 2 : 1, weaponQualityTier(a, theme));
  return { a, b, th, tier, c9A, c9B, c9Th };
};
function upgradePlayerWeapon(p, l, theme, source = "bag") {
  const r = roleOf(p);
  if (source === "barr") {
    const pool = r === "SNIPER" ? ["AWM", "M82B", "VSK94", "Harpia"] : ["Groza", "M249", "M7", "Woodpecker", "AC80"];
    const picks = [R(pool), R(pool), R(W_BAG_CLOSE_HIGH)];
    let bestSlot = "a", bestW = l.a, bestGain = -Infinity;
    for (const cand of picks) {
      const sl = bagSlotFor(cand);
      const gain = evaluateWeaponForPlayer(p, cand, theme) - evaluateWeaponForPlayer(p, l[sl], theme);
      if (gain > bestGain) { bestGain = gain; bestSlot = sl; bestW = cand; }
    }
    const prev = l[bestSlot];
    l[bestSlot] = bestW; if (bestSlot !== "th" && bestW !== prev) l.picks = (l.picks || 0) + 1;
    l.tier = 3;
    if (!l.th || Math.random() < 0.7) l.th = R(["Granada", "Granada Dragão", "Bomba Congelante", "M79"]);
    return { slot: bestSlot, from: prev, to: bestW, tier: l.tier };
  }
  const candPool = source === "store"
    ? [R(W_BAG_PRIMARY_HIGH), R(W_BAG_CLOSE_HIGH), R(W_BAG_THROW)]
    : rollBagWeapons();
  let bestSlot = null, bestW = null, bestGain = 0;
  for (const cand of candPool) {
    const sl = bagSlotFor(cand);
    const gain = evaluateWeaponForPlayer(p, cand, theme) - evaluateWeaponForPlayer(p, l[sl], theme);
    if (gain > bestGain) { bestGain = gain; bestSlot = sl; bestW = cand; }
  }
  if (bestSlot && bestW) {
    const prev = l[bestSlot];
    l[bestSlot] = bestW; if (bestSlot !== "th" && bestW !== prev) l.picks = (l.picks || 0) + 1;
    l.tier = Math.min(3, Math.max((l.tier || 1) + 1, weaponQualityTier(l.a, theme)));
    return { slot: bestSlot, from: prev, to: bestW, tier: l.tier };
  }
  l.tier = Math.min(3, (l.tier || 1) + 1);
  return { slot: "a", from: l.a, to: l.a, tier: l.tier };
}
// arma da kill: escolhe do inventário real do jogador pela distância (d em % do mapa; longe >= 3) e cobertura
function killWeapon(p, l, d, vCov = 0) {
  const far = d != null && d >= 3, veryClose = d != null && d < 2.6, r = roleOf(p), x = Math.random();
  if (l.th && (r === "BOMBER" ? x < .38 : x < (vCov > .2 ? .22 : .05))) return l.th;
  if (r === "SNIPER") return far ? (x < .85 ? l.a : l.b) : (veryClose ? (x < .78 ? l.b : l.a) : (x < .45 ? l.a : l.b));
  if (r === "BOMBER") { const longe = W_SNIPER.includes(l.a); return far ? (longe || x < .8 ? l.a : l.b) : (longe ? (x < .75 ? l.b : l.a) : (x < .5 ? l.a : l.b)); }
  return far ? (x < .78 ? l.a : l.b) : (veryClose ? (x < .82 ? l.b : l.a) : (x < .4 ? l.a : l.b));
}
const SHOP_ARMOR_COST = 3, SHOP_WEP_COST = 3, SHOP_KIT_COST = 2;
const ARMOR_WEAR_PER_SHOT = 20;
const effectiveArmor = (team, player) => team.armor * (team.armorCondition?.get(player) ?? 100) / 100;
const W_SHOTGUN = ["M1887", "M590", "Trogon", "MAG-7", "M1014", "SPAS12", "Carga Extra"];
const W_HIGH_PEN = ["AWM", "M82B", "Kar98k", "VSK94", "M24", "Groza", "Woodpecker", "AC80"];
function calcWeaponDamage(weapon, d, vCov, shooter, victimTeam, theme, armor = victimTeam?.armor || 0) {
  const slot = weaponSlotOf(weapon);
  const isShotgun = W_SHOTGUN.includes(weapon);
  const isThrow = slot === "throw";
  const c9 = theme && shooter ? c9Player(theme, shooter.n) : null;
  let base = 88;
  if (slot === "sniper") base = W_HIGH_PEN.includes(weapon) ? 132 : 112;
  else if (isShotgun) base = 138;
  else if (slot === "close") base = 96;
  else if (isThrow) base = 114;
  else base = 98;
  let rangeMul = 1;
  if (d != null) {
    if (slot === "sniper") rangeMul = d >= 4.5 ? 1.24 : d < 2.2 ? 0.72 : 1.04;
    else if (isShotgun) rangeMul = d < 2.6 ? 1.22 : d < 4.2 ? 0.74 : 0.42;
    else if (slot === "close") rangeMul = d < 3.2 ? 1.16 : d < 5 ? 0.84 : 0.58;
    else if (isThrow) rangeMul = d < 4.5 ? 1.14 : 0.76;
    else rangeMul = d >= 2.2 && d <= 6.2 ? 1.12 : 0.94;
  }
  const hsChance = 0.14 + Math.min(0.22, ((c9?.hsPct || 25) * 0.004));
  const isHead = Math.random() < hsChance;
  const headMul = isHead ? Math.max(1.12, 1.48 - (victimTeam?.helmet || 0) * 0.11) : 1;
  const pen = W_HIGH_PEN.includes(weapon) ? 0.35 : isThrow ? 0.45 : 0.08;
  const armorMit = 1 - Math.min(0.36, armor * 0.11 * (1 - pen));
  const gelBonus = (victimTeam?.gel || 0) > 0 ? 0.08 : 0;
  const covMit = 1 - Math.min(0.45, ((vCov || 0) * 0.38 + gelBonus) * (isThrow ? 0.25 : 1));
  const spread = 0.86 + Math.random() * 0.32;
  return Math.max(28, Math.round(base * rangeMul * headMul * armorMit * covMit * spread));
}
const PTS = [12, 9, 8, 7, 6, 5, 4, 3, 2, 1]; // 11º e 12º valem 0; cada abate vale 1
const brRank = c => Object.keys(c.T).map(Number).sort((x, y) => c.T[y].p - c.T[x].p || c.T[y].w - c.T[x].w || c.T[y].k - c.T[x].k || (c.cls === "ewc" || c.tieLastPlace ? (c.T[x].lastPlace ?? 13) - (c.T[y].lastPlace ?? 13) : 0));
// Classificatória: no máximo 12 times por queda. Até 12 times: todos jogam todas. 13 a 18: rodízio sorteado, folgam os que passam de 12
// em cada rodada (FFWS BR: 14 times, 2 folgam por rodada). 19 a 24: 4 grupos sorteados que se enfrentam em pares (AxB, CxD, AxC...), como no Mundial.
const FINAL_N = 12, PAIRS = [[0, 1], [2, 3], [0, 2], [1, 3], [0, 3], [1, 2]];
// sorteio dos grupos como na LAFF: 2 potes (metade mais forte e o resto), cada pote sorteado e distribuído em ordem cíclica A→B→C→D
const teamPow = t => { const v = (t.p || []).map(p => p.r || 0); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; };
function potDraw(teams) { const o = teams.slice().sort((a, b) => teamPow(b) - teamPow(a)).map(t => t.id), h = Math.ceil(o.length / 2); return [...sh(o.slice(0, h)), ...sh(o.slice(h))]; }
function clsPlan(teams, D, { groupCount, reshuffleDays = 0, restOrder } = {}) {
  const ids = teams.map(t => t.id), N = ids.length, o = N > 18 ? potDraw(teams) : sh(ids.slice());
  if (N <= FINAL_N) return { kind: "all", rounds: Array.from({ length: D }, () => ids.slice()) };
  if (groupCount) {
    const draw = () => {
      const groups = Array.from({ length: groupCount }, () => []);
      potDraw(teams).forEach((id, index) => groups[index % groupCount].push(id));
      return groups;
    };
    let groups = draw();
    const rest = Array.from({ length: D }, (_, day) => {
      if (day && reshuffleDays && day % reshuffleDays === 0) groups = draw();
      return groups[restOrder?.[day] ?? day % groupCount];
    });
    return { kind: "rest", groups: reshuffleDays ? undefined : groups, rest, rounds: rest.map(group => ids.filter(id => !group.includes(id))) };
  }
  if (N <= 18) { const R = N - FINAL_N, rest = Array.from({ length: D }, (_, d) => Array.from({ length: R }, (_, j) => o[(d * R + j) % N])); return { kind: "rest", order: o, rest, rounds: rest.map(x => ids.filter(i => !x.includes(i))) }; }
  const groups = [[], [], [], []]; o.forEach((id, i) => groups[i % 4].push(id)); groups.forEach(g => g.sort((a, b) => a - b));
  const pairs = Array.from({ length: D }, (_, d) => PAIRS[d % PAIRS.length]);
  return { kind: "groups", groups, pairs, rounds: pairs.map(([a, b]) => [...groups[a], ...groups[b]].sort((x, y) => x - y)) };
}
const newT = () => ({ p: 0, place: 0, k: 0, w: 0, act: 0 });
// Fases depois da classificatória ("cls"). Cada fase é um dia, começa do zero e pega times por faixa de colocação: [fase de origem, de, até).
const PHASES = {
  mena: { info: "As 12 primeiras vão ao Point Rush e à Grande Final. As equipes acumulam bônus semanais de classificação.", list: [] },
  top12: { info: "As 12 primeiras vão para a final, que começa do zero.", list: [] },
  rep: { info: "As 6 primeiras vão direto para a final; da 7ª à 18ª, para a repescagem. As outras saem.", list: [
    { key: "rep", name: "Repescagem", q: 6, info: "Começa do zero: em 6 quedas, as 6 primeiras completam a final.", from: [["cls", 6, 18]] }],
    final: [["cls", 0, 6], ["rep", 0, 6]] },
  ewc: { info: "Em cada grupo, as 4 primeiras vão à final, da 5ª à 10ª vão à repescagem e as 2 últimas saem.",
    groups: [{ key: "clsA", name: "Grupo A" }, { key: "clsB", name: "Grupo B" }],
    list: [{ key: "rep", name: "Repescagem", q: 10, info: "As 4 primeiras em 10 quedas completam a final.", from: [["clsA", 4, 10], ["clsB", 4, 10]] }],
    final: [["clsA", 0, 4], ["clsB", 0, 4], ["rep", 0, 4]], rushPts: 90 },
  asiaFall: { info: "As 12 primeiras começam no Pote A. As demais entram em duplas conforme a posição na classificatória.", list: [
    { key: "g1", name: "Pote A", q: 6, info: "As 2 primeiras vão à final.", from: [["cls", 0, 12]] },
    { key: "g2", name: "Pote B", q: 6, info: "As 10 restantes jogam com a 13ª e a 14ª da classificatória. As 2 primeiras vão à final.", from: [["g1", 2, 12], ["cls", 12, 14]] },
    { key: "g3", name: "Pote C", q: 6, info: "As 10 restantes jogam com a 15ª e a 16ª da classificatória. As 2 primeiras vão à final.", from: [["g2", 2, 12], ["cls", 14, 16]] },
    { key: "g4", name: "Pote D", q: 6, days: 3, info: "As 10 restantes jogam com a 17ª e a 18ª da classificatória. As 6 primeiras em 18 quedas completam a final.", from: [["g3", 2, 12], ["cls", 16, 18]] }
  ], final: [["g1", 0, 2], ["g2", 0, 2], ["g3", 0, 2], ["g4", 0, 6]] },
  mundial: { info: "Fase 1: as 12 primeiras formam o Pote 1 da fase 2; 13ª-14ª o Pote 2, 15ª-16ª o Pote 3, 17ª-18ª o Pote 4; 19ª-20ª vão para a Last Chance. As outras saem.", list: [
    { key: "g1", name: "Fase 2 · Pote 1", q: 6, info: "Os 12 do Pote 1, 6 quedas: os 2 primeiros vão para a final; os outros 10 seguem para o próximo dia.", from: [["cls", 0, 12]] },
    { key: "g2", name: "Fase 2 · Pote 2", q: 6, info: "Os 10 que sobraram + o Pote 2 (13ª-14ª): os 2 primeiros vão para a final; os outros 10 seguem.", from: [["g1", 2, 12], ["cls", 12, 14]] },
    { key: "g3", name: "Fase 2 · Pote 3", q: 6, info: "Os 10 que sobraram + o Pote 3 (15ª-16ª): os 2 primeiros vão para a final; os outros 10 seguem.", from: [["g2", 2, 12], ["cls", 14, 16]] },
    { key: "g4", name: "Fase 2 · Pote 4", q: 6, info: "Os 10 que sobraram + o Pote 4 (17ª-18ª): os 2 primeiros vão para a final; os outros 10 vão para a Last Chance.", from: [["g3", 2, 12], ["cls", 16, 18]] },
    { key: "lc", name: "Last Chance", q: 10, info: "19ª-20ª da fase 1 + os 10 do último dia da fase 2: em 10 quedas, os 4 primeiros vão para a final.", from: [["cls", 18, 20], ["g4", 2, 12]] }],
    final: [["g1", 0, 2], ["g2", 0, 2], ["g3", 0, 2], ["g4", 0, 2], ["lc", 0, 4]] },
  latam: { info: "Fase regular: as 4 primeiras vão direto para a final; da 5ª à 16ª, para os playoffs; da 17ª à 20ª, para a repescagem.", list: [
    { key: "po", name: "Playoffs", q: 6, info: "5ª a 14ª da fase regular + 15ª e 16ª (no lugar dos campeões das Opens), 6 quedas: os 4 primeiros vão para a final; os outros 8, para a repescagem.", from: [["cls", 4, 16]] },
    { key: "rp", name: "Repescagem", q: 6, info: "8 dos playoffs + 17ª a 20ª da fase regular (no lugar dos 2º e 3º das Opens), 6 quedas: os 4 primeiros vão para a final.", from: [["po", 4, 12], ["cls", 16, 20]] }],
    final: [["cls", 0, 4], ["po", 0, 4], ["rp", 0, 4]] }
};
const fresh = ids => { const T = {}; ids.forEach(id => T[id] = newT()); return T; };
const phaseOf = (c, key) => key === "final" ? { key: "final", from: PHASES[c.cls]?.final || [["cls", 0, FINAL_N]] } : PHASES[c.cls]?.list.find(p => p.key === key);
const phaseLabels = c => {
  const { groups, info, list } = PHASES[c.cls];
  const qualifiers = groups || [{ key: "cls", name: "Classificatória" }];
  return [...qualifiers.map(p => ({ ...p, info })), ...list.map(({ key, name, info }) => ({ key, name, info })), { key: "final", name: "Final" }];
};
const phaseIds = (c, key, ranks) => (phaseOf(c, key)?.from || []).flatMap(([src, a, b]) => (ranks[src] || []).slice(a, b));
const liveRanks = c => ({ ...c.ranks, [c.ph || "cls"]: brRank(c) });
const stageIds = (c, s) => { if (!s) return null; if (s.ids) return s.ids; const k = s.ph || "cls"; return k === "cls" ? null : c.phIds?.[k] || phaseIds(c, k, liveRanks(c)); };
const rushOn = (c, s) => c.fmt == "cr" || !!s?.rush;
const rushTarget = (r, c) => r.cfg?.theme === "ewc" ? PHASES.ewc.rushPts : c.rushPts || 110;
function prepStage(c) {
  const s = c.S[c.si], k = s?.ph || "cls"; if (!s || k === (c.ph || "cls")) return;
  const prev = c.ph || "cls"; c.tabs[prev] = c.T; c.ranks[prev] = brRank(c);
  const ids = s.ids || phaseIds(c, k, c.ranks); c.phIds[k] = ids; c.T = c.tabs[k] || fresh(ids); delete c.tabs[k]; c.ph = k;
  c.clsT = c.tabs.cls; c.clsRank = c.ranks.cls; if (k === "final") c.fin = ids;
}
const phaseCuts = c => { const k = c.ph || "cls", all = [...(PHASES[c.cls]?.list || []), phaseOf(c, "final")]; return [...new Set(all.flatMap(p => p.from.filter(x => x[0] === k).map(x => x[2])))].sort((a, b) => a - b); };
function mkBR(r, fmt, q, days = 1, fin = "wb", cls = "top12") { // "pc" = pontos corridos (days dias de q quedas) | "cr" = Champion Rush (quedas infinitas) | "cf" = classificatória + final
  const c = { mode: "br", fmt, q, mvp: new Map(), si: 0, hist: [], last: null, gr: [], T: {}, busy: 0, win: null, S: [] };
  r.teams.forEach(t => c.T[t.id] = newT());
  if (r.cfg.theme === "nfa") {
    c.nfa = true;
    c.fmt = "pc";
    c.days = NFA_WORLD_CONFIG.days;
    for (let day = 1; day <= c.days; day++) {
      const final = day === c.days;
      for (let round = 1; round <= (final ? 10 : NFA_WORLD_CONFIG.q); round++) {
        const phase = final ? "Grande Final" : "Point Rush";
        c.S.push({ day, final, n: `Dia ${day} · ${phase} · Queda ${round}` });
      }
    }
    return c;
  }
  if (fmt == "cf") {
    const official = THEMES[r.cfg.theme]?.official;
    const officialSchedule = official?.total === r.teams.length;
    if (officialSchedule) {
      c.tieLastPlace = true;
      c.unlimitedRush = !official.finalMax;
      if (official.headstart) {
        c.headstart = official.headstart;
        c.weeklyDays = official.reshuffleDays;
        c.weeklyStandings = {};
        c.leagueBonuses = {};
      }
    }
    const ewc = cls === "ewc" && r.teams.length === 24;
    c.cls = PHASES[cls] && r.teams.length > FINAL_N && (cls !== "ewc" || ewc) ? cls : "top12";
    c.ph = "cls";
    if (ewc) {
      const groups = [[], []];
      potDraw(r.teams).forEach((id, i) => groups[i % 2].push(id));
      c.plan = { kind: "ewcGroups", groups };
      c.ph = "clsA";
      c.T = fresh(groups[0]);
      for (let day = 1; day <= days; day++) PHASES.ewc.groups.forEach(({ key, name }, i) => {
        for (let k = 1; k <= q; k++) c.S.push({ n: `Dia ${day} · ${name} · Queda ${(day - 1) * q + k}`, day, ph: key, ids: groups[i] });
      });
    } else {
      const plan = clsPlan(r.teams, days, officialSchedule ? official : undefined); c.plan = { kind: plan.kind, order: plan.order, rest: plan.rest, groups: plan.groups, pairs: plan.pairs };
      plan.rounds.forEach((ids, i) => { for (let k = 1; k <= q; k++) c.S.push({ n: `Dia ${i + 1} · Classificatória · Queda ${k}`, day: i + 1, ids }); });
    }
    let d = days + 1; c.fin = null; c.finFmt = fin; c.tabs = {}; c.ranks = {}; c.phIds = {}; c.rep = c.cls === "rep" || ewc ? 1 : 0;
    for (const p of PHASES[c.cls].list) {
      for (let day = 0; day < (p.days || 1); day++, d++) {
        for (let k = 1; k <= p.q; k++) c.S.push({ n: `Dia ${d} · ${p.name} · Queda ${day * p.q + k}`, day: d, ph: p.key });
      }
    }
    if (officialSchedule && official.pointRush) {
      for (let k = 1; k <= 6; k++) c.S.push({ n: `Dia ${d} · Point Rush · Queda ${k}`, day: d, final: 1, ph: "final", pointRush: true });
      d++;
    }
    if (officialSchedule && official.finalMax && fin !== "pc") c.rushLimit = official.finalMax - (fin === "wb" ? 6 : 0);
    if (fin == "wb") { for (let k = 1; k <= 6; k++) c.S.push({ n: `Dia ${d} · Final · Queda ${k}`, day: d, final: 1, ph: "final" }); d++; c.rushPts = 160; } // FFWS BR: sábado 6 quedas, domingo Champion Rush (160 pontos)
    if (fin == "pc") for (let k = 1; k <= (officialSchedule ? official.finalRounds || q : q); k++) c.S.push({ n: `Dia ${d} · Final · Queda ${k}`, day: d, final: 1, ph: "final" });
    else { c.S.push({ n: `Dia ${d} · Final · Champion Rush · Queda 1`, day: d, final: 1, ph: "final", rush: 1 }); c.rushPts ||= (officialSchedule && official.rushPoints) || PHASES[c.cls].rushPts || 110; }
    c.days = d;
  }
  else if (fmt == "pc" && days > 1) { for (let d = 1; d <= days; d++) for (let k = 1; k <= q; k++) c.S.push({ n: `Dia ${d} · Queda ${k}`, day: d }); c.days = days; } // rodadas = dias (como no FFWS)
  else for (let i = 0; i < (fmt == "pc" ? q : 1); i++) c.S.push({ n: `Queda ${i + 1}` });
  if (fmt === "cr" || (fmt === "cf" && fin !== "pc")) c.rushPts = rushTarget(r, c);
  return c;
}
function startNfaFinal(c) {
  const bonuses = [10, 7, 5, 3, 2, 1];
  const mvp = mvpRanking(c)[0];
  c.T = Object.fromEntries(brRank(c).map((id, index) => {
    const bonus = (bonuses[index] || 0) + Number(mvp?.kills > 0 && mvp.team === id);
    return [id, { ...newT(), p: bonus, nfaBonus: bonus }];
  }));
}
// ---------- mapa da queda: ponto de queda e quebra de call ----------
let TERRAIN = {}; try { TERRAIN = JSON.parse(fs.readFileSync(path.join(PUB, "maps/terrain.json"), "utf8")); } catch {}
// Terreno (public/maps/terrain.json, grade 100x100 = 1% do mapa cada): "~" = zona morta (água, lago, fora do mapa:
// evitada: ninguém cai, marca rotação nem termina a safe nela, mas dá para atravessar), "h" = casa (cobertura), "." = chão. Quem cai numa zona morta vai para o chão mais perto.
const TERRAIN_N = 100, terrainNear = {};
function terrainGrid(map) {
  if (terrainNear[map] !== undefined) return terrainNear[map];
  const rows = TERRAIN && TERRAIN[map]; if (!rows) return terrainNear[map] = null;
  const N = TERRAIN_N, near = new Int32Array(N * N).fill(-1), q = [];
  for (let i = 0; i < N * N; i++) if (rows[(i / N) | 0][i % N] !== "~") { near[i] = i; q.push(i); }
  for (let h = 0; h < q.length; h++) { const i = q[h], x = i % N, y = (i / N) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue; const j = ny * N + nx; if (near[j] < 0) { near[j] = near[i]; q.push(j); } } }
  return terrainNear[map] = { rows, near };
}
const terrainCell = v => Math.min(TERRAIN_N - 1, Math.max(0, Math.floor(v)));
// ponto no chão: se estiver numa zona morta, vai para a beira do chão mais perto
function onLand(map, p) {
  const g = terrainGrid(map); if (!g || !p) return p;
  const i = terrainCell(p.y) * TERRAIN_N + terrainCell(p.x), j = g.near[i];
  if (j === i || j < 0) return p;
  const lx = j % TERRAIN_N, ly = (j / TERRAIN_N) | 0;
  return { ...p, x: Math.min(lx + .95, Math.max(lx + .05, p.x)), y: Math.min(ly + .95, Math.max(ly + .05, p.y)) };
}
const isDead = (map, p) => { const g = terrainGrid(map); return !!g && g.rows[terrainCell(p.y)][terrainCell(p.x)] === "~"; };
// cobertura: quanto de casa tem em volta (0 a 1)
function coverAt(map, p) {
  const g = terrainGrid(map); if (!g || !p) return 0;
  const cx = terrainCell(p.x), cy = terrainCell(p.y); let n = 0;
  for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) if (g.rows[y] && g.rows[y][x] === "h") n++;
  return Math.min(1, n / 3);
}
// casa mais perto (até r células), para o jogador se abrigar nela
function houseNear(map, p, r) {
  const g = terrainGrid(map); if (!g || !p) return null;
  const cx = terrainCell(p.x), cy = terrainCell(p.y); let best = null, bd = Infinity;
  for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) if (g.rows[y] && g.rows[y][x] === "h") { const d = Math.hypot(x + .5 - p.x, y + .5 - p.y); if (d < bd) { bd = d; best = { x: x + .5, y: y + .5, d }; } }
  return best;
}
// Depois da rotação o time não corre para o meio da safe: fica do lado onde terminou a rotação, só entra o bastante
// para ficar dentro (até uma fração do raio da safe atual, pelo estilo). Como a safe fecha, todo mundo vai se juntando no fim.
const SAFE_SPOT = { misto: .62, adiantado: .50, atrasado: .78, agressivo: .54 };
// Estilo na troca de tiro: o agressivo vai atrás da briga (atira bem mais, mas fica mais exposto); o atrasado evita (atira e apanha menos).
const STYLE_ATK = { misto: 1, adiantado: 1, atrasado: .95, agressivo: 1.6 }, STYLE_EXP = { misto: 1, adiantado: 1, atrasado: .78, agressivo: 1.15 };
const teamSectorAng = tid => (((+tid || 0) * 137.508) % 360) * Math.PI / 180;
function safeSpot(zone, p, from, sty, tid = null, map = null) {
  const c = zoneAt(zone, p), r = SAFE_DIA(p, zone.d) / 2;
  const baseM = r * (SAFE_SPOT[sty] ?? .55) * (p > .75 ? Math.max(.65, 1 - (p - .75) / .2 * .35) : 1);
  const m = Math.min(r * .85, Math.max(Math.min(1.8, r * .65), baseM));
  const vx = from.x - c.x, vy = from.y - c.y, d = Math.hypot(vx, vy);
  let sx = d <= m ? from.x : c.x + vx / d * m;
  let sy = d <= m ? from.y : c.y + vy / d * m;
  if (tid != null && p > .4) {
    const spread = Math.min(2.4, r * .58) * Math.min(1, (p - .4) / .3);
    const a = teamSectorAng(tid);
    sx += Math.cos(a) * spread;
    sy += Math.sin(a) * spread;
    const dx = sx - c.x, dy = sy - c.y, dd = Math.hypot(dx, dy);
    if (dd > r * .88) { sx = c.x + dx / dd * r * .88; sy = c.y + dy / dd * r * .88; }
  }
  if (map) {
    const hs = houseNear(map, { x: sx, y: sy }, 3);
    if (hs && Math.hypot(hs.x - c.x, hs.y - c.y) <= r * .88) { sx = hs.x; sy = hs.y; }
  }
  return { x: sx, y: sy };
}
const COVER = .65; // time dentro de casa: até 65% menos chance de ser derrubado (era 40%: casa quase não protegia)
const BR_MAPS = ["bermuda", "kalahari", "nexterra", "purgatorio", "solara"];
// Lojas (🛒) de cada mapa, em % da imagem (public/maps/*.webp). Revive só acontece numa loja.
const STORES = {
  nexterra: [[65.4,20.7],[44.7,22.5],[15.6,33.2],[82.5,37.1],[49.2,39],[64.4,46.8],[36.6,48],[79,49.1],[12.2,52.3],[53.9,62.9],[39.1,71.9],[72.9,74.2],[19.4,77.7],[57,80.2],[39.2,89.3]],
  solara: [[43.2,13.1],[62.2,19.4],[79.6,21.4],[28,27.6],[55.4,37.8],[12.6,41.4],[88.8,42],[36.1,42.2],[26.4,52.2],[57,62.2],[42,63.2],[89,65],[69.7,69.3],[23.8,77.6],[83.9,84.9],[51.5,91.2]],
  kalahari: [[23.7,19.2],[45.1,20.6],[72.8,21.6],[56.7,27.6],[83.1,35.5],[27.6,37.9],[45.2,38.3],[60.4,38.4],[47.7,51.1],[80.6,54.6],[27.5,56.9],[12.2,58.9],[61,65],[81.9,76.8],[25.7,79],[43.9,81.7]],
  bermuda: [[39,13.6],[24.8,19.4],[22.3,26.6],[44,27.9],[70.4,27.9],[12.6,33.9],[30.9,35.6],[45.3,44.5],[76,50.7],[93.1,51.6],[57.7,51.9],[19.8,52.4],[33.1,61.6],[45.2,68],[13,72.1],[55.3,73.6],[86.7,78],[49.8,86.3]],
  purgatorio: [[49.4,11.1],[62,11.9],[28.4,22.2],[57.1,22.4],[39,27.2],[85.7,35.3],[67.5,41.2],[27.5,43.1],[84.9,57.1],[50.8,58],[10.5,61.2],[72.5,64.3],[26.9,73.7],[18.7,75.5],[44.4,76.4],[67.9,81.8]]
};
// Moedas no chão (marcadores dos mapas "lmoedas", em % da imagem 1000x1000). Quem passa perto pega; cada ponto dá 1 moeda e some.
const COINS = {
  solara: [[42.3,10.4],[45,12.9],[39.2,13],[79,15.6],[26.9,18.1],[64.4,18.5],[53,18.7],[74,18.8],[81.6,20.1],[70.7,22.7],[25.5,25],[41,25],[22.5,28.8],[25.3,29.8],[72.2,30.1],[66.7,30.7],[56.8,36.2],[59.4,36.6],[10,37.8],[54,37.8],[26,38.8],[86.9,39.4],[13,41.1],[38,41.4],[70.8,41.6],[88.5,42.3],[82.1,42.6],[85.7,42.6],[35.2,42.8],[13,44.3],[25.2,44.7],[89.7,44.8],[9.7,47.6],[47.5,48.1],[40.6,48.8],[61.8,49.4],[25.1,52.3],[48,57.3],[14.6,59.2],[60.2,59.8],[71.4,60.2],[85.4,60.4],[42,60.9],[57.7,61.4],[56.9,62.3],[66.1,62.4],[43.8,64.9],[88.3,65.6],[93.5,65.9],[41.3,66],[35.7,66.8],[84.9,67.5],[70.5,67.7],[71,70],[30.4,71],[38.6,72.9],[84.6,75.1],[21.5,77.1],[60.3,80.2],[68.2,80.2],[19.2,81.1],[26.4,81.3],[86.4,83.5],[27.5,84.3],[39.9,84.8],[83.2,85.8],[57.2,87.2],[47.9,87.9],[51.8,89.6],[82.8,89.8]],
  purgatorio: [[43.8,10.8],[30.8,11.7],[50.1,11.7],[62.8,13],[63.4,15.5],[66.1,17.7],[40.1,20.6],[25.5,20.7],[77.5,20.9],[54.5,21.4],[47.2,22.2],[67.5,23.8],[13.5,26.8],[38.7,28],[54,28.5],[25.3,29.1],[85.2,29.5],[69.4,30.2],[46.7,32.5],[12.1,35],[86.9,35.9],[65,36.9],[22.9,37.2],[53.8,37.4],[37.4,38.3],[70.9,38.9],[80.7,39.7],[45,42.4],[25.6,43.6],[69,44.1],[92.2,45.2],[55.1,46.1],[81.1,47.7],[4.1,48],[73.1,50.7],[46.4,51.6],[23.9,52.2],[86.8,54.3],[81,54.5],[14.9,54.8],[64.7,54.8],[7.9,56],[53,56.3],[44.9,57.5],[24.7,59.9],[31.1,60.1],[85.2,61.1],[65.2,61.7],[9.8,61.8],[53.4,61.9],[72.2,63],[61.2,66.8],[82.1,69.8],[28,71.7],[14.7,73.7],[76.1,74.8],[41.2,76],[44.7,77.5],[41.1,79.4],[50.1,80.1],[65,80.7],[67.5,83.2],[71.7,84.3],[46.5,87.7],[59.9,90.5]],
  bermuda: [[55.7,10.4],[37.3,13.6],[62.8,15.1],[41.4,16.8],[28.5,18.6],[25.8,18.8],[44.2,19.7],[58.9,20.4],[29.4,21.5],[71.5,26],[20.7,26.3],[70.6,27.7],[56,28.3],[47.9,29],[20.2,29.2],[51.9,29.5],[61.9,29.7],[72.5,29.8],[18.5,30.8],[13,33.4],[29.7,34.4],[15,35.1],[12.6,36.7],[31.3,37],[51.7,37.3],[64.8,37.7],[30.3,39.5],[39,40.4],[56.6,41.1],[75.7,41.1],[89.3,41.1],[22.7,42.4],[81.9,43.2],[46.1,44.5],[68.8,45.2],[91.9,46.9],[42.8,47.5],[58.6,48.3],[33.6,48.8],[93,49.8],[68.9,50.6],[23.6,51.1],[90.7,51.1],[75.4,51.5],[42.5,51.7],[54.8,52],[17.7,54.1],[58.6,55.6],[47,56.1],[92.2,56.3],[21.8,56.8],[75.7,57.6],[34.5,59.1],[60.8,59.5],[67.6,62.1],[36.4,63.9],[31.1,64.1],[52.3,66.9],[43.1,67.9],[36.1,69.1],[46.7,69.4],[59,69.5],[23.2,70.2],[95.4,70.5],[42.3,71],[13.3,72],[9.3,72.2],[57.3,73.4],[15.4,74.9],[92.6,75.7],[86.8,79.3],[84.2,80.3],[50,84.7],[47,85.9],[76,86.4],[84.8,86.4],[50,86.7]],
  kalahari: [[35.2,13.4],[50,17.4],[47.3,18],[22.7,18.6],[77.9,19],[66.9,19.8],[71.1,19.9],[46,20.4],[73.6,20.5],[25.4,20.9],[50.2,21.4],[30.9,26.9],[56.9,28.9],[83.8,34.7],[61.3,36],[28.2,36.6],[80.1,36.9],[86.7,37.5],[31.7,38.2],[25.2,38.7],[44.7,38.8],[59.4,39.9],[82.4,40],[55.9,40.2],[28.2,41.8],[35.4,43.3],[64.6,43.5],[47.7,50.4],[44.1,51.7],[84.5,52.2],[47.8,53],[79.8,53.6],[34.4,53.8],[13.9,54.5],[81.7,55],[15.4,56.5],[12.8,57.5],[24.1,58.3],[80,59.7],[14.5,60.2],[59.3,60.2],[37.3,60.5],[58.6,62.4],[61.4,62.7],[58.1,64.6],[9.8,72.8],[80.2,74.1],[44.2,75.2],[26.9,75.6],[82.7,75.6],[61,76.8],[77,77.4],[24,77.8],[20,78.9],[79.7,78.9],[44.4,79.2],[26.7,81],[43.6,82],[43.8,84.5]],
  nexterra: [[41.5,16.3],[45.3,17],[70.4,17.1],[46.2,22],[69.4,22],[65.6,22.5],[35.6,22.9],[41.6,22.9],[19.9,23.3],[51.1,25],[71.3,25.1],[88.4,29.2],[45.3,29.3],[13.8,29.9],[61.3,31],[10.6,34.2],[16.9,35.2],[73.5,37.5],[27.5,38.2],[10.8,38.6],[84.5,40.2],[53.5,40.6],[42.1,42.7],[65.9,42.9],[37.2,44],[63.6,44.7],[77.2,46.5],[51.7,46.8],[90.8,47.2],[38.1,47.7],[34.3,47.9],[60.5,48.3],[67.1,49],[24.1,49.2],[72.9,49.2],[81.1,49.2],[36.8,50.5],[9.8,52.7],[46.3,53.4],[16.8,53.5],[74,53.6],[53.6,54.8],[39.4,56.9],[60,57.7],[89.3,59.3],[32.7,60.7],[48.5,61.2],[19.5,63.4],[56.1,64],[12.2,66.8],[36.8,69.1],[28.3,69.5],[69.4,69.9],[18.2,70.1],[82.2,70.5],[42.4,71.4],[74.9,72.1],[37.8,72.2],[62.1,73],[72.3,73.3],[75.9,73.6],[17.1,76.1],[56.3,77.4],[25.3,77.7],[39.6,78],[17.1,78.2],[59.1,78.4],[67.1,78.6],[76,80.8],[58.6,82.2],[31.2,82.8],[54.6,83],[72.8,84.9],[47.8,87.4],[37.3,89],[63.4,89.8]]
};
// Barracões (marcados nos mapas, em % da imagem): abrir um custa 8 moedas; o primeiro time que passa com as moedas pega o loot e fica mais forte.
const BARRACKS = {
  bermuda: [[35.2,28.4],[60.1,43.4],[22.6,61.6],[44.9,59.3],[50.5,73.6],[81.3,54.9]],
  purgatorio: [[58.6,26.1],[39.5,29.9],[42.5,45.2],[71.9,58.7],[27.6,60.7],[55.2,80]],
  kalahari: [[50.3,29.1],[36.7,38.9],[67.4,46.9],[26.1,66.8],[66.3,65.4]],
  solara: [[42.7,34.6],[68.8,33.7],[72,55.6],[17,63.3],[57.3,77]],
  nexterra: [[45.4,37.4],[72.9,41.4],[17,54.3],[44.2,63.5],[64.7,70.7]]
};
const BARR_OPEN_PROGRESS = .2;
const BARR_WINDOW = 4; // lances que o pedido de abrir barracão (botão do técnico) vale
const BARR_REACH = 9, BARR_BONUS = .1, BARR_COST = 8; // % do mapa para abrir (a bolinha do time, igual às moedas); +10% de força por barracão; moedas para abrir
// Corações (pontos de revive): o time fica parado um tempo no coração e levanta todos os derrubados de uma vez, sem moedas.
// Só funcionam nas fases 1 e 2 da safe (acabam quando começa a fase 3); cada coração serve uma vez.
const HEARTS = {
  bermuda: [[37.4,19.6],[22.8,31.2],[54.6,28.9],[73.5,26.1],[38.5,43.2],[62.4,49.6],[22.3,51.9],[28.6,60.7],[14,68.5],[50.5,67.1],[54.1,82.8],[90.1,54.2],[82,78.2]],
  purgatorio: [[61.1,13.2],[30.1,21.9],[42,30.2],[60.2,37.5],[23.2,38.3],[79.7,41.2],[49.8,53.6],[80.6,56.8],[65.5,63.5],[27.6,64.6],[44.3,76.4],[70.3,81]],
  kalahari: [[29.3,24.1],[71.6,31.7],[27,38.1],[44.9,37.2],[60.1,37.2],[44,54.3],[15.6,58.5],[78.9,57.5],[59.2,61.1],[47.2,74.2],[62.4,76.8],[32.6,82]],
  solara: [[36.6,12.3],[81.5,20.7],[36.6,27.8],[55,32.6],[74.9,42.5],[11.4,45.6],[39.3,51.3],[20,65.3],[40,70.5],[70.9,68.5],[86.2,79.3],[48.5,87.7]],
  nexterra: [[42.9,25],[30.3,41.4],[70.8,34],[51.4,51.1],[41.7,63.6],[16.5,66.3],[67.9,66],[56.9,80.5]]
};
const HEART_REACH = 12, HEART_TIME = 8, HEART_END = .4, HEART_HELP = .5; // % do mapa que o time anda até o coração; lances parado nele (com 1 de pé); zoneP em que a fase 3 começa; cada jogador de pé a mais no coração salva 50% mais rápido
const COIN_REACH = 5;    // % do mapa: o time só pega a moeda que fica a até 5% dele (no pouso e a queda toda)
const LOOT_REACH = 5;    // % do mapa: mochilas rosas do chão (🎒) dentro da bolinha do time (mesmo raio das moedas)
const FORCE_RANGE = 6;   // % do mapa: dois times assim tão perto trocam tiro (ninguém passa direto)...
const FLEE_CHANCE = .4;  // ...a não ser o time com 1 só jogador de pé, que pode fugir e depois tentar salvar na loja
const GAS_HP_DMG = [0, 8, 18, 34, 58, 85, 110]; // dano real de HP por lance fora da safe (fases 1 a 7, estilo Free Fire)
const GAS_STACK = 3; // o gás acumula quando o time insiste em ficar fora da safe
const SAFE_HEAL = 8, SAFE_HEAL_CAP = 150, SAFE_HEAL_GAS_WAIT = 4; // cura passiva na safe: +HP/lance até SAFE_HEAL_CAP (sem kit não enche); só volta SAFE_HEAL_GAS_WAIT lances depois de sair do gás, pra tankar gás deixar sequela
const FLEE_REVIVE = .7;  // chance de revive de quem fugiu (o normal é .33), se tiver loja perto e 4 moedas
const FIGHT_RANGE = 6.2; // % do mapa: quanto maior, mais longe os times brigam
const KILL_RANGE_OLD = 8; // % do mapa: quedas que já estavam em andamento antes da regra de perto
const KILL_RANGE = 5; // % do mapa: alcance de abate; de mais longe não mata, nem na briga do pouso
const TRAVEL_END = .55; // ...e chegam na safe com 55% da queda (mapa usa a mesma conta)
const LOOT_PHASE = .08; // começo da queda em que os times ficam lootando onde caíram (mapa usa a mesma conta)
// Loot: cair dentro de uma cidade (perto da loja dela) deixa o time mais forte na queda.
const LOOT_RINGS = [3, 5, 7, 9.5, 12.5], LOOT_BONUS = .04, LOOT_MAX = 10; // pouso: até 3% da loja = nível 5, até 5% = 4, 7% = 3, 9,5% = 2, 12,5% = 1; o resto vem durante a queda, até LOOT_MAX; +4% de força por nível
const lootLevel = (stores, p) => { const d = Math.min(Infinity, ...stores.map(([x, y]) => Math.hypot(x - p.x, y - p.y))); const i = LOOT_RINGS.findIndex(r => d <= r); return i < 0 ? 0 : LOOT_RINGS.length - i; };
const COIN_EACH = 2; // moeda do chão: quem pega, pega para o time todo (+2 para cada jogador vivo)
const KILL_COINS = 2; // cada abate (toda derrubada por tiro, mesmo se o jogador for revivido depois, como no FF) dá moedas a quem derrubou
const REVIVE_COST = 4; // moedas para reviver; só dá para reviver perto de uma loja (na última safe, só loja dentro dela)
const REVIVE_COST_LATE = 6; // a partir da 2ª safe
const STORE_CLOSE = 5, STORE_CLOSE_REVIVE = .85; // colado na loja (% do mapa): chance de reviver por lance
const STORE_REACH = 16; // distância máxima (% do mapa) que o time anda até uma loja para reviver
const mapFor = n => BR_MAPS[(n - 1) % BR_MAPS.length];
const CALL_TRUCE_END = .5;   // quem saiu vivo da mesma quebra não se caça até a metade da queda...
const CALL_TRUCE_CLOSE = 2.5; // ...a não ser que trombe de frente (% do mapa)
const CALL_RADIUS = 9; // em % do mapa: times que caem mais perto que isso brigam logo no pouso
const clampPct = v => Math.min(95, Math.max(5, +v));
const SANDBOX_MODE = process.env.FFWS_SANDBOX === "1";
const PICK_SECONDS = [30, 45, 60], DEFAULT_PICK_SECONDS = 60;
const AUTO_ROUND_WAIT_MS = 60000; // intervalo entre quedas na simulação automática
const MAX_ROT = 10;     // pontos de rotação por time
// Gera Raio: 7 moedas, até 2 compras por time e 5 por queda. Um raio ativo por vez.
const GAS_SLOW = 0; // no gás o time anda normal (sai do gás sem ficar mais lento)
const GAS_EXP = 1.5; // e é 50% mais fácil de ser derrubado
const REVIVE_FALL = 2; // lances que o revivido na loja passa caindo (sem atirar nem levar tiro)
const GERA = "Gera Raio", GERA_COST = 7, GERA_STOCK = 5, GERA_PER_TEAM = 2, GERA_R = 5, GERA_RANGE = 7, GERA_THROW = 20;
const GERA_MIN_DAMAGE = 30, GERA_MAX_DAMAGE = 60, GERA_MAX_PULSES = 5, GERA_PULSE_GAP = 2;
const GERA_LEGACY_LANCES = 9, GERA_FIRST_PULSE_DELAY = 2;
const GERA_LANCES = GERA_FIRST_PULSE_DELAY + (GERA_MAX_PULSES - 1) * GERA_PULSE_GAP + 1;
function geraPulseAt(area, tick) {
  if (tick >= area.until || tick < area.nextPulseAt || area.pulses >= GERA_MAX_PULSES) return false;
  area.nextPulseAt = tick + GERA_PULSE_GAP;
  area.pulses++;
  return true;
}
function geraPulseDamage(distance, armor, version) {
  const damageRange = GERA_MAX_DAMAGE - GERA_MIN_DAMAGE;
  const missingProtection = 1 - Math.min(3, Math.max(0, armor ?? 0)) / 3;
  if (version >= 4) return Math.round(GERA_MIN_DAMAGE + damageRange * missingProtection);
  const proximity = 1 - Math.min(1, distance / GERA_R);
  if (version === 2) return Math.round(GERA_MIN_DAMAGE + damageRange * proximity);
  const armorDamageRange = 10;
  return Math.round(GERA_MIN_DAMAGE + (damageRange - armorDamageRange) * proximity +
    armorDamageRange * missingProtection);
}
const FRESH_REV_EXP = 1.8; // revivido acabou de pousar (1º lance no chão): mais fácil de derrubar
const AHEAD_BONUS = .2; // time que já está dentro da próxima safe (jogou adiantado): +20% no tiro e menos exposto
const RADIO_COST = 2, RADIO_BONUS = .2, RADIO_MAX = 2; // rádio: 2 moedas, mostra a safe depois da próxima e deixa o time 20% mais forte no tiro até o fim da queda (soma: 2 rádios = 40%); compra a qualquer momento, até 2 por queda
function dropsFor(r, c) {
  const drops = {}, map = mapFor(c.si + 1), stores = STORES[map] || [], z = zoneFor(c), theme = r.cfg.theme;
  const bags = groundLootFor(c, map);
  // Times humanos que escolheram primeiro; bots avaliam cidades/lojas, mochilas, distância da safe e evitam contestar à toa
  for (const t of r.teams) {
    const d = c.drops?.[t.id];
    if (d) drops[t.id] = onLand(map, { x: d.x, y: d.y, chosen: true });
  }
  for (const t of r.teams) if (!drops[t.id]) drops[t.id] = onLand(map, { ...aiDrop(r, c, t, drops, map, stores, z, bags), chosen: false });
  return drops;
}
// Onde um bot cai: avalia cidades/lojas, mochilas, cobertura, distância da safe e evita contestar à toa
function aiDrop(r, c, t, drops, map = mapFor(c.si + 1), stores = STORES[map] || [], z = zoneFor(c), bags = groundLootFor(c, map)) {
  const theme = r.cfg.theme, takenList = () => Object.values(drops);
  {
    const sty = styleOf(t, theme);
    const tStr = str(t);
    let best = null, bestScore = -Infinity;
    // Candidatos: arredores das lojas/cidades + mochilas + alguns pontos de chão
    const cands = [
      ...stores.map(([x, y]) => ({ x: clampPct(x + (Math.random() - .5) * 3.5), y: clampPct(y + (Math.random() - .5) * 3.5) })),
      ...bags.slice(0, 8).map(([x, y]) => ({ x: clampPct(x + (Math.random() - .5) * 2.5), y: clampPct(y + (Math.random() - .5) * 2.5) })),
      ...Array.from({ length: 6 }, () => ({ x: 14 + Math.random() * 72, y: 14 + Math.random() * 72 }))
    ];
    for (const p0 of cands) {
      if (isDead(map, p0)) continue;
      const lv = lootLevel(stores, p0);
      const nearBags = bags.filter(([bx, by]) => Math.hypot(bx - p0.x, by - p0.y) <= 9).length;
      const dSafe = Math.hypot(p0.x - (z.sx ?? z.x), p0.y - (z.sy ?? z.y));
      const inSafe1 = dSafe <= (z.d || 80) / 2;
      const crowd = takenList().filter(o => Math.hypot(o.x - p0.x, o.y - p0.y) < CALL_RADIUS + 1.5).length;
      const crowdPen = sty === "agressivo" ? crowd * 0.6 : crowd * 2.2;
      const cov = coverAt(map, p0);
      const score = lv * 1.6 + nearBags * 1.1 + cov * 1.2 + (inSafe1 ? 2.4 : -dSafe * 0.04) - crowdPen + Math.random() * 1.6;
      if (score > bestScore) { bestScore = score; best = p0; }
    }
    const p = onLand(map, best || { x: 50, y: 50 });
    return { x: clampPct(p.x), y: clampPct(p.y) };
  }
}
// Centro da safe da próxima queda: sorteado antes, para mostrar a fase 1 na escolha de queda.
// Safe (% do mapa): fase 1 parada com 86 de diâmetro, depois fecha até 12. O centro fica entre 43 e 57 para a fase 1 caber no mapa.
// 7 safes: 1 parada (d1), 2 a 5 fecham até 12, a 6 fecha até 6 (p de 1 a 1,2) e a 7 é móvel: com 6 de diâmetro, anda até (mx, my) (p de 1,2 a 1,6).
// p = lances / (times x 5); a queda sempre passa de p = 1, então as fases 6 e 7 cabem no tempo que antes era só a última safe.
const SAFE_DIA = (p, d1 = 86) => p < .2 ? d1 : p < 1 ? d1 - (d1 - 12) * (p - .2) / .8 : p < 1.2 ? 12 - 6 * (p - 1) / .2 : 6;
const safePhase = p => p < 1 ? Math.floor(Math.max(0, p) * 5) + 1 : p < 1.2 ? 6 : 7; // 1 a 7
// A safe muda a cada queda: a fase 1 tem um tamanho sorteado (70% a 86% do mapa) e fica inteira dentro do mapa,
// então quanto menor, mais longe do meio ela pode começar (sx, sy). Ela anda enquanto fecha até (x, y), sorteado no mapa
// todo; o centro anda junto com o raio, então cada fase fica dentro da anterior (fim a no máximo d/2 - 6 do começo).
function zoneFor(c) {
  if (c.nextZone?.d != null) return c.nextZone;
  const map = mapFor(c.si + 1);
  for (let k = 0; ; k++) {
    const d = 70 + Math.random() * 16, r = d / 2, x = 8 + Math.random() * 84, y = 8 + Math.random() * 84;
    const sx = r + Math.random() * (100 - d), sy = r + Math.random() * (100 - d);
    if (k < 400 && isDead(map, { x, y })) continue; // a última safe fecha no chão, nunca na água
    if (k < 300 && (c.zoneHist?.[map] || []).some(([hx, hy], i, l) => Math.hypot(x - hx, y - hy) < (i === l.length - 1 ? 30 : 20))) continue; // não repete o lugar das últimas safes desse mapa
    if (Math.hypot(x - sx, y - sy) > r - 6) continue;
    let mx = x, my = y; // safe 7 (móvel): anda de 3 a 5 do fim da safe 6 (perto: a safe tem 6 de diâmetro), para um lugar de chão dentro do mapa
    for (let j = 0; j < 60; j++) { const a = Math.random() * 2 * Math.PI, dd = 3 + Math.random() * 2, px = x + Math.cos(a) * dd, py = y + Math.sin(a) * dd; if (px < 6 || px > 94 || py < 6 || py > 94 || isDead(map, { x: px, y: py })) continue; mx = px; my = py; break; }
    return c.nextZone = { x, y, sx, sy, d, mx, my };
  }
}
// Loot no chão: a cada queda, GROUND_LOOT caixas sorteadas perto das moedas do mapa (lugar que é chão, não água).
// O time pega as que entram na bolinha dele (mesmo raio das moedas) e cada uma sobe +1 o nível de loot.
const GROUND_LOOT = 0; // sem mochilas no chão: as armas vêm das calls e de achados pelo caminho (MAP_FIND)
const MAP_FIND = .2; // chance por lance andando de o time achar arma pelo mapa
function groundLootFor(c, map) {
  if (c.nextLoot?.map === map) return c.nextLoot.spots;
  const base = COINS[map] || [], spots = [];
  for (const [x, y] of [...base].sort(() => Math.random() - .5).slice(0, GROUND_LOOT)) {
    const px = Math.round(Math.min(97, Math.max(3, x + (Math.random() - .5) * 4)) * 10) / 10;
    const py = Math.round(Math.min(97, Math.max(3, y + (Math.random() - .5) * 4)) * 10) / 10;
    const land = onLand(map, { x: px, y: py });
    spots.push([Math.round(land.x * 10) / 10, Math.round(land.y * 10) / 10, rollBagWeapons()]);
  }
  c.nextLoot = { map, spots };
  return spots;
}
const zoneAt = (z, p) => {
  if (p > 1.2) { const m = Math.min(1, (p - 1.2) / .4), mx = z.mx ?? z.x, my = z.my ?? z.y; return { x: z.x + (mx - z.x) * m, y: z.y + (my - z.y) * m }; } // safe 7 andando
  const k = Math.min(1, Math.max(0, (p - .2) / .8)), sx = z.sx ?? z.x, sy = z.sy ?? z.y; return { x: sx + (z.x - sx) * k, y: sy + (z.y - sy) * k };
};
function callHasRadioCoins(map, drop) {
  return !!drop && COIN_EACH >= RADIO_COST
    && (COINS[map] || []).some(([x, y]) => Math.hypot(x - drop.x, y - drop.y) <= COIN_REACH);
}
function prepRadioView(c, tid, map, zone) {
  if (!zone || tid == null || tid < 0) return {};
  const radioEligible = callHasRadioCoins(map, c.drops?.[tid]);
  const radioSafe = radioEligible && c.preRadio?.[tid]
    ? { ...zoneAt(zone, .4), d: SAFE_DIA(.4, zone.d) }
    : null;
  return { radioEligible, radioSafe };
}
// Curva suave Catmull-Rom para rotação natural (evita quinas secas e linha reta robótica)
function evalPath(path, u) {
  const n = path.length;
  if (n <= 1) return path[0] || { x: 50, y: 50 };
  const p = Math.min(n - 1, Math.max(0, u * (n - 1)));
  const i = Math.min(n - 2, Math.floor(p)), t = p - i;
  if (n === 2) return { x: path[0].x + (path[1].x - path[0].x) * t, y: path[0].y + (path[1].y - path[0].y) * t };
  const p0 = path[Math.max(0, i - 1)], p1 = path[i], p2 = path[i + 1], p3 = path[Math.min(n - 1, i + 2)];
  const t2 = t * t, t3 = t2 * t, k = 0.42;
  const m1x = (p2.x - p0.x) * k, m1y = (p2.y - p0.y) * k;
  const m2x = (p3.x - p1.x) * k, m2y = (p3.y - p1.y) * k;
  const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
  return {
    x: Math.min(97, Math.max(3, h00 * p1.x + h10 * m1x + h01 * p2.x + h11 * m2x)),
    y: Math.min(97, Math.max(3, h00 * p1.y + h10 * m1y + h01 * p2.y + h11 * m2y))
  };
}
function rotsFor(r, c, drops, zone, lootSpots) {
  const rots = {}, map = mapFor(c.si + 1), theme = r.cfg.theme, stores = STORES[map] || [];
  const zc = { x: zone?.sx ?? zone?.x ?? 50, y: zone?.sy ?? zone?.y ?? 50 };
  const zf = { x: zone?.x ?? 50, y: zone?.y ?? 50 };
  const zr = (zone?.d || 80) / 2;
  const bags = lootSpots || [];
  // times que caem na mesma quebra saem por lados opostos (senão andam juntos e brigam de novo)
  const mates = new Map(), sides = {};
  for (const g of callGroups(r, drops)) for (const id of g) mates.set(id, g);
  for (const t of r.teams) {
    const list = c.rots?.[t.id], d = drops[t.id];
    if (list?.length) {
      rots[t.id] = list.map(p => onLand(map, { x: p.x, y: p.y, chosen: true }));
      continue;
    }
    const sty = styleOf(t, theme);
    const dx = zf.x - d.x, dy = zf.y - d.y, distF = Math.hypot(dx, dy) || 1;
    const ux = dx / distF, uy = dy / distF;
    const px = -uy, py = ux; // perpendicular para flanqueio/curva natural
    // Escolhe lado do flanqueio que tem mais cobertura/lojas/chão (em vez de andar em linha reta pro meio)
    const testSide = sgn => {
      const mx = clampPct(d.x + ux * Math.min(18, distF * 0.45) + px * sgn * 12);
      const my = clampPct(d.y + uy * Math.min(18, distF * 0.45) + py * sgn * 12);
      if (isDead(map, { x: mx, y: my })) return -10;
      const hs = houseNear(map, { x: mx, y: my }, 6) ? 2.5 : 0;
      const bg = bags.some(([bx, by]) => Math.hypot(bx - mx, by - my) < 9) ? 2 : 0;
      const st = stores.some(([sx, sy]) => Math.hypot(sx - mx, sy - my) < 11) ? 1.5 : 0;
      return hs + bg + st + Math.random() * 2.2;
    };
    let side = testSide(1) >= testSide(-1) ? 1 : -1;
    const taken = (mates.get(t.id) || []).map(id => sides[id]).filter(Boolean);
    if (taken.length && taken.every(x => x === side) && !isDead(map, { x: clampPct(d.x + px * -side * 12), y: clampPct(d.y + py * -side * 12) })) side = -side;
    sides[t.id] = side;
    const wps = [];
    // WP1: loot/compound secundário perto do pouso (curvando lateralmente em vez de ir reto pra safe)
    const sweepDist = sty === "adiantado" ? 9 + Math.random() * 6 : sty === "atrasado" ? 11 + Math.random() * 8 : 10 + Math.random() * 7;
    const lat1 = side * (sty === "atrasado" ? 11 + Math.random() * 7 : 7 + Math.random() * 6);
    const fwd1 = sty === "atrasado" ? 0.18 : sty === "adiantado" ? 0.36 : 0.28;
    let wp1 = { x: clampPct(d.x + ux * Math.min(sweepDist, distF * fwd1) + px * lat1), y: clampPct(d.y + uy * Math.min(sweepDist, distF * fwd1) + py * lat1) };
    const nearBag = bags
      .map(([bx, by]) => ({ x: bx, y: by, d0: Math.hypot(bx - d.x, by - d.y), dw: Math.hypot(bx - wp1.x, by - wp1.y) }))
      .filter(b => b.d0 > 5 && b.d0 < 20 && b.dw < 11 && !isDead(map, b))
      .sort((a, b) => a.dw - b.dw)[0];
    if (nearBag) wp1 = { x: nearBag.x, y: nearBag.y };
    const c1 = houseNear(map, wp1, 5);
    if (c1) wp1 = { x: c1.x, y: c1.y };
    wps.push(onLand(map, { ...wp1, chosen: false }));

    // WP2: compound / borda tática da safe (beirada para atrasado, compound interno para adiantado, corredor de briga para agressivo)
    const edgeFrac = sty === "atrasado" ? 0.80 : sty === "adiantado" ? 0.50 : sty === "agressivo" ? 0.56 : 0.64;
    const angFromZ = Math.atan2(wp1.y - zc.y, wp1.x - zc.x) + side * (sty === "atrasado" ? 0.38 : 0.22);
    const targetR = Math.min(zr * edgeFrac, Math.max(8, Math.hypot(wp1.x - zc.x, wp1.y - zc.y) * 0.72));
    let wp2 = {
      x: clampPct(zc.x + Math.cos(angFromZ) * targetR + (Math.random() - .5) * 5),
      y: clampPct(zc.y + Math.sin(angFromZ) * targetR + (Math.random() - .5) * 5)
    };
    if (sty === "agressivo") {
      const st = stores
        .map(([sx, sy]) => ({ x: sx, y: sy, d: Math.hypot(sx - wp2.x, sy - wp2.y) }))
        .filter(s => s.d < 13 && Math.hypot(s.x - zc.x, s.y - zc.y) <= zr * 0.9)
        .sort((a, b) => a.d - b.d)[0];
      if (st) wp2 = { x: clampPct(st.x + (Math.random() - .5) * 3), y: clampPct(st.y + (Math.random() - .5) * 3) };
    }
    const c2 = houseNear(map, wp2, 6);
    if (c2) wp2 = { x: c2.x, y: c2.y };
    if (Math.hypot(wp2.x - wp1.x, wp2.y - wp1.y) > 5.5) wps.push(onLand(map, { ...wp2, chosen: false }));

    // WP3 opcional para rotações longas: quebra a reta final passando por uma cobertura intermediária
    const lastWp = wps[wps.length - 1];
    if (Math.hypot(lastWp.x - zf.x, lastWp.y - zf.y) > 22) {
      const a3 = Math.atan2(lastWp.y - zf.y, lastWp.x - zf.x) + side * 0.24;
      const r3 = Math.min(zr * 0.45, Math.hypot(lastWp.x - zf.x, lastWp.y - zf.y) * 0.55);
      let wp3 = { x: clampPct(zf.x + Math.cos(a3) * r3), y: clampPct(zf.y + Math.sin(a3) * r3) };
      const c3 = houseNear(map, wp3, 5);
      if (c3) wp3 = { x: c3.x, y: c3.y };
      if (Math.hypot(wp3.x - lastWp.x, wp3.y - lastWp.y) > 6) wps.push(onLand(map, { ...wp3, chosen: false }));
    }
    rots[t.id] = wps;
  }
  return rots;
}
function callGroups(r, drops) {
  const parent = r.teams.map((_, i) => i), root = i => parent[i] === i ? i : (parent[i] = root(parent[i]));
  r.teams.forEach((a, i) => r.teams.forEach((b, j) => {
    if (j <= i) return;
    if (Math.hypot(drops[a.id].x - drops[b.id].x, drops[a.id].y - drops[b.id].y) < CALL_RADIUS) parent[root(i)] = root(j);
  }));
  const groups = new Map();
  r.teams.forEach((t, i) => { const k = root(i); groups.set(k, [...(groups.get(k) || []), t.id]); });
  return [...groups.values()].filter(g => g.length > 1);
}
// Sorteio com semente: a queda pode ser refeita igualzinha até o lance em que o técnico apertou "abrir barracão".
const seeded = a => () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
function quedaSeeded(r, c, seed, want) { const real = Math.random, all = r.teams, ids = stageIds(c, c.S[c.si]); Math.random = seeded(seed); if (ids) r.teams = all.filter(t => ids.includes(t.id)); try { return queda(r, c, want); } finally { Math.random = real; r.teams = all; } }
// lance (com fração) que o mapa está mostrando agora; igual ao evClock do mapa
const liveClock = (live, el) => { const w = live.w, u = el / live.ms; if (!w) return u; let a = 0; for (let i = 0; i < w.length; i++) { if (u < a + w[i]) return i + (u - a) / w[i]; a += w[i]; } return w.length + (u - a); };
function queda(r, c, want = {}) {
  const theme = r.cfg.theme, n = c.si + 1, ev = [], pl = {}, kills = {}, weapons = new Map();
  const healthTicks = [];
  function updateHealth(team, player, hp, gas = false) {
    team.hp.set(player, hp);
    healthTicks.push([ev.length, team.t.id, player.n, hp, Number(gas)]);
  }
  const geraVersion = want.geraPulseVersion ?? 4;
  const killRange = want.nearKills ? KILL_RANGE : KILL_RANGE_OLD; // sem a marca: queda antiga refeita igual
  const damage = Object.fromEntries(r.teams.map(team => [team.id, 0]));
  const radioPicks = [];
  const roundPlayers = new Map(), leaderChanges = [];
  const leaders = { kills: null, damage: null };
  function roundPlayer(team, player) {
    const key = team.t.id + ":" + player.id;
    if (!roundPlayers.has(key)) roundPlayers.set(key, {
      team: team.t.id, n: player.n, fictional: !!player.fictional, kills: 0, damage: 0, revives: 0
    });
    return roundPlayers.get(key);
  }
  function creditLeader(team, player, stat, amount) {
    if (amount <= 0) return;
    const row = roundPlayer(team, player);
    row[stat] += amount;
    const current = leaders[stat];
    if (current === row || (current && current[stat] >= row[stat])) return;
    leaders[stat] = row;
    leaderChanges.push({ at: ev.length + 1, stat, team: row.team, n: row.n, fictional: row.fictional, value: row[stat] });
  }
  function creditDamage(team, shooter, amount) {
    const stats = playerStats(c, team.t, shooter);
    stats.damage = (stats.damage ?? 0) + amount;
    damage[team.t.id] += amount;
    creditLeader(team, shooter, "damage", amount);
  }
  const map = mapFor(n), stores = STORES[map] || [], expected = Math.max(1, Math.round(r.teams.length * 4)); // ritmo da safe (lances por time): 4 fecha antes das brigas acabarem → ~7 times na safe 6 e ~5 na 7 (era 6.8, depois 5.4)
  const lootSpots = groundLootFor(c, map), lootTaken = new Set(), lootPicks = []; c.nextLoot = null;
  const drops = dropsFor(r, c), zone = zoneFor(c); c.nextZone = null;
  { const h = (c.zoneHist ||= {}); h[map] = [...(h[map] || []), [zone.x, zone.y]].slice(-3); } // últimas 3 safes finais de cada mapa
  const rots = rotsFor(r, c, drops, zone, lootSpots);
  // Loja mais próxima de onde o time está agora (queda -> rotação -> safe).
  // Onde o time está agora: queda -> pontos da rotação -> safe, conforme a partida anda.
  const travel = team => { const [a, b] = team ? STYLES[styleOf(team.t, theme)] : [LOOT_PHASE, TRAVEL_END]; return Math.min(1, Math.max(0, ((ev.length - (team?.hold || 0)) / expected - a) / (b - a))); }; // hold: lances parado trocando tiro
  const rotCuts = []; // [lance, time, x, y, andamento]: a safe foi para o outro lado e o time largou o resto da rotação ali
  const holds = [], engPairs = [], detours = []; // [de, até, time]; [de, até, timeA, timeB]; [de, até, time, x, y]
  function basePosAt(team) {
    if (team.heart) return team.heart.at; // parado no coração
    const zp = ev.length / expected;
    if (team.rotCut) {
      const u = team.rotCut, effZp = Math.max(u.zp, (ev.length - (team.cutHold || 0)) / expected), k = Math.min(1, Math.max(0, (effZp - u.zp) / 0.16));
      const s = safeSpot(zone, zp, u, styleOf(team.t, theme), team.t.id, map);
      const path = u.mx != null ? [u, { x: u.mx, y: u.my }, s] : [u, s];
      return evalPath(path, k);
    } // largou a rotação pelo gás: curva suavemente para dentro da safe (e para se trombar inimigo)
    const d = drops[team.t.id] || { x: 50, y: 50 }, rs = rots[team.t.id] || [];
    const path = [d, ...rs, safeSpot(zone, zp, rs.length ? rs[rs.length - 1] : d, styleOf(team.t, theme), team.t.id, map)];
    return evalPath(path, travel(team));
  }
  function posAt(team) {
    if (team._posEv === ev.length && team._posHold === (team.hold || 0) && team._posCutHold === (team.cutHold || 0) && team._posCut === !!team.rotCut && team._posDet === team.detour && team._posHeart === team.heart) return team._pos;
    let p = basePosAt(team);
    if (team.detour && !team.heart) {
      const dt = team.detour, w = Math.min(1, (ev.length - dt.from) * 0.28);
      p = { x: p.x + (dt.x - p.x) * w, y: p.y + (dt.y - p.y) * w };
    }
    const res = isDead(map, p) ? onLand(map, p) : p;
    team._posEv = ev.length; team._posHold = team.hold || 0; team._posCutHold = team.cutHold || 0; team._posCut = !!team.rotCut; team._posDet = team.detour; team._posHeart = team.heart; team._pos = res;
    return res;
  }
  // Peso de briga: times perto se enfrentam muito mais (quem está do outro lado do mapa quase nunca).
  const dist = (a, b) => { const p = posAt(a), q = posAt(b); return Math.hypot(p.x - q.x, p.y - q.y); };
  function storeNear(team) {
    const at = posAt(team);
    let best = null, dist = Infinity;
    for (const [x, y] of stores) { if (zoneP() >= .8 && Math.hypot(x - zoneAt(zone, zoneP()).x, y - zoneAt(zone, zoneP()).y) > zoneR()) continue; /* na última safe, loja no gás não serve */ const dd = Math.hypot(x - at.x, y - at.y); if (dd < dist) { dist = dd; best = { x, y }; } }
    return dist <= STORE_REACH ? best : null;
  }
  const coinSpots = COINS[map] || [], taken = new Set(), pickups = [];
  // pega as moedas do chão a até COIN_REACH do time, onde ele estiver. Cada moeda pode ser pega por todos os times (uma vez por time).
  function collect(team) {
    const at = posAt(team);
    coinSpots.forEach(([x, y], i) => {
      const k = team.t.id + ":" + i;
      if (taken.has(k) || Math.hypot(x - at.x, y - at.y) > COIN_REACH) return;
      taken.add(k); pickups.push([ev.length, team.t.id, i, gain(team, COIN_EACH)]);
    });
    // mochilas no chão (🎒): cada mochila tem armas aleatórias e cada jogador escolhe com base nas estatísticas
    lootSpots.forEach(([x, y, bagWeapons], i) => {
      const d = Math.hypot(x - at.x, y - at.y);
      if (lootTaken.has(i) || d > LOOT_REACH || alive.some(o => o !== team && Math.hypot(x - posAt(o).x, y - posAt(o).y) < d)) return;
      lootTaken.add(i);
      const given = chooseFromBackpack(team, bagWeapons || rollBagWeapons(), weapons, theme);
      lootPicks.push([ev.length, team.t.id, i, given]);
      if (team.loot < LOOT_MAX) { team.loot++; lootUps.push([ev.length, team.t.id, team.loot]); }
    });
  }
  // barracões: o primeiro time que passa perto com 8 moedas abre e pega o loot
  const barrSpots = BARRACKS[map] || [], barrTaken = new Set(), barrPicks = [];
  const barrOrders = want.barr || {};
  const manualBarr = want.manualBarr === true;
  const wants = (team, i) => !manualBarr || (zoneP() >= BARR_OPEN_PROGRESS && (!team.t.sid ||
    (barrOrders[team.t.id] || []).some(order => order.i === i && order.at <= ev.length && ev.length < order.at + BARR_WINDOW)));
  // um time consegue abrir este barracão agora? (quer, tem as moedas que precisa e está no alcance)
  function barrReach(team, i) {
    const [x, y] = barrSpots[i], at = posAt(team), d = Math.hypot(x - at.x, y - at.y);
    const prio = coinPrio(team.t), need = BARR_COST + (prio === "salvar" && (!manualBarr || !team.t.sid) ? REVIVE_COST_LATE : 0); // salvar: só abre se ainda sobrar para um revive
    return { d, ok: wants(team, i) && upCoins(team) >= need && d <= BARR_REACH * (prio === "recursos" ? RES_REACH : 1) };
  }
  const ordered = team => manualBarr && !!team.t.sid; // técnico apertou "abrir barracão"
  function lootBarracks(team) {
    barrSpots.forEach((_, i) => {
      const me = barrReach(team, i);
      // outro time só passa na frente se ele mesmo conseguir abrir e estiver mais perto; o pedido do técnico vale mais que um bot
      if (barrTaken.has(i) || !me.ok || alive.some(o => { if (o === team || (ordered(team) && !ordered(o))) return false; const other = barrReach(o, i); return other.ok && other.d < me.d; })) return;
      barrTaken.add(i); const paid = pay(team, BARR_COST); team.power *= 1 + BARR_BONUS; barrPicks.push([ev.length, team.t.id, i, paid]);
      const stock = sh(BARRACKS_WEAPONS).slice(0, 2);
      const given = chooseFromBackpack({ up: team.up, down: [] }, stock, weapons, theme, { barracks: true });
      if (given.length) lootPicks.push([ev.length, team.t.id, -1, given]);
    });
  }
  // corações: revive todo mundo de uma vez, mas o time fica HEART_TIME lances parado nele
  const heartSpots = HEARTS[map] || [], heartUsed = new Set();
  function hearts() {
    for (const team of alive) {
      if (!team.heart) continue;
      const hh = team.heart; hh.prog += (ev.length - hh.last) * (1 + HEART_HELP * Math.max(0, team.up.length - 1)); hh.last = ev.length; // com mais gente de pé no coração, salva mais rápido
      if (hh.prog < HEART_TIME + 1) continue;
      const back = team.down.splice(0).map(d => d.player), h = team.heart.h, from = team.heart.from; team.heart = null;
      team.hold = (team.hold || 0) + (ev.length - from); holds.push([from, ev.length, team.t.id]); // a rota fica parada enquanto está no coração (senão sai voando para o próximo ponto)
      for (const p of back) team.hp.set(p, 200); // revivido volta com a vida cheia
      team.up.push(...back);
      for (const p of back) {
        playerStats(c, team.t, p).revives++;
        roundPlayer(team, p).revives++;
        team.pc[p.n] = Math.floor((team.pc[p.n] || 0) / 2);
      }
      ev.push({ t: "hr", team: team.t.id, h, players: back.map(p => p.n), playersFictional: back.map(p => !!p.fictional) });
    }
    if (zoneP() >= HEART_END) return;
    for (const team of alive) {
      if (team.heart || !team.down.length || !team.up.length || zoneP() >= HEART_END) continue;
      const at = posAt(team), zc = zoneAt(zone, zoneP()), zr = zoneR(); let best = -1, bd = Infinity;
      heartSpots.forEach(([x, y], i) => {
        if (heartUsed.has(i)) return;
        if (zoneP() >= .18 && Math.hypot(x - zc.x, y - zc.y) > zr * .96) return; // time inteligente não para em coração dentro do gás
        const dd = Math.hypot(x - at.x, y - at.y); if (dd < bd) { bd = dd; best = i; }
      });
      if (best < 0 || bd > HEART_REACH) continue;
      if (heartUsed.size >= 2) break;
      if (bd <= 4.5 || team.down.length >= 2 || Math.random() < .42) {
        heartUsed.add(best); team.detour = null;
        team.heart = { h: best, at: { x: heartSpots[best][0], y: heartSpots[best][1] }, prog: 0, last: ev.length, from: ev.length };
        ev.push({ t: "hs", team: team.t.id, h: best });
      } else if (!team.detour) {
        team.detour = { x: heartSpots[best][0], y: heartSpots[best][1], kind: "heart", from: ev.length };
      }
    }
  }
  const reviveCost = () => zoneP() >= .2 ? REVIVE_COST_LATE : REVIVE_COST;
  c.drops = {}; c.rots = {}; c.ready = {};
  const loot = Object.fromEntries(r.teams.map(t => [t.id, lootLevel(stores, drops[t.id])]));
  const alive = r.teams.map(t => ({
    t, power: str(t) * (.8 + Math.random() * .4) * resenha.teamPower(want.rz, t.id), loot: loot[t.id], lootPh: 1,
    armor: loot[t.id] >= 3 ? 1 : 0, helmet: loot[t.id] >= 3 ? 1 : 0, gel: loot[t.id] >= 4 ? 1 : 0, hp: new Map(),
    up: [...t.p.slice(0, 4)], down: [], pc: {}
  }));
  for (const team of alive) for (const player of team.up) {
    const stats = playerStats(c, team.t, player);
    stats.played = (stats.played || 0) + 1;
    stats.damage ??= 0;
    roundPlayer(team, player);
  }
  const initWeapons = {};
  for (const team of alive) {
    for (const plObj of team.up) {
      team.hp.set(plObj, 200);
      const wl = loadout(plObj, theme, team.loot);
      weapons.set(plObj, wl);
      initWeapons[team.t.id + "|" + plObj.n] = { a: wl.a, b: wl.b, tier: wl.tier || 1 };
    }
  }
  // Moedas são de cada jogador (pc[nick]). Pegar no chão dá COIN_EACH para cada um do time (derrubado também);
  // abate dá para quem derrubou. Para gastar, só quem está de pé: um paga sozinho se tiver o bastante,
  // senão o time junta (o mais rico paga primeiro). Devolve quem pagou quanto, para o mapa mostrar igual.
  function gain(team, n) { const who = [...new Set([...team.up, ...team.down.map(d => d.player)].map(p => p.n))]; for (const k of who) team.pc[k] = (team.pc[k] || 0) + n; return who; }
  function upCoins(team) { return [...new Set(team.up.map(p => p.n))].reduce((n, nick) => n + (team.pc[nick] || 0), 0); }
  function pay(team, cost, first) {
    const has = p => team.pc[p.n] || 0, up = team.up.slice().sort((a, b) => has(b) - has(a));
    const solo = first && has(first) >= cost ? first : up.find(p => has(p) >= cost);
    const paid = [];
    for (const p of solo ? [solo] : up) { if (cost <= 0) break; const v = Math.min(has(p), cost); if (!v) continue; team.pc[p.n] -= v; cost -= v; paid.push([p.n, v]); }
    return paid;
  }
  // Loot cresce durante a queda: cada call nova que o time visita na rotação (perto da loja) dá +1, e cada mochila rosa (🎒)
  // equipa/evolui armas individuais. Soma força real das armas equipadas + bônus de gelo do perfil C9 do período.
  const lootUps = [], pw = team => {
    const glooAvg = team.up.reduce((s, p) => s + (c9Player(theme, p.n)?.gloo || 0), 0) / Math.max(1, team.up.length);
    const weapAvg = team.up.reduce((s, p) => {
      const wl = weapons.get(p);
      return s + (wl ? (weaponScore(wl.a, 4.5, 0, theme) * .6 + weaponScore(wl.b, 2, 0, theme) * .4) * (1 + ((wl.tier || 1) - 1) * .04) : 1);
    }, 0) / Math.max(1, team.up.length);
    return team.power * (1 + LOOT_BONUS * team.loot + Math.min(.06, glooAvg * .006)) * Math.max(.88, Math.min(1.18, weapAvg));
  };
  function lootGrow(team) {
    const ph = safePhase(zoneP()), at = posAt(team);
    team.seen ??= new Set(stores.filter(([x, y]) => Math.hypot(x - drops[team.t.id].x, y - drops[team.t.id].y) <= LOOT_RINGS[2]).map(String));
    let lv = team.loot;
    for (const st of stores) if (!team.seen.has(String(st)) && Math.hypot(st[0] - at.x, st[1] - at.y) <= LOOT_RINGS[2]) {
      team.seen.add(String(st)); lv++;
      const given = chooseFromBackpack({ up: team.up, down: [] }, rollBagWeapons(), weapons, theme); // call: arma para quem ainda pode pegar
      if (given.length) lootPicks.push([ev.length, team.t.id, -4, given]);
    }
    team.lootPh = ph;
    lv = Math.min(LOOT_MAX, lv);
    if (lv > team.loot) { team.loot = lv; lootUps.push([ev.length, team.t.id, lv]); }
  }
  // No pouso, cada time pega as moedas a até COIN_REACH de onde caiu (a mesma moeda serve para todos os times que caírem perto).
  coinSpots.forEach(([x, y], i) => {
    for (const team of alive) { const d = drops[team.t.id]; if (Math.hypot(x - d.x, y - d.y) <= COIN_REACH) { taken.add(team.t.id + ":" + i); pickups.push([0, team.t.id, i, gain(team, COIN_EACH)]); } }
  });
  for (const team of alive) collect(team); // o que está no lugar da queda
  for (const team of alive) {
    const id = team.t.id;
    if (callHasRadioCoins(map, drops[id]) && want.radio?.[id]?.some(order => order.pre)) buyRadio(team, 0, true);
  }
  for (const team of alive) kills[team.t.id] = 0;
  // Derruba um jogador da vítima usando função (RUSHER/BOMBER/SUPPORT/SNIPER), OVR e stats do período C9.
  function pickShooter(attacker, d, vCov) {
    const far = d != null && d >= 4, list = attacker.up;
    const weights = list.map(p => {
      const rl = roleOf(p), c9 = c9Player(theme, p.n), wl = weapons.get(p);
      const roleW = rl === "SNIPER" ? (far ? 1.55 : .75) : rl === "BOMBER" ? (vCov > .2 ? 1.45 : 1.15) : (far ? .9 : 1.45);
      const ovrW = Math.max(.4, (er(attacker.t, p) - 58) / 25);
      const c9W = c9 ? (1 + Math.min(.45, c9.kpm * .12) + Math.min(.3, (c9.fk || 0) * .5)) : 1;
      const weapW = wl ? Math.max(weaponScore(wl.a, d, vCov, theme), weaponScore(wl.b, d, vCov, theme), wl.th ? weaponScore(wl.th, d, vCov, theme) * .95 : 0) * (1 + ((wl.tier || 1) - 1) * .06) : 1;
      const habitW = playerHabitBonus(p, theme, d, vCov);
      return roleW * ovrW * c9W * weapW * habitW * (resenha.isBugged(want.rz, attacker.t, p) ? .001 : 1);
    });
    let roll = Math.random() * weights.reduce((a, b) => a + b, 0);
    return list.find((_, i) => (roll -= weights[i]) < 0) || list[0];
  }
  const isFresh = (team, p) => team.fresh?.has(p) && ev.length - team.fresh.get(p) <= 1;
  const hasFresh = team => team.up.some(p => isFresh(team, p));
  function peekVictim(victim, d, vCov) {
    const far = d != null && d >= 4, list = victim.up;
    const weights = list.map(p => {
      const rl = roleOf(p), c9 = c9Player(theme, p.n);
      const roleW = rl === "SNIPER" ? (far ? .8 : .65) : rl === "BOMBER" ? 1.05 : 1.35;
      const covW = rl === "SNIPER" && vCov > .2 ? .8 : 1;
      const c9W = c9 ? (0.85 + Math.min(.5, (c9.ff || 0) * .8)) * Math.max(.75, 1 - (c9.gloo || 0) * .025) : 1;
      const lowHpW = (victim.hp?.get(p) ?? 200) < 110 ? 1.35 : 1;
      const freshW = isFresh(victim, p) ? 4 : 1; // revivido nos primeiros instantes é o alvo mais fácil
      return roleW * covW * c9W * lowHpW * freshW * (resenha.isBugged(want.rz, victim.t, p) ? 25 : 1);
    });
    let roll = Math.random() * weights.reduce((a, b) => a + b, 0);
    const idx = list.findIndex((_, i) => (roll -= weights[i]) < 0);
    return list[idx < 0 ? 0 : idx];
  }
  function fireDamage(weapon, d, cover, shooter, victim, target) {
    const damage = calcWeaponDamage(weapon, d, cover, shooter, victim, theme, effectiveArmor(victim, target));
    if (geraVersion >= 4 && victim.armor > 0 && weaponSlotOf(weapon) !== "throw") {
      const condition = (victim.armorCondition ||= new Map()).get(target) ?? 100;
      victim.armorCondition.set(target, Math.max(0, condition - ARMOR_WEAR_PER_SHOT));
    }
    return damage;
  }
  function knock(victim, attacker, d, vCov = 0, preTarget = null, preShooter = null, preWeapon = null, preDmg = null, preShot1 = null) {
    const player = preTarget || peekVictim(victim, d, vCov);
    const idx = victim.up.indexOf(player);
    if (idx < 0) return;
    victim.up.splice(idx, 1);
    const shooter = preShooter || pickShooter(attacker, d, vCov);
    if (!weapons.has(shooter)) weapons.set(shooter, loadout(shooter, theme, attacker.loot));
    const weapon = preWeapon || killWeapon(shooter, weapons.get(shooter), d, vCov);
    const dmg = preDmg ?? fireDamage(weapon, d, vCov, shooter, victim, player);
    creditDamage(attacker, shooter, Math.min(victim.hp.get(player) ?? 200, Math.round(dmg)));
    const s1 = preShot1 != null ? Math.round(preShot1) : Math.round(Math.min(dmg, dmg * (0.45 + Math.random() * 0.25)));
    victim.down.push({ player, attacker: attacker.t.id, shooter: shooter.n });
    const suzyBonus = (c9Player(theme, shooter.n)?.passives || []).some(x => String(x).toLowerCase() === "suzy") ? 1 : 0;
    kills[attacker.t.id]++;
    const shooterStats = playerStats(c, attacker.t, shooter);
    shooterStats.kills++;
    creditLeader(attacker, shooter, "kills", 1);
    attacker.pc[shooter.n] = (attacker.pc[shooter.n] || 0) + KILL_COINS + suzyBonus; // abate na hora (revivido na loja ou no coração não tira o abate)
    ev.push({ t: "k", kLogo:attacker.t.logo, vLogo:victim.t.logo, kt: attacker.t.id, kp: shooter.n, kpFictional: shooter.fictional, vt: victim.t.id, vp: player.n, vpFictional: player.fictional, weapon, dmg: Math.round(dmg), s1, coinGain: suzyBonus ? KILL_COINS + suzyBonus : undefined, d: d == null ? undefined : Math.round(d * 10) / 10 });
    if (!victim.up.length) eliminate(victim, weapon === GERA);
  }
  function eliminate(victim, allowLast = false) {
    const index = alive.indexOf(victim);
    if (index < 0 || (alive.length === 1 && !allowLast)) return;
    const { x, y } = posAt(victim);
    pl[victim.t.id] = alive.length;
    alive.splice(index, 1);
    ev.push({ t: "out", team: victim.t.id, place: pl[victim.t.id], points:PTS[pl[victim.t.id]-1]||0, kills: kills[victim.t.id],
      x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
  }
  // Safe: sincronizada com o mapa (ev.length / expected), reduz HP real de cada jogador fora da safe e derruba/elimina no gás!
  const zoneP = () => ev.length / expected, zoneR = () => SAFE_DIA(zoneP(), zone.d) / 2;
  function safeDamage() {
    const zp = zoneP(), ph = safePhase(zp), zc = zoneAt(zone, zp), zr = zoneR();
    for (const team of alive.slice()) {
      if (alive.length < 2 || !team.up.length) continue;
      const at = posAt(team);
      const distOut = Math.hypot(at.x - zc.x, at.y - zc.y) - zr;
      if (distOut <= 0.4) {
        team.gasT = 0;
        // Dentro da safe, fora de trocação recente E alguns lances depois de sair do gás: recuperação leve com kits.
        // O teto fica abaixo de 200 (sem kit o time não enche a vida), então tankar gás deixa sequela até o fim da queda.
        if (ev.length - (team.lastHit || -99) >= 5 && ev.length - (team.lastGas || -99) >= SAFE_HEAL_GAS_WAIT) {
          for (const p of team.up) {
            const cur = team.hp.get(p) ?? 200;
            if (cur < SAFE_HEAL_CAP) updateHealth(team, p, Math.min(SAFE_HEAL_CAP, cur + SAFE_HEAL));
          }
        }
        continue;
      }
      if (zp < .2) continue; // fase 1: safe ainda aberta (não dá dano letal)
      team.gasT = (team.gasT || 0) + 1; team.lastGas = ev.length; // lances seguidos no gás
      const baseDmg = GAS_HP_DMG[ph - 1] || 0;
      if (!baseDmg) continue;
      const stackMul = 1 + Math.min(1.5, (team.gasT - 1) / GAS_STACK * 0.45) + Math.min(0.35, distOut * 0.015);
      for (const p of team.up.slice()) {
        if (alive.length < 2) break;
        const c9 = c9Player(theme, p.n);
        const healMit = ph <= 3 ? (c9?.heal ? Math.max(0.75, 1 - Math.min(0.25, (c9.heal - 400) * 0.00025)) : 0.88) : 1;
        const dmg = Math.round(baseDmg * stackMul * healMit * (0.88 + Math.random() * 0.24));
        const nextHp = (team.hp.get(p) ?? 200) - dmg;
        if (nextHp <= 0) {
          const idx = team.up.indexOf(p);
          if (idx >= 0) team.up.splice(idx, 1);
          team.hp.set(p, 0);
          team.down.push({ player: p, attacker: null });
          ev.push({ t: "z", vt: team.t.id, vLogo: team.t.logo, vp: p.n, vpFictional: p.fictional });
          if (!team.up.length) { eliminate(team); break; }
        } else {
          updateHealth(team, p, nextHp, true);
        }
      }
    }
  }
  // Quebra de call: quem caiu no mesmo lugar troca tiro antes do resto da queda.
  const callMates = new Map();
  const landing = callGroups(r, drops);
  for (const [turn, group] of landing.entries()) {
    for (const id of group) callMates.set(id, group);
    ev.push({ t: "call", teams: group });
    const fights = group.length + Math.floor(Math.random() * group.length * 2);
    for (let i = 0; i < fights && alive.length > 1; i++) {
      const here = alive.filter(x => group.includes(x.t.id));
      if (here.length < 2) break;
      if (want.nearKills) {
        // só briga quem caiu perto de verdade; quem ainda vai brigar no pouso fica parado até resolver
        const foes = x => here.filter(y => y !== x && y.up.length && dist(x, y) <= killRange);
        const near = here.filter(x => foes(x).length).sort((a, b) => pw(a) - pw(b));
        if (!near.length) break;
        const victim = Math.random() < .65 ? near[0] : R(near), others = foes(victim);
        const callW = x => pw(x) * x.up.length * (1 + ((c9Team(theme, x.t.logo)?.cwr ?? .5) - .5) * .35);
        let roll = Math.random() * others.reduce((sum, x) => sum + callW(x), 0);
        const attacker = others.find(x => (roll -= callW(x)) < 0) || others[0], from = ev.length;
        knock(victim, attacker, dist(victim, attacker));
        const waiting = new Set(landing.slice(turn).flat());
        for (const x of alive) if (waiting.has(x.t.id)) {
          x.hold = (x.hold || 0) + ev.length - from; x._posEv = -1;
          const last = holds.findLast(h => h[2] === x.t.id);
          if (last && last[1] === from) last[1] = ev.length; else holds.push([from, ev.length, x.t.id]);
        }
        continue;
      }
      const weakest = here.slice().sort((a, b) => pw(a) - pw(b));
      const victim = Math.random() < .65 ? weakest[0] : R(here);
      const others = here.filter(x => x !== victim);
      const callW = x => pw(x) * x.up.length * (1 + ((c9Team(theme, x.t.logo)?.cwr ?? .5) - .5) * .35);
      let roll = Math.random() * others.reduce((sum, x) => sum + callW(x), 0);
      knock(victim, others.find(x => (roll -= callW(x)) < 0) || others[0], 2);
    }
  }
  // pedido do técnico no meio da queda (refeita a partir do clique): rádio
  const geraPicks = [], geraAreas = [], doneReq = new Set(), geraOrders = {}, geraReceipts = {};
  let geraArea = null;
  const geraEnabled = r.cfg.geraEnabled !== false;
  const directGera = want.geraDirect || want.geraQueue;
  const legacyGera = geraVersion === 1;
  const manualGera = directGera ? Object.entries(want.geraUse || {}).flatMap(([id, orders]) =>
    orders.map((order, index) => ({ ...order, id: Number(id), key: id + ":" + index })))
    .sort((a, b) => a.at - b.at || a.sequence - b.sequence) : [];
  // compra: fica com o jogador que mais ganha com ele (bomber primeiro)
  function buyGera(team) {
    if (!geraEnabled || geraPicks.length >= GERA_STOCK || geraPicks.filter(x => x[1] === team.t.id).length >= GERA_PER_TEAM || !team.up.length || upCoins(team) < GERA_COST) return false;
    const holder = team.up.slice().sort((a, b) => (roleOf(b) === "BOMBER") - (roleOf(a) === "BOMBER") || evaluateWeaponForPlayer(b, GERA, theme) - evaluateWeaponForPlayer(a, GERA, theme))[0];
    const paid = pay(team, GERA_COST);
    if (paid.reduce((total, [, amount]) => total + amount, 0) !== GERA_COST) {
      for (const [nick, amount] of paid) team.pc[nick] += amount;
      return false;
    }
    (team.gera ||= []).push(holder);
    const receipt = [ev.length, team.t.id, holder.n, paid];
    geraPicks.push(receipt);
    return receipt;
  }
  // joga o Gera Raio: bots miram no inimigo mais perto (até maxD % do mapa); o técnico escolhe o ponto (aim), limitado a GERA_THROW do time
  function throwGera(team, maxD, aim) {
    if (!geraEnabled || geraArea?.until > ev.length || !team.gera?.length || !team.up.length) return false;
    const at = posAt(team); let foe = null, fd = Infinity, p;
    if (aim) {
      const dx = aim.x - at.x, dy = aim.y - at.y, d = Math.hypot(dx, dy);
      const k = d > GERA_THROW + (directGera ? 0 : 1) ? GERA_THROW / d : 1;
      p = { x: at.x + dx * k, y: at.y + dy * k };
      for (const x of alive) if (x !== team && x.up.length) { const q = posAt(x), dd = Math.hypot(q.x - p.x, q.y - p.y); if (dd < fd) { fd = dd; foe = x; } }
      if (fd > GERA_R * 2) foe = null; // caiu longe de todo mundo: o feed não cita alvo
    } else {
      for (const x of alive) if (x !== team && x.up.length) { const q = posAt(x), d = Math.hypot(q.x - at.x, q.y - at.y); if (d < fd) { fd = d; foe = x; } }
      if (!foe || fd > maxD) return false;
      p = posAt(foe);
    }
    const owner = team.gera.shift();
    const holder = team.up.includes(owner) ? owner : team.up[0], id = team.t.id;
    const from = ev.length, until = from + (legacyGera ? GERA_LEGACY_LANCES : GERA_LANCES);
    geraArea = { team, holder, x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100, from, until,
      pulses: 0, nextPulseAt: from + GERA_FIRST_PULSE_DELAY, hits: legacyGera ? new Map() : null };
    ev.push({ t: "raio", team: id, p: holder.n, pFictional: holder.fictional, on: foe ? foe.t.id : null });
    geraAreas.push([from, until, geraArea.x, geraArea.y, GERA_R, id, holder.n]);
    return true;
  }
  // Ordens já confirmadas pela versão anterior ainda fazem parte do replay das quedas em andamento.
  function launchManualGera() {
    for (const order of manualGera) {
      if (order.at > ev.length) return;
      const key = "u" + order.key;
      if (geraOrders[order.key] != null || doneReq.has(key)) continue;
      if (want.geraDirect || order.immediate) doneReq.add(key);
      const team = alive.find(team => team.t.id === order.id);
      if (team && throwGera(team, GERA_THROW, order.x != null ? { x: order.x, y: order.y } : null)) {
        geraOrders[order.key] = geraAreas.at(-1)[0];
      }
    }
  }
  function geraThrow() {
    if (!geraEnabled || geraArea?.until > ev.length) return;
    const late = zoneP() >= .75 || alive.length <= 4;
    for (const team of alive.slice()) {
      if (!team.gera?.length || team.t.sid) continue;
      const id = team.t.id, fight = ev.length - (team.lastHit || -99) <= 2 || engPairs.some(e => e[1] >= ev.length - 1 && (e[2] === id || e[3] === id));
      if ((fight || late) && throwGera(team, GERA_RANGE * (fight ? 1 : 1.4))) return;
    }
  }
  // Um pulso afeta quem estiver na área naquele lance, mesmo se o time que lançou já caiu.
  function geraZap() {
    const area = geraArea, tick = ev.length;
    if (!area || tick >= area.until || (!legacyGera && !geraPulseAt(area, tick))) return;
    for (const x of alive.slice()) {
      if (x === area.team || !x.up.length || (legacyGera && ev.length >= area.until)) continue;
      const p = posAt(x), distance = Math.hypot(p.x - area.x, p.y - area.y); if (distance > GERA_R) continue;
      x.lastHit = legacyGera ? ev.length : tick;
      for (const pl of x.up.slice()) {
        let dmg = geraPulseDamage(distance, effectiveArmor(x, pl), geraVersion);
        if (legacyGera) {
          if (ev.length >= area.until) break;
          const hit = area.hits.get(pl) || { n: 0, cap: 1 + Math.floor(Math.random() * 3) };
          area.hits.set(pl, hit); if (hit.n >= hit.cap) continue; hit.n++;
          const center = 1 - distance / GERA_R;
          const middle = 1 - Math.min(1, Math.abs((ev.length - area.from) / GERA_LEGACY_LANCES - .5) * 2);
          dmg = Math.round(GERA_MIN_DAMAGE * (1 + .5 * center + .5 * middle));
        }
        const hp = (x.hp.get(pl) ?? 200) - dmg;
        if (hp <= 0) {
          knock(x, area.team, 0, 0, pl, area.holder, GERA, dmg, dmg);
          x.hp.set(pl, 0);
        } else {
          updateHealth(x, pl, hp);
          creditDamage(area.team, area.holder, dmg);
        }
      }
    }
  }
  function buyRadio(team, phase, pre) {
    const id = team.t.id;
    if (!team.up.length || upCoins(team) < RADIO_COST || radioPicks.filter(x => x[1] === id).length >= RADIO_MAX) return;
    radioPicks.push([ev.length, id, phase, pay(team, RADIO_COST), pre]);
    team.radio = (team.radio || 0) + 1;
  }
  function liveOrders() {
    for (const team of alive) {
      const id = team.t.id;
      (want.gera?.[id] || []).forEach(({ at }, j) => {
        if (at > ev.length || doneReq.has("g" + id + ":" + j)) return; doneReq.add("g" + id + ":" + j);
        const receipt = buyGera(team);
        if (receipt) geraReceipts[id + ":" + j] = receipt;
      });
      if (!directGera) (want.geraUse?.[id] || []).forEach(({ at, x, y }, j) => {
        if (at > ev.length || doneReq.has("u" + id + ":" + j)) return; doneReq.add("u" + id + ":" + j);
        throwGera(team, GERA_RANGE * 1.4, x != null ? { x, y } : null);
      });
      (want.radio?.[id] || []).forEach(({ at, ph, pre }, j) => {
        if (pre || at > ev.length || doneReq.has("a" + id + ":" + j)) return;
        doneReq.add("a" + id + ":" + j);
        buyRadio(team, ph, false);
      });
    }
  }
  // Rotação inteligente anti-gás: só corta a rotação se estiver REALMENTE fora da safe (ou com próximo ponto fundo no gás),
  // e faz uma curva suave por cobertura em vez de sair correndo em linha reta mecânica.
  function rotCheck() {
    const zp = zoneP();
    if (zp < .16) return;
    const zc = zoneAt(zone, zp), R = zoneR();
    for (const team of alive) {
      if (team.rotCut || team.heart) continue;
      const at = posAt(team), da = Math.hypot(at.x - zc.x, at.y - zc.y);
      const rs = rots[team.t.id] || [];
      let badNext = false;
      if (rs.length) {
        const n = rs.length + 1, p = travel(team) * n, i = Math.min(n - 1, Math.floor(p));
        if (i < rs.length) {
          const next = rs[i], dn = Math.hypot(next.x - zc.x, next.y - zc.y);
          badNext = dn > R * .97 && dn > da + 1; // o próximo ponto da rota está no gás: larga a rota antes de entrar nele
        }
      }
      if (!(da > R * .97 || badNext)) continue;
      const tgt = safeSpot(zone, zp, at, styleOf(team.t, theme), team.t.id, map);
      const cdx = tgt.x - at.x, cdy = tgt.y - at.y, cd = Math.hypot(cdx, cdy);
      let mx = null, my = null;
      if (cd > 12) {
        const sgn = (team.t.id % 2 ? 1 : -1), bend = Math.min(7, cd * 0.22);
        let mid = { x: clampPct((at.x + tgt.x) * 0.5 - cdy / cd * bend * sgn), y: clampPct((at.y + tgt.y) * 0.5 + cdx / cd * bend * sgn) };
        const covMid = houseNear(map, mid, 4);
        if (covMid) mid = covMid;
        mid = onLand(map, mid);
        mx = Math.round(mid.x * 100) / 100; my = Math.round(mid.y * 100) / 100;
      }
      team.rotCut = { x: Math.round(at.x * 100) / 100, y: Math.round(at.y * 100) / 100, zp: Math.round(zp * 1000) / 1000, mx, my };
      rotCuts.push([ev.length, team.t.id, team.rotCut.x, team.rotCut.y, team.rotCut.zp, mx, my]);
    }
  }
  // nova rota pedida pelo técnico no meio da queda: sai de onde está, passa no ponto escolhido e segue para a safe
  const rerouted = new Set();
  function applyReroutes() {
    for (const team of alive) {
      for (const order of want.reroute?.[team.t.id] || []) {
        if (order.at > ev.length || rerouted.has(order)) continue;
        rerouted.add(order);
        const at = posAt(team), zp = Math.round(zoneP() * 1000) / 1000;
        team.detour = null; team.cutHold = 0;
        team.rotCut = { x: Math.round(at.x * 100) / 100, y: Math.round(at.y * 100) / 100, zp, mx: order.x, my: order.y };
        team._posEv = -1;
        rotCuts.push([ev.length, team.t.id, team.rotCut.x, team.rotCut.y, zp, order.x, order.y]);
      }
    }
  }
  while (alive.length > 1) {
    applyReroutes();
    for (const team of alive) if (team.falling?.length) { // revividos na loja pousando: agora podem atirar e levar tiro
      const land = team.falling.filter(x => x.at <= ev.length); if (!land.length) continue;
      team.falling = team.falling.filter(x => x.at > ev.length);
      for (const { player } of land) { team.hp.set(player, 200); team.up.push(player); (team.fresh ||= new Map()).set(player, ev.length); }
    }
    const ev0 = ev.length; let engaged = [];
    for (const team of alive) collect(team);
    liveOrders();
    if (directGera) launchManualGera();
    rotCheck();
    for (const team of alive) { lootBarracks(team); lootGrow(team); }
    safeDamage();
    if (alive.length < 2) break;
    geraThrow(); geraZap();
    if (alive.length < 2) break;
    hearts();
    const cost = reviveCost(), reviveOpen = () => zoneP() < 1.2; // loja salva até a safe 6 (na última, só loja dentro da safe)
    const canSave = () => reviveOpen() ? alive.filter(x => !x.heart && upCoins(x) >= cost && x.down.length && x.up.length && (ev.length - (x.lastHit || -99) >= 2) && (ev.length - (x.lastRev || -99) >= 6)) : [];
    const revive = (rescue, store) => {
      rescue.fledOnce = false;
      rescue.lastRev = ev.length;
      const helper = R(rescue.up), paid = pay(rescue, cost, helper); // paga só com a moeda de quem está de pé
      const { player } = rescue.down.pop();
      rescue.hp.set(player, 200);
      (rescue.falling ||= []).push({ player, at: ev.length + REVIVE_FALL }); // cai do céu: só entra na briga quando pousa
      rescue.pc[player.n] = Math.floor((rescue.pc[player.n] || 0) / 2); // revivido volta com metade das moedas
      playerStats(c, rescue.t, helper).revives++;
      roundPlayer(rescue, helper).revives++;
      ev.push({ t: "revive", team: rescue.t.id, helper: helper.n, helperFictional: helper.fictional, player: player.n, playerFictional: player.fictional, store, cost, paid });
    };
    // colado na loja com moedas (antes da Safe 4 e fora de trocação): salva 1 jogador por visita com cooldown realista
    // colado na loja com moedas: salva na hora (um jogador por time por lance; cooldown curto entre um e outro)
    // até a safe 6, com qualquer loja: se o time já está do lado dela, salva (mesmo que a loja esteja no gás)
    for (const x of reviveOpen() ? alive : []) {
      if (x.heart || upCoins(x) < cost || !x.down.length || !x.up.length || ev.length - (x.lastRev || -99) < 2) continue;
      const at = posAt(x); let st = null, sd = Infinity;
      for (const [sx, sy] of stores) { const d = Math.hypot(sx - at.x, sy - at.y); if (d < sd) { sd = d; st = { x: sx, y: sy }; } }
      if (st && sd <= STORE_CLOSE + 3 && Math.random() < STORE_CLOSE_REVIVE) revive(x, st);
    }
    // Loja BR (spec atualizado, sem habilidades): compra Colete/Capacete, Upgrade de Arma ou Gel/Kit sem inflar ev.length / zoneP
    for (const team of alive) {
      if (team.heart || team.down.length || !team.up.length || (ev.length - (team.lastShop || -99) < 8)) continue;
      const st = storeNear(team), at = posAt(team);
      if (!st || Math.hypot(st.x - at.x, st.y - at.y) > STORE_CLOSE) continue;
      const prio = coinPrio(team.t);
      const reserve = prio === "salvar" ? REVIVE_COST_LATE : prio === "recursos" ? 0 : 4;
      const coinsAvail = upCoins(team) - reserve;
      if (!team.t.sid && coinsAvail >= GERA_COST && buyGera(team)) { team.lastShop = ev.length; continue; } // bot compra o Gera Raio se ainda tiver no estoque
      if (coinsAvail >= SHOP_ARMOR_COST && (team.armor < 3 || team.helmet < 3)) {
        pay(team, SHOP_ARMOR_COST);
        team.armor = Math.min(3, (team.armor || 0) + 1);
        team.armorCondition?.clear();
        team.helmet = Math.min(3, (team.helmet || 0) + 1);
        team.lastShop = ev.length;
      } else if (coinsAvail >= SHOP_WEP_COST) {
        const targetPl = team.up.filter(p => canPick(weapons.get(p))).sort((a, b) => (weapons.get(a)?.tier || 1) - (weapons.get(b)?.tier || 1))[0];
        const wl = targetPl && weapons.get(targetPl);
        if (wl && (wl.tier || 1) < 3) {
          pay(team, SHOP_WEP_COST);
          const upObj = upgradePlayerWeapon(targetPl, wl, theme, "store");
          lootPicks.push([ev.length, team.t.id, -2, [[targetPl.n, upObj]]]);
          team.lastShop = ev.length;
        }
      } else if (coinsAvail >= SHOP_KIT_COST && (team.gel || 0) < 3) {
        pay(team, SHOP_KIT_COST);
        team.gel = Math.min(3, (team.gel || 0) + 1);
        team.lastShop = ev.length;
      }
    }
    // mais longe (até STORE_REACH): um time por lance anda até a loja, com chance menor
    // Atualiza desvios táticos (loja para salvar, barracão se tiver moedas; cancela se estiver no gás letal)
    const zcD = zoneAt(zone, zoneP()), zrD = zoneR(), gasHot = zoneP() >= .25;
    for (const team of alive) {
      if (team.detour) {
        const dt = team.detour, d = Math.hypot(posAt(team).x - dt.x, posAt(team).y - dt.y);
        const dtInGas = gasHot && Math.hypot(dt.x - zcD.x, dt.y - zcD.y) > zrD * .98;
        const keep = !dtInGas && ((dt.kind === "store" && team.down.length && upCoins(team) >= cost && d > 1.5)
          || (dt.kind === "heart" && team.down.length && !team.heart && zoneP() < HEART_END && d > 1.5)
          || (dt.kind === "barr" && upCoins(team) >= BARR_COST && d > 2));
        if (!keep || ev.length - dt.from > 6) {
          detours.push([dt.from, ev.length, team.t.id, Math.round(dt.x * 10) / 10, Math.round(dt.y * 10) / 10]);
          team.detour = null;
        }
      }
      if (!team.detour && !team.heart && team.down.length && upCoins(team) >= cost && coinPrio(team.t) !== "recursos") {
        const st = storeNear(team);
        const stDist = st ? Math.hypot(st.x - posAt(team).x, st.y - posAt(team).y) : Infinity;
        if (st && stDist > STORE_CLOSE && stDist <= 9.5 && (!gasHot || Math.hypot(st.x - zcD.x, st.y - zcD.y) <= zrD * .96)) {
          team.detour = { x: st.x, y: st.y, kind: "store", from: ev.length };
        }
      } else if (!team.detour && !team.heart && !team.down.length && upCoins(team) >= BARR_COST + (coinPrio(team.t) === "salvar" ? REVIVE_COST_LATE : 0)) {
        const prio = coinPrio(team.t), maxD = prio === "recursos" ? 9 : 6.5, at = posAt(team);
        const bi = barrSpots.findIndex(([x, y], i) => !barrTaken.has(i) && Math.hypot(x - at.x, y - at.y) <= maxD && (!gasHot || Math.hypot(x - zcD.x, y - zcD.y) <= zrD * .95));
        if (bi >= 0) team.detour = { x: barrSpots[bi][0], y: barrSpots[bi][1], kind: "barr", from: ev.length };
      }
    }
    const far = canSave().filter(x => coinPrio(x.t) !== "recursos"), pref = far.filter(x => x.fled).length ? far.filter(x => x.fled) : far.filter(x => coinPrio(x.t) === "salvar").length ? far.filter(x => coinPrio(x.t) === "salvar") : far, rescue = R(pref); // recursos não anda até a loja; salvar vai primeiro
    const store = rescue && storeNear(rescue);
    if (rescue) rescue.fled = false;
    if (store && Math.random() < (rescue.fledOnce ? 0.52 : coinPrio(rescue.t) === "salvar" ? 0.36 : 0.2)) revive(rescue, store);
    // Escolhe quem derruba quem entre os pares que estão perto (até KILL_RANGE).
    // O time mais fraco ainda tende a cair primeiro, e o mais forte/mais perto tende a atirar.
    const byPower = alive.slice().sort((a, b) => pw(a) - pw(b)), frailty = x => [1, .4][byPower.indexOf(x)] ?? .08;
    const pairs = [];
    const truce = zoneP() < CALL_TRUCE_END;
    for (const v of alive) for (const a of alive) {
      if (a === v) continue;
      const d = dist(v, a);
      if (truce && d > CALL_TRUCE_CLOSE && callMates.get(v.t.id)?.includes(a.t.id)) continue; // saiu da quebra: não é caçado por quem ficou
      pairs.push({ v, a, d });
    }
    const nextEnd = (ph => ph <= 5 ? ph / 5 : ph === 6 ? 1.2 : 1.6)(Math.min(7, safePhase(zoneP()) + 1)), nextC = zoneAt(zone, nextEnd), nextR = SAFE_DIA(nextEnd, zone.d) / 2;
    const ahead = new Set(zoneP() >= .2 && zoneP() < 1.2 ? alive.filter(x => { const p = posAt(x); return Math.hypot(p.x - nextC.x, p.y - nextC.y) <= nextR; }) : []); // jogou adiantado
    const aheadW = p => (ahead.has(p.a) ? 1 + AHEAD_BONUS : 1) * (ahead.has(p.v) ? 1 - AHEAD_BONUS * .7 : 1);
    const gasZc = zoneAt(zone, zoneP()), gasR = zoneR(), inGas = new Set(zoneP() >= .2 ? alive.filter(x => { const p = posAt(x); return Math.hypot(p.x - gasZc.x, p.y - gasZc.y) > gasR; }) : []);
    const cov = new Map(alive.map(x => { const p = posAt(x); return [x, Math.max(coverAt(map, p), houseNear(map, p, 2) ? .5 : 0)]; }));
    const weight = p => p.d > killRange ? 0 : frailty(p.v) * (p.v.heart ? 1.3 : 1) * (1 - COVER * cov.get(p.v)) * pw(p.a) * p.a.up.length * Math.exp(-p.d / FIGHT_RANGE) * STYLE_ATK[styleOf(p.a.t, theme)] * STYLE_EXP[styleOf(p.v.t, theme)] * (inGas.has(p.v) ? GAS_EXP : 1) * (1 + RADIO_BONUS * (p.a.radio || 0)) * aheadW(p) * (hasFresh(p.v) ? FRESH_REV_EXP : 1);
    // dois times muito perto sempre trocam tiro: se houver algum par assim, a próxima derrubada sai dele
    // quem está sozinho pode fugir desta troca (não cai agora) e ganha chance maior de salvar na loja
    // Regra de colisão: quando duas equipes trombam (<= effForceRange), elas param e trocam tiro!
    // Única exceção: time com 1 ou 2 jogadores vivos indo salvar os caídos na loja (com moedas e loja próxima).
    const goingToSave = x => !x.heart && x.up.length <= 2 && x.down.length > 0 && upCoins(x) >= cost && coinPrio(x.t) !== "recursos" && (x.detour?.kind === "store" || !!storeNear(x));
    const fled = new Set(alive.filter(x => goingToSave(x) && Math.random() < (x.up.length === 1 ? .88 : .72)));
    for (const x of alive) x.colliding = false;
    const effForceRange = Math.min(want.nearKills ? killRange : 7.5, Math.max(3.2, zoneR() * .95));
    // Se um time está indo salvar (1-2 vivos), ele pode passar reto sem travar trocação (a menos que todos estejam salvando)
    const rawClose = pairs.filter(p => p.d <= effForceRange);
    if (fled.size && pairs.some(p => !fled.has(p.v) && !fled.has(p.a))) {
      for (let i = pairs.length - 1; i >= 0; i--) if (fled.has(pairs[i].v) || fled.has(pairs[i].a)) pairs.splice(i, 1);
      fled.forEach(x => { x.fled = true; x.fledOnce = true; });
    }
    const close = pairs.filter(p => p.d <= effForceRange);
    const pointBlank = close.filter(p => p.d <= 4.2);
    if (pointBlank.length) {
      // Equipes literalmente coladas (<= 4.2%) têm prioridade absoluta e ignoram o viés 12.5x de frailty!
      const keep = new Set(pointBlank);
      for (let i = pairs.length - 1; i >= 0; i--) if (!keep.has(pairs[i])) pairs.splice(i, 1);
      for (const p of close) { p.v.colliding = true; p.a.colliding = true; }
    } else if (close.length) {
      const keep = new Set(close);
      for (let i = pairs.length - 1; i >= 0; i--) if (!keep.has(pairs[i])) pairs.splice(i, 1);
      for (const p of close) { p.v.colliding = true; p.a.colliding = true; }
    }
    // Em colisão direta (pointBlank/close), dá peso massivo aos pares mais colados para NUNCA ficarem se olhando
    const smartW = p => {
      if (p.d > killRange) return 0;
      const base = pointBlank.length
        ? (p.v.heart ? 1.3 : 1) * (1 - COVER * cov.get(p.v)) * (pw(p.a) / Math.max(20, pw(p.v))) * p.a.up.length * Math.exp(-p.d / 1.4) * STYLE_ATK[styleOf(p.a.t, theme)] * STYLE_EXP[styleOf(p.v.t, theme)] * (inGas.has(p.v) ? GAS_EXP : 1) * (1 + RADIO_BONUS * (p.a.radio || 0)) * aheadW(p) * (hasFresh(p.v) ? FRESH_REV_EXP : 1)
        : weight(p) * (close.length ? Math.exp(-p.d / 1.6) * 8 : 1);
      if (!base) return 0;
      const finishW = p.v.up.length === 1 ? 5.5 : p.v.up.length === 2 ? 3.2 : p.v.up.length === 3 ? 1.7 : 1;
      const outNum = !close.length && p.a.up.length <= 2 && p.v.up.length >= 4 ? 0.45 : 1;
      return base * finishW * outNum;
    };
    const pickPair = list => {
      const tot = list.reduce((sum, p) => sum + smartW(p), 0);
      if (tot <= 0) return null;
      let roll = Math.random() * tot;
      return list.find(p => (roll -= smartW(p)) < 0) || list[0];
    };
    let pick = pickPair(pairs);
    if (!pick) {
      if (alive.some(x => travel(x) < 1) || ev.length < expected * 2.2) { ev.push({ t: "move" }); continue; } // ninguém perto: os times andam (sem tiro de longe); a safe fecha e junta todo mundo
      const near = pairs.reduce((m, p) => p.d < m.d ? p : m); pick = pw(near.v) <= pw(near.a) ? near : { v: near.a, a: near.v, d: near.d };
    }
    const resolveFight = fp => {
      if (!fp || !fp.a.up.length || !fp.v.up.length || alive.length < 2) return;
      const vCov = cov.get(fp.v), aCov = cov.get(fp.a);
      const atk = fp.a, def = fp.v, curCov = vCov;
      const shooter = pickShooter(atk, fp.d, curCov);
      if (!weapons.has(shooter)) weapons.set(shooter, loadout(shooter, theme, atk.loot));
      const weapon = killWeapon(shooter, weapons.get(shooter), fp.d, curCov);
      const target = peekVictim(def, fp.d, curCov);
      const shot1 = Math.round(fireDamage(weapon, fp.d, curCov, shooter, def, target) * (fp.d <= effForceRange ? 1.18 : 1));
      if (def.gel > 0 && weaponSlotOf(weapon) !== "throw") def.gel--;
      const prevHp = def.hp.get(target) ?? 200;
      const targetHp = prevHp - shot1;
      let totalDmg = shot1;
      def.lastHit = ev.length;
      if (targetHp <= 0) {
        knock(def, atk, fp.d, curCov, target, shooter, weapon, totalDmg, shot1);
      } else if (fp.d <= effForceRange || Math.random() < 0.72) {
        const counterChance = Math.min(0.42, 0.14 + (def.armor || 0) * 0.05 + (curCov || 0) * 0.3) * (pw(def) / Math.max(1, pw(atk)));
        if (def.up.length > 0 && Math.random() < counterChance) {
          const revShooter = pickShooter(def, fp.d, aCov);
          if (!weapons.has(revShooter)) weapons.set(revShooter, loadout(revShooter, theme, def.loot));
          const revWeapon = killWeapon(revShooter, weapons.get(revShooter), fp.d, aCov);
          const revShot1 = fireDamage(revWeapon, fp.d, aCov, revShooter, atk, shooter);
          const revDmg = Math.max(atk.hp?.get(shooter) ?? 200, Math.round(revShot1 * 1.45));
          const remainingHp = Math.max(15, targetHp);
          updateHealth(def, target, remainingHp);
          creditDamage(atk, shooter, Math.max(0, prevHp - remainingHp));
          atk.lastHit = ev.length;
          knock(atk, def, fp.d, aCov, shooter, revShooter, revWeapon, revDmg, Math.min(revDmg, revShot1));
        } else {
          const shot2 = fireDamage(weapon, fp.d, curCov, shooter, def, target);
          totalDmg += Math.max(targetHp, shot2);
          knock(def, atk, fp.d, curCov, target, shooter, weapon, totalDmg, shot1);
        }
      } else {
        updateHealth(def, target, targetHp);
        creditDamage(atk, shooter, shot1);
        ev.push({ t: "move" });
      }
    };
    resolveFight(pick);
    // Se outro par distinto tambem estiver colado (<= 4.2%) no mesmo instante, resolve a segunda troca na hora sem ficar esperando fila!
    if (pointBlank.length > 2 && alive.length > 1) {
      const otherPB = pointBlank.filter(p => p.a !== pick.a && p.a !== pick.v && p.v !== pick.a && p.v !== pick.v && p.a.up.length && p.v.up.length);
      const pick2 = pickPair(otherPB);
      if (pick2 && (!want.nearKills || dist(pick2.v, pick2.a) <= killRange)) resolveFight(pick2);
    }
    // Todos os pares que trombaram (exceto quem está indo salvar 1/2 na loja) PARAM e trocam tiro (hold + engPairs)
    if (close.length) engaged = close.filter(p => !fled.has(p.v) && !fled.has(p.a));
    else if (pick.d <= effForceRange && !fled.has(pick.v) && !fled.has(pick.a)) engaged = [pick];
    if (engaged.length && ev.length > ev0) {
      const ts = new Set();
      for (const p of engaged) {
        ts.add(p.v); ts.add(p.a);
        const lo = Math.min(p.v.t.id, p.a.t.id), hi = Math.max(p.v.t.id, p.a.t.id);
        const last = engPairs.findLast(e => e[2] === lo && e[3] === hi);
        if (last && last[1] === ev0) last[1] = ev.length; else engPairs.push([ev0, ev.length, lo, hi]);
      }
      const zc = zoneAt(zone, zoneP()), inSafe = x => zoneP() < .2 || Math.hypot(posAt(x).x - zc.x, posAt(x).y - zc.y) <= zoneR();
      const maxHold = Math.min(12, Math.round(expected * 0.18));
      for (const x of ts) {
        if (x.heart || fled.has(x)) continue;
        // Quando tromba, segura SEMPRE (inclusive durante rotação ou fora da safe até Safe 4; só solta no gás letal da Safe 5+)
        if (!inSafe(x) && zoneP() >= .72) continue;
        const step = ev.length - ev0;
        if (step <= 0) continue;
        if (x.rotCut) {
          if ((x.cutHold || 0) >= 6) continue;
          x.cutHold = (x.cutHold || 0) + step;
        } else {
          if ((x.hold || 0) >= maxHold) continue;
          x.hold = (x.hold || 0) + step;
        }
        const h = holds.findLast(h => h[2] === x.t.id);
        if (h && h[1] === ev0) h[1] = ev0 + step; else holds.push([ev0, ev0 + step, x.t.id]);
      }
    }
    for (const x of alive) { // arma achada pelo caminho
      if (x.heart || !x.up.length || travel(x) >= 1 || engaged.some(q => q.a === x || q.v === x) || Math.random() >= MAP_FIND) continue;
      const given = chooseFromBackpack({ up: x.up, down: [] }, rollBagWeapons().slice(0, 1), weapons, theme);
      if (given.length) lootPicks.push([ev.length, x.t.id, -3, given]);
    }
    // no gás o time anda mais devagar (GAS_SLOW do lance parado): fica igual no mapa porque vira um "hold" curto
    if (GAS_SLOW && zoneP() >= .2 && ev.length > ev0) {
      const zc = zoneAt(zone, zoneP()), zr = zoneR();
      for (const x of alive) {
        if (x.heart || !x.up.length || engaged.some(q => q.a === x || q.v === x)) continue; // trocando tiro já está parado
        const p = posAt(x); if (Math.hypot(p.x - zc.x, p.y - zc.y) <= zr) continue;
        const lag = (ev.length - ev0) * GAS_SLOW;
        if (x.rotCut) x.cutHold = (x.cutHold || 0) + lag; else x.hold = (x.hold || 0) + lag;
        holds.push([ev.length - lag - 1e-6, ev.length - 1e-6, x.t.id]); // termina um tiquinho antes para não emendar com a parada de briga do próximo lance
      }
    }
    // Time que largou a briga e ficou no gás corre para a safe: não deixa o hold acumulado matá-lo sozinho no gás.
    if (zoneP() >= .35 && ev.length > ev0) {
      const inFight = new Set();
      for (const q of engaged) { inFight.add(q.a); inFight.add(q.v); }
      const zc = zoneAt(zone, zoneP()), zr = zoneR(), step = ev.length - ev0;
      for (const x of alive) {
        if (x.heart || !x.up.length || inFight.has(x) || fled.has(x)) continue;
        const p = posAt(x);
        if (Math.hypot(p.x - zc.x, p.y - zc.y) <= zr) continue; // já está dentro da safe
        // sem briga e fora da safe: devolve o hold acumulado para acelerar a entrada (sprint para dentro)
        if (x.rotCut) x.cutHold = Math.max(0, (x.cutHold || 0) - step);
        else x.hold = Math.max(0, (x.hold || 0) - step);
      }
    }
  }
  // O Booyah espera o raio já lançado. Esse trecho avança só o relógio e o dano do raio.
  while (geraArea?.until > ev.length) {
    const tick = ev.length;
    geraZap();
    if (ev.length === tick) ev.push({ t: "move" });
  }
  for (const team of alive) if (team.detour) detours.push([team.detour.from, ev.length, team.t.id, Math.round(team.detour.x * 10) / 10, Math.round(team.detour.y * 10) / 10]);
  const winner = alive[0]?.t.id ?? null;
  if (winner != null) pl[winner] = 1;
  const st = c.S[c.si], rushNow = rushOn(c, st), rushPts = rushTarget(r, c), rushN = c.fmt == "cr" ? n : c.S.slice(0, c.si + 1).filter(x => x.rush).length;
  // Em salas do EWC retomadas de uma versão anterior, os pontos já conquistados também valem.
  const leader = c.T[winner];
  const rush = rushNow && winner != null && (leader.act > 0 || (r.cfg?.theme === "ewc" && leader.p >= rushPts));
  r.teams.forEach(t => { const x = c.T[t.id], pp = PTS[pl[t.id] - 1] || 0; x.place += pp; x.p += pp + kills[t.id]; x.k += kills[t.id]; if (t.id === winner) x.w++; if (c.cls === "ewc" || c.tieLastPlace) x.lastPlace = pl[t.id]; });
  if (winner != null) ev.push({ t: "b", team: winner, points:PTS[0] });
  if (rushNow || c.S[c.si + 1]?.rush) { // na véspera do Champion Rush (FFWS BR) quem já passou dos pontos entra habilitado
    if (rush) { c.win = winner; ev.push({ t: "w", team: winner, q: n }); }
    else {
      r.teams.forEach(t => { const x = c.T[t.id]; if (!x.act && x.p >= rushPts) { x.act = n; ev.push({ t: "a", team: t.id, q: n, pts: x.p }); } });
      if (rushNow && (c.rushLimit ? rushN >= c.rushLimit : rushN >= 60 && c.cls !== "ewc" && !c.unlimitedRush)) c.win = brRank(c)[0];
    }
    if (rushNow && c.win == null && c.si + 1 >= c.S.length) { const l = c.S[c.S.length - 1]; c.S.push({ ...l, n: l.n.replace(/\d+$/, m => +m + 1) }); }
  }
  const stats = r.teams.map(({ id }) => {
    const rank = pl[id], placement = PTS[rank - 1] || 0;
    return { id, rank, placement, kills: kills[id], damage: damage[id], revives: ev.filter(e => e.t === "revive" && e.team === id).length, points: placement + kills[id] };
  }).sort((a, b) => a.rank - b.rank);
  ev.forEach(e => { if (e.t === "out") e.kills = kills[e.team]; }); // abate ainda conta depois de sair (quando o time derrubado é eliminado)
  return { ev, healthTicks, stats, players: [...roundPlayers.values()], leaderChanges, winner, map, exp: expected, drops, rots, zone, stores, loot, lootUps, initWeapons, ground: lootSpots, lootWeaponStats: lootWeaponStatsFor(lootSpots, theme), lootPicks, coins: coinSpots, pickups, barr: barrSpots, barrPicks, hearts: heartSpots, holds, engPairs, detours, radioPicks, geraPicks, geraAreas, geraOrders, geraReceipts, rotCuts };
}
function roundLeaderResults(players = []) {
  const byName = (a, b) => a.n.localeCompare(b.n) || a.team - b.team;
  const mvp = [...players].sort((a, b) => b.kills - a.kills || (b.revives || 0) - (a.revives || 0) || byName(a, b))[0];
  const damage = [...players].sort((a, b) => b.damage - a.damage || b.kills - a.kills || byName(a, b))[0];
  const result = [];
  if (mvp?.kills > 0) result.push({ stat: "mvp", team: mvp.team, n: mvp.n, fictional: mvp.fictional, value: mvp.kills });
  if (damage?.damage > 0) result.push({ stat: "damage", team: damage.team, n: damage.n, fictional: damage.fictional, value: damage.damage });
  return result;
}
function champion(r) { const c = r.ch; if (c.mode == "br") return c.win ?? brRank(c)[0]; const l = c.S[c.S.length - 1].gs; return c.fmt == "liga" ? rank(c, c.gr[0])[0] : c.W[l[l.length - 1].id]; }
function roundHighlights(events) {
  return events.filter(event => event.t !== "move").filter((event, index, events) => event.t !== "k" ||
    (events[index + 1]?.t === "out" && events[index + 1].place === 2));
}
function roundSummary({ n, day, winner, stats, players, ev }, highlights = false) {
  return { n, day, winner, stats, ...(!highlights && players ? { players } : {}), ev: highlights ? roundHighlights(ev) : ev.filter(event => event.t !== "move") };
}
function awardNextAuctionBonus(r) {
  if (r.rz) return;
  const c = r.ch;
  const winner = champion(r);
  let order;
  if (c.mode === "br") {
    order = [winner, ...brRank(c).filter(id => id !== winner)];
  } else if (c.fmt === "liga") {
    order = rank(c, c.gr[0]);
  } else {
    const finalists = c.S.at(-1).gs.at(-1);
    const orderByProgress = [...c.S].reverse().flatMap(stage =>
      [...stage.gs].reverse().flatMap(series => [c.W[series.id], c.L[series.id]]));
    order = [...new Set([winner, c.L[finalists.id], ...orderByProgress])];
  }
  const eligible = order.filter(Number.isInteger)
    .map(id => r.members.find(m => !m.spectator && m.tid === id))
    .filter(Boolean);
  [10, 5, 3].forEach((bonus, index) => {
    if (eligible[index]) eligible[index].nextBudgetBonus = bonus;
  });
}
function weekStart(at = Date.now()) {
  const date = new Date(brDay(at) + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}
// Rankings por período. Cada um guarda {week: id do período, players, coaches} ("week" por compatibilidade).
const RANK_PERIODS = {
  day: { field: "dailyRanking", id: at => brDay(at) },
  week: { field: "weeklyRanking", id: at => weekStart(at) },
  month: { field: "monthlyRanking", id: at => brDay(at).slice(0, 7) },
};
const periodStore = (period, at = Date.now()) => {
  const p = RANK_PERIODS[period], id = p.id(at), stored = site[p.field];
  return stored?.week === id ? stored : {};
};
// Quando o período termina (meia-noite de Brasília = 03:00 UTC)
function periodEnd(period, id) {
  if (period === "month") { const [y, m] = id.split("-").map(Number); return Date.UTC(y, m, 1, 3); }
  return Date.parse(id + "T03:00:00Z") + (period === "day" ? 1 : 7) * 86400000;
}
function recordResults(r,prior,result,cs=[]){
  if (r.rz) return; // partida resenha não conta para nada
  const c=r.ch,table={...(site.playerRanking||{})}, coaches={...(site.coachRanking||{})};
  const at = Date.now(), week = weekStart(at), theme0 = r.cfg.theme;
  const periods = Object.entries(RANK_PERIODS).map(([name, p]) => {
    const prev = periodStore(name, at);
    return { field: p.field, id: p.id(at), players: { ...prev.players }, coaches: { ...prev.coaches } };
  });
  const mk = c.mode === "br" ? "br" : "4v4";
  const winner=c.si>=c.S.length?champion(r):null;
  const booyah=result.winner === undefined ? result.stats?.find(row => row.rank === 1)?.id : result.winner;
  const dropScores = new Map(c.mode === "br" ? (result.stats || []).map(row => [row.id, row]) : []);
  for(const team of r.teams)for(const [index,p] of team.p.entries()){
    if(p.fictional)continue;
    const key=JSON.stringify([r.cfg.theme,p.team,p.n]),id=team.id+":"+p.id;
    const row={...(table[key]||{name:p.n,club:p.team,theme:r.cfg.theme,kills:0,booyahs:0,titles:0})};
    const gainP=(c.mvp.get(id)?.kills||0)-(prior.get(id)||0), byMode=careerModes(row), pm={...(byMode[mk]||{kills:0,booyahs:0,titles:0})};
    const booyahs = Number(team.id===booyah&&index<4), titles = Number(team.id===winner);
    row.kills+=gainP;pm.kills+=gainP;
    row.booyahs+=booyahs;pm.booyahs+=booyahs;
    row.titles+=titles;pm.titles+=titles;
    row.byMode={...byMode,[mk]:pm};
    table[key]=row;
    for (const pd of periods) pd.players[key] = addRankTotals(pd.players[key], { name: p.n, club: p.team, theme: theme0 }, gainP, booyahs, titles);
  }
  r.ovrProgress ||= Object.create(null);
  const rec = {...site.records, byTheme: {...site.records?.byTheme}}, profileBests = {...site.profileBests};
  const themeRecords = {...rec.byTheme[theme0]};
  rec.byTheme[theme0] = themeRecords;
  function markResult(globalKey, personalKey, v, data, member) {
    const mark = {v, ...data, theme: theme0, at};
    if (member && v > (rec[globalKey]?.v || 0)) rec[globalKey] = mark;
    if (member && v > (themeRecords[globalKey]?.v || 0)) themeRecords[globalKey] = mark;
    if (data.name) rememberBest(profileBests, profileKey("p", data.name, theme0, data.club), personalKey, mark);
    if (member) rememberBest(profileBests, profileKey("c", member.name), personalKey, mark);
  }
  for (const team of r.teams) {
    const member=r.members.find(m=>m.tid===team.id&&!m.spectator);
    let kills=0;
    for(const p of team.p){
      const id=team.id+":"+p.id, gain=(c.mvp.get(id)?.kills||0)-(prior.get(id)||0);
      kills+=gain;
      if(c.mode==="br")megaXp(p,gain+(team.id===booyah?2:0));
      if(!p.fictional&&c.mode==="br")markResult("playerKills","playerDrop",gain,{mode:"br",name:p.n,club:p.team,coach:member?.name,team:team.name},member);
      if(!p.fictional&&gain>=3){
        const key=JSON.stringify([r.cfg.theme,p.team,p.n]);
        r.ovrProgress[key]=Math.min(5,(r.ovrProgress[key]||0)+1);
        if (p.r < MAX_OVR) p.r++;
      }
    }
    if (c.mode === "br") for (const st of [team.c, team.a]) megaXp(st, Math.floor(kills / 4) + (team.id === booyah ? 2 : 0));
    if (member && c.mode === "br") {
      const info = { mode: "br", coach: member.name, team: team.name };
      markResult("teamKills", "teamDrop", kills, info, member);
      const score = dropScores.get(team.id);
      if (Number.isInteger(score?.points) && score.points > 0) {
        markResult("teamPoints", "teamPointsDrop", score.points, { ...info, map: result.map }, member);
      }
    }
    // 4v4: recordes por partida (cada mapa da série), contando os abates dos rounds dela (a safe não dá abate)
    for(const x of cs)[x.a,x.b].forEach((id,side)=>{if(id!==team.id)return;for(const g of x.games){const k=[0,0,0,0];for(const rd of g.rounds)for(const kl of rd.kills)if(!kl.z&&kl.ks===side&&k[kl.k]!=null)k[kl.k]++;
      (g.lineup?.[side] || team.p.slice(0,4)).forEach((p,i)=>{if(!p.fictional)markResult("csPlayerKills","playerMatch",k[i],{mode:"4v4",name:p.n,club:p.team,coach:member?.name,team:team.name,map:g.map},member)});
      if(member)markResult("csTeamKills","teamMatch",k[0]+k[1]+k[2]+k[3],{mode:"4v4",coach:member.name,team:team.name,map:g.map},member)}});
    if(!member)continue;
    const name=member.name;
    const login=futuryAuth.identity(site,member.ftToken)?.nick||null;
    const key=login?JSON.stringify(["ft:"+login.normalize("NFC").toLowerCase()]):JSON.stringify([name.toLowerCase()]);
    if(login&&!coaches[key]){ // primeira vez pela conta: junta o que estava salvo com o nome atual e com o login
      for(const old of new Set([name,login].map(n=>JSON.stringify([n.toLowerCase()]))))if(coaches[old]){coaches[key]=mergeCoachRows(coaches[key],coaches[old]);delete coaches[old];}
    }
    const row={...(coaches[key]||{name,kills:0,booyahs:0,titles:0})};row.name=name;if(login)row.login=login;
    const byMode=careerModes(row);
    const theme = r.cfg.theme;
    const brTotals = coachThemeMode(row, theme, "br", byMode), csTotals = coachThemeMode(row, theme, "4v4", byMode);
    if(memberBadge(member))row.futury=true;
    row.kills+=kills;row.booyahs+=Number(team.id===booyah);row.titles+=Number(team.id===winner);
    const part={...(row.byTheme?.[theme]||{kills:0,booyahs:0,titles:0})};
    part.kills+=kills;part.booyahs+=Number(team.id===booyah);part.titles+=Number(team.id===winner);
    part.byMode = { br: brTotals, "4v4": csTotals,
      [mk]: addRankTotals(mk === "br" ? brTotals : csTotals, {}, kills, Number(team.id===booyah), Number(team.id===winner)) };
    row.byTheme={...(row.byTheme||{}),[theme]:part};
    const pm={...(byMode[mk]||{kills:0,booyahs:0,titles:0})};pm.kills+=kills;pm.booyahs+=Number(team.id===booyah);pm.titles+=Number(team.id===winner);
    row.byMode={...byMode,[mk]:pm};row.ffcmModeFixed=true;coaches[key]=row;
    const booyahs = Number(team.id===booyah), titles = Number(team.id===winner);
    for (const {coaches: weeklyCoaches} of periods) {
    if(login)for(const old of new Set([name,login].map(n=>JSON.stringify([n.toLowerCase()]))))if(old!==key&&weeklyCoaches[old]){weeklyCoaches[key]=mergeCoachRows(weeklyCoaches[key],weeklyCoaches[old]);delete weeklyCoaches[old];}
    const weekly = addRankTotals(weeklyCoaches[key], { name, ...(login ? { login } : {}) }, kills, booyahs, titles);weekly.name = name;
    weekly.byTheme = { ...weekly.byTheme, [theme]: addRankTotals(weekly.byTheme?.[theme], {}, kills, booyahs, titles) };
    weeklyCoaches[key] = weekly;
    }
  }
  saveSite({...site,playerRanking:table,coachRanking:coaches,records:rec,profileBests,
    ...Object.fromEntries(periods.map(pd => [pd.field, { week: pd.id, players: pd.players, coaches: pd.coaches }]))});

}
function addRankTotals(previous = {}, identity, kills, booyahs, titles) {
  return { ...previous, ...identity, kills: (previous.kills || 0) + kills,
    booyahs: (previous.booyahs || 0) + booyahs, titles: (previous.titles || 0) + titles };
}
function coachThemeMode(row, theme, mode, byMode = careerModes(row)) {
  const themeTotal = row.byTheme?.[theme];
  if (isFFCM(theme)) return mode === "4v4" ? { kills: themeTotal?.kills, booyahs: themeTotal?.booyahs, titles: themeTotal?.titles } : {};
  if (themeTotal?.byMode?.[mode]) return themeTotal.byMode[mode];
  // No histórico antigo, só atribui totais quando o cruzamento é determinável.
  return Object.fromEntries(["kills", "booyahs", "titles"].map(metric => {
    const total = row[metric] || 0, inTheme = themeTotal?.[metric] || 0, inMode = byMode[mode]?.[metric] || 0;
    return [metric, inTheme === total ? inMode : inMode === total ? inTheme : 0];
  }));
}
app.get("/api/futury",(req,res)=>{
  const roster=DATA.laff;
  const select=(cards,k)=>cards.filter(p=>p.team==="FUTURY").map(p=>({...p,k,role:p.role||(k==="c"?"COACH":"ANALISTA")}));
  res.set("Cache-Control","public, max-age=60").json({players:select(roster.players,"p"),staff:[...select(roster.coaches,"c"),...select(roster.analysts,"a")],stats:Object.values(site.coachRanking||{}).filter(p=>p.futury)});
});
// Só jogadores que ainda estão nos elencos (quem saiu dos dados some do ranking, mas o histórico fica salvo)
const inRoster=p=>DATA[p.theme]?.players.some(x=>x.n===p.name&&x.team===p.club);
function publicRanking(req, res, build) {
  let cached = publicRankingCache.get(req.path);
  if (!cached) {
    cached = { body: Buffer.from(JSON.stringify(build())) };
    publicRankingCache.set(req.path, cached);
  }
  res.type("json").set("Cache-Control", "public, no-cache");
  return responseBody(req, res, cached);
}
const rankedByMode = ({ffcmModeFixed, ...row}) => ({ ...row, byMode: careerModes({ ...row, ffcmModeFixed }) });
app.get("/api/player-ranking",(req,res)=>publicRanking(req,res,()=>Object.values(site.playerRanking||{}).filter(inRoster).map(rankedByMode)));
// Selo FUTURY no ranking segue a conta (pelo nick), não só quem estava logado quando a partida acabou.
const ftNickBadge=name=>{const k=String(name||"").normalize("NFC").toLowerCase(),all={...Object.fromEntries(futuryMembers.map(m=>[m.nick.normalize("NFC").toLowerCase(),m])),...(site.futuryAccounts||{})},a=all[k]||Object.values(all).find(x=>x.display&&x.display.normalize("NFC").toLowerCase()===k);return !!a&&!a.custom&&a.badge!==false}; // selo FT só de quem tem (pedroW não: ele usa os selos de CEO e dos times)
// Selos da conta no ranking (CEO, função especial, times), iguais aos da sala; procura a conta pelo nick
const ftAccountByNick=name=>{const k=String(name||"").normalize("NFC").toLowerCase(),all={...Object.fromEntries(futuryMembers.map(m=>[m.nick.normalize("NFC").toLowerCase(),m])),...(site.futuryAccounts||{})};return all[k]||Object.values(all).find(x=>x.display&&x.display.normalize("NFC").toLowerCase()===k)||null};
const rankBadges=name=>{const a=ftAccountByNick(name);if(!a?.nick)return null;const badges=accountBadges(a);return badges.ownerRole||badges.special||badges.profileTeams.length||badges.supportPlan?badges:null};
const rankMetrics = ["kills", "booyahs", "titles"];
const rankPageSize = 50;
app.get("/api/support/news", (req, res) => {
  res.set("Cache-Control", "private, no-store");
  const auth = /^Bearer ([a-f0-9]{64})$/.exec(req.get("Authorization") || "");
  const plan = auth && activeSupportPlan(futuryAuth.identity(site, auth[1]));
  if (!plan) return res.sendStatus(403);
  const news = [];
  for (const item of Array.isArray(site.supportNews) ? site.supportNews : []) {
    if ((!item.plan || item.plan === plan) && typeof item.title === "string" && typeof item.body === "string") {
      news.push({ title: item.title, body: item.body });
    }
  }
  return res.json({ news });
});
app.get("/api/ranking", (req, res) => {
  const { group = "coach", sort = "kills", theme = "", page: requested = "1", period = "week" } = req.query;
  if (!["coach", "player"].includes(group) || !rankMetrics.includes(sort) ||
      typeof period !== "string" || !Object.hasOwn(RANK_PERIODS, period) ||
      typeof theme !== "string" || (theme && !Object.hasOwn(THEMES, theme)) ||
      typeof requested !== "string" || !/^\d{1,6}$/.test(requested) || Number(requested) < 1) return res.sendStatus(400);

  const at = Date.now(), week = RANK_PERIODS[period].id(at);
  const current = periodStore(period, at);
  const orderKey = [period, week, group, sort, theme].join(":");
  let ordered = rankOrderCache.get(orderKey);
  if (!ordered) {
    const source = Object.values((group === "coach" ? current.coaches : current.players) || {});
    const rows = group === "player" ? source.filter(row => (!theme || row.theme === theme) && inRoster(row))
      : theme ? source.filter(row => row.byTheme?.[theme]).map(row => ({ ...row, ...row.byTheme[theme] })) : source;
    const difference = (a, b, key) => (b[key] || 0) - (a[key] || 0);
    const totalsDifference = (a, b) => rankMetrics.reduce((result, key) => result || difference(a, b, key), 0);
    let pos = 0;
    const entries = rows.filter(row => row[sort] > 0).sort((a, b) => difference(a, b, sort) || totalsDifference(a, b) || a.name.localeCompare(b.name, "pt-BR"));
    ordered = entries.map((row, index) => {
      if (!index || totalsDifference(entries[index - 1], row)) pos = index + 1;
      return { row, pos };
    });
    rankOrderCache.set(orderKey, ordered);
  }

  const pages = Math.max(1, Math.ceil(ordered.length / rankPageSize));
  const page = Math.min(pages, Number(requested)), offset = (page - 1) * rankPageSize;
  const pageKey = "/api/ranking:" + orderKey + ":" + page;
  let cached = publicRankingCache.get(pageKey);
  if (!cached) {
    const rows = ordered.slice(offset, offset + rankPageSize).map(({row, pos}) => ({
      pos, name: row.name, kills: row.kills || 0, booyahs: row.booyahs || 0, titles: row.titles || 0,
      ...(group === "player" ? { theme: row.theme, club: row.club }
        : { futury: ftNickBadge(row.name) || undefined, badges: rankBadges(row.name) || undefined })
    }));
    cached = { body: Buffer.from(JSON.stringify({ rows, page, pages, week, period })) };
    if (publicRankingCache.size >= 96) publicRankingCache.delete(publicRankingCache.keys().next().value);
    publicRankingCache.set(pageKey, cached);
  }
  // O cache do ranking é curto. Perto da virada, expira junto com a semana em Brasília.
  const remaining = Math.floor((periodEnd(period, week) - at) / 1000);
  const maxAge = Math.max(0, Math.min(30, remaining));
  res.type("json").set("Cache-Control", `public, max-age=${Math.min(15, maxAge)}, s-maxage=${maxAge}`);
  return responseBody(req, res, cached);
});
// recordes do site: os de queda/leilão ficam guardados; os de carreira saem dos rankings
app.get("/api/records", (req, res) => {
  const { theme = "" } = req.query;
  if (typeof theme !== "string" || (theme && !Object.hasOwn(THEMES, theme))) return res.sendStatus(400);
  const top = (rows, metric) => {
    let winner = null;
    for (const row of rows) if (row[metric] > (winner?.[metric] || 0)) winner = row;
    return winner ? { v: winner[metric], name: winner.name, club: winner.club, theme: winner.theme } : null;
  };
  const inChampionship = row => (!theme || row.theme === theme) && inRoster(row);
  const coaches = Object.values(site.coachRanking || {}).map(rankedByMode);
  const players = Object.values(site.playerRanking || {}).filter(inChampionship).map(rankedByMode);
  const picks = Object.values(site.playerPicks || {}).filter(inChampionship);
  const { byTheme, ...saved } = site.records || {};
  const { topBids, ...events } = theme ? byTheme?.[theme] || {} : saved;
  const milestones = (co, pl) => ({
    coachTitles: top(co, "titles"), coachKills: top(co, "kills"),
    coachBooyahs: top(co, "booyahs"), playerTotal: top(pl, "kills")
  });
  const namesAndModeTotals = (row, stats) => ({ name:row.name, club:row.club, theme:row.theme, ...stats });
  const modes = Object.fromEntries(["br", "4v4"].map(mode => [
    mode, {
      topBid: (theme ? topBids?.[mode] : saved.byMode?.[mode]?.topBid) || null,
      ...milestones(
        coaches.map(row => namesAndModeTotals(row, theme ? coachThemeMode(row, theme, mode, row.byMode) : row.byMode[mode])),
        players.map(row => namesAndModeTotals(row, row.byMode[mode]))
      )
    }
  ]));
  return res.set("Cache-Control", "no-store").json({
    ...events,
    ...milestones(theme ? coaches.map(row => namesAndModeTotals(row, row.byTheme?.[theme])) : coaches, players),
    mostPicked: top(picks, "picks"), modes
  });
});
// soma duas linhas de desempenho de técnico (usada quando o desempenho passa a ser da conta)
function mergeCoachRows(a, b) {
  if (!a) return { ...b };
  const add = (x = {}, y = {}) => ({ ...x, ...y, kills: (x.kills || 0) + (y.kills || 0), booyahs: (x.booyahs || 0) + (y.booyahs || 0), titles: (x.titles || 0) + (y.titles || 0) });
  const out = add(a, b), modes = {}, themes = {};
  for (const m of new Set([...Object.keys(a.byMode || {}), ...Object.keys(b.byMode || {})])) modes[m] = add(a.byMode?.[m], b.byMode?.[m]);
  for (const t of new Set([...Object.keys(a.byTheme || {}), ...Object.keys(b.byTheme || {})])) {
    const x = a.byTheme?.[t], y = b.byTheme?.[t];
    themes[t] = x && y ? { ...add(x, y), byMode: Object.fromEntries([...new Set([...Object.keys(x.byMode || {}), ...Object.keys(y.byMode || {})])].map(m => [m, add(x.byMode?.[m], y.byMode?.[m])])) } : { ...(x || y) };
  }
  return { ...out, byMode: modes, byTheme: themes, name: a.name || b.name };
}
app.get("/api/coach-ranking",(req,res)=>publicRanking(req,res,()=>Object.values(site.coachRanking||{}).map(rankedByMode).map(p=>({...p,futury:ftNickBadge(p.name),badges:rankBadges(p.name)}))));
// perfil de uma pessoa: carta do elenco + carreira (abates/booyahs/títulos) + vezes escolhido + recordes que ela detém
app.get("/api/person", (req, res) => {
  res.set("Cache-Control", "no-store");
  const query = String(req.query.theme || ""), club = String(req.query.club || "");
  const k = String(req.query.k || "p"), name = String(req.query.name || "").trim();
  if (!["p", "c", "a"].includes(k) || !name || name.length > 100) return res.status(404).json({error:"person"});
  if (Object.hasOwn(THEMES, query) && THEMES[query].locked) return res.status(404).json({error:"person"});
  const themes = Object.hasOwn(DATA, query) ? [query] : Object.keys(DATA).filter(id => !THEMES[id].locked);
  const coachRows = Object.values(site.coachRanking || {});
  const allPlayerRows = Object.values(site.playerRanking || {});
  const picks = Object.values(site.playerPicks || {});
  const sameNick = row => row.name.normalize("NFC").toLowerCase() === name.normalize("NFC").toLowerCase();
  const pool = {p:"players", c:"coaches", a:"analysts"}[k];
  const login = String(req.query.login || "").trim().normalize("NFC").toLowerCase();
  const coach = k === "c" && !club ? (login && coachRows.find(row => String(row.login || "").normalize("NFC").toLowerCase() === login)) || coachRows.find(sameNick) || (login && coachRows.find(row => row.name.normalize("NFC").toLowerCase() === login)) : null;
  let person = null, theme = null;
  if (!coach) for (const id of themes) {
    const hit = DATA[id][pool].find(row => row.n === name && (!club || row.team === club));
    if (hit) { person = hit; theme = id; break; }
  }
  const player = k === "p" ? allPlayerRows.find(row => row.name === name &&
    (theme ? row.theme === theme && row.club === person.team : themes.includes(row.theme) && (!club || row.club === club))) : null;
  if (!person && !player && k !== "c") return res.status(404).json({error:"person"});
  const row = coach || player;
  const display = row?.name || person?.n || name;
  const out = {
    k, name:display, club:person?.team || player?.club || null, theme:theme || player?.theme || null,
    role:person?.role || (k === "c" ? "COACH" : k === "a" ? "ANALISTA" : null),
    r:person?.r ?? null, photo:person?.photo || null, igl:!!person?.igl, fl:person?.fl || null,
    futury:ftNickBadge(display), badges:rankBadges(display),
    career:row ? {kills:row.kills || 0, booyahs:row.booyahs || 0, titles:row.titles || 0,
      byMode:careerModes(row), byTheme:row.byTheme || {}} : null
  };
  if (k === "p") {
    out.picks = picks.find(p => p.name === display && p.theme === out.theme && p.club === out.club)?.picks || 0;
    if (out.career && out.theme) {
      const {kills, booyahs, titles} = out.career;
      out.career.byTheme = {[out.theme]: {kills, booyahs, titles}};
    }
  }
  res.json({...out, ...profileStats(site, out, coachRows, allPlayerRows.filter(inRoster), picks.filter(inRoster))});
});
// saúde do servidor: o Railway só troca para a versão nova quando ela responde aqui; o script de publicação usa "live" para esperar as partidas acabarem
// erros que escapam de uma sala não derrubam o servidor inteiro: registra e segue
const CRASH = { n: 0, last: "" };
const onCrash = kind => err => { CRASH.n++; CRASH.last = new Date().toISOString() + " " + kind + ": " + String(err && err.stack || err).slice(0, 600); console.error("[ERRO EVITADO]", CRASH.last); };
if (require.main === module) { process.on("uncaughtException", onCrash("uncaughtException")); process.on("unhandledRejection", onCrash("unhandledRejection")); }
app.get("/api/health",(req,res)=>res.set("Cache-Control","no-store").json({ ok: true, up: Math.round(process.uptime()), mem: Math.round(process.memoryUsage().rss / 1048576), errs: CRASH.n, ...nowCounts(), live: Object.values(rooms).filter(r => r.st !== "lobby" && r.members.some(m => !m.spectator && io.sockets.sockets.has(m.sid))).length }));
// escudo próprio das contas Apoiador Mega
app.get("/escudo/:id", (req, res) => {
  const found = shieldById(String(req.params.id));
  if (!found) return res.status(404).end();
  res.set({ "Content-Type": "image/" + found.shield.type, "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'" }).send(Buffer.from(found.shield.data, "base64"));
});
app.get("/elenco/:id/:who", (req, res) => {
  const found = shieldById(String(req.params.id)), e = found && futuryAuth.rosterEntry(found.shield.roster, String(req.params.who));
  if (!e?.photo) return res.status(404).end();
  res.set({ "Content-Type": "image/" + e.photo.type, "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'" }).send(Buffer.from(e.photo.data, "base64"));
});
// planos de apoio para a página inicial (preços em centavos)
app.get("/api/plans",(req,res)=>res.set("Cache-Control","public, max-age=300").json({plans:Object.entries(supportPlans).map(([id,p])=>({id,name:p.name,cents:p.cents,monthlyCents:p.monthlyCents,reroute:REROUTE_USES[id]||0}))}));
app.get("/api/sandbox",(req,res)=>res.set("Cache-Control","no-store").json({sandbox:SANDBOX_MODE,supportPilot:!!PILOT_LINKS}));
app.get("/resenha", (req, res) => res.set({ "Cache-Control": "no-store", "X-Frame-Options": "DENY", "X-Robots-Tag": "noindex" }).sendFile(path.join(__dirname, "views", "resenha.html")));
app.get("/assinaturas", (req, res) => {
  const money = (cents, digits = 2) => (cents / 100).toLocaleString("pt-BR", {
    style: "currency", currency: "BRL", maximumFractionDigits: digits
  });
  const whatsapp = (id, monthly) => "https://wa.me/5521986093300?text=" + encodeURIComponent(`Olá! Quero o plano ${supportPlans[id].name} ${monthly ? "mensal (" + money(supportPlans[id].monthlyCents,0) + " por mês)" : "vitalício (" + money(supportPlans[id].cents,0) + ", pagamento único)"} do Leilão FFWS. Meu nick é: `);
  const action = id => !SANDBOX_MODE
    ? `<a class="plan-action" data-plan="${id}" href="${whatsapp(id, false)}" rel="noopener noreferrer" target="_blank">Vitalício pelo WhatsApp · ${money(supportPlans[id].cents,0)}</a><a class="plan-action plan-monthly" data-plan="${id}" href="${whatsapp(id, true)}" rel="noopener noreferrer" target="_blank">Mensal pelo WhatsApp · ${money(supportPlans[id].monthlyCents,0)}/mês</a>`
    : `<button class="plan-action" type="button" data-plan="${id}">Ver plano ${supportPlans[id].name}</button>`;
  const page = fs.readFileSync(path.join(__dirname, "views", "assinaturas.html"), "utf8");
  res.set("Cache-Control", "no-store").type("html").send(page
    .replace("{{supporterPrice}}", money(supportPlans.supporter.cents,0))
    .replace("{{plusPrice}}", money(supportPlans.plus.cents,0))
    .replace("{{supporterMonthly}}", money(supportPlans.supporter.monthlyCents,0))
    .replace("{{plusMonthly}}", money(supportPlans.plus.monthlyCents,0))
    .replace("{{supporterAction}}", action("supporter"))
    .replace("{{plusAction}}", action("plus"))
    .replace("{{ultraPrice}}", money(supportPlans.ultra.cents,0))
    .replace("{{ultraMonthly}}", money(supportPlans.ultra.monthlyCents,0))
    .replace("{{ultraAction}}", action("ultra"))
    .replace("{{megaPrice}}", money(supportPlans.mega.cents,0))
    .replace("{{megaMonthly}}", money(supportPlans.mega.monthlyCents,0))
    .replace("{{megaAction}}", action("mega"))
    .replace("{{pageStatus}}", SANDBOX_MODE ? "Prévia de assinaturas" : "Planos de apoio")
    .replace("{{claimEnabled}}", "disabled")
    .replace("{{accessCopy}}", SANDBOX_MODE ? "Pagamento único via Pix: o plano é vitalício. Depois do pagamento confirmado, o código para ativar sua conta especial chega por e-mail."
      : "Chame no WhatsApp com o seu nick e o plano escolhido: vitalício (paga uma vez e vale para sempre) ou mensal (vale um mês). Depois do pagamento, a equipe do Leilão FFWS libera a sua conta especial e envia o código de ativação.")
    .replace("{{sandboxCheckout}}", LOCAL_ASAAS_TEST ? "enabled" : "disabled"));
});
app.post("/api/support/claim", express.json({limit:"2kb"}), (req,res)=>{
  if(!PILOT_LINKS||SANDBOX_MODE)return res.sendStatus(404);
  res.set("Cache-Control","no-store");
  if(!req.is("application/json"))return res.sendStatus(415);
  const {plan,email,nick}=req.body||{};
  if(typeof plan!=="string"||!Object.hasOwn(supportPlans,plan)||typeof email!=="string"||typeof nick!=="string")return res.sendStatus(400);
  const payer=email.trim().toLowerCase(),name=nick.normalize("NFC").trim().replace(/\s+/g," ");
  if(payer.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payer)||
      !name||[...name].length>18||/[^\p{L}\p{N}\p{M} _!.-]/u.test(name)||["__proto__","prototype","constructor"].includes(name.toLowerCase()))return res.sendStatus(400);
  const id=digest(JSON.stringify([plan,payer,name.toLowerCase()])).toString("hex").slice(0,32);
  const now=Date.now(),claims=Object.fromEntries(Object.entries(site.supportClaims||{}).filter(([,claim])=>claim.at>now-30*86400000));
  if(Object.hasOwn(claims,id))return res.status(202).json({ok:true});
  if(rateLimit(httpLimits,"support-claim:"+digest(payer).toString("hex"),6,3600000))return res.sendStatus(429);
  try {
    saveSite({...site,supportClaims:{...claims,[id]:{plan,email:payer,nick:name,at:now}}});
    res.status(202).json({ok:true});
  } catch {
    res.sendStatus(503);
  }
});
const LOCAL_ASAAS_TEST = SANDBOX_MODE && process.env.FFWS_ASAAS_LOCAL === "1";
if (LOCAL_ASAAS_TEST) {
  const {sandboxCheckout,SandboxError}=require("./asaas-sandbox");
  const checkout=sandboxCheckout(()=>site,saveSite);
  app.post("/api/support/sandbox", (req,res,next)=>{
    const host=req.get("host") || "";
    const origin=req.get("origin");
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) || origin!=="http://"+host ||
        !["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress)) return res.sendStatus(403);
    if (!req.is("application/json")) return res.sendStatus(415);
    res.set("Cache-Control","no-store");
    next();
  }, express.json({limit:"2kb"}), async (req,res)=>{
    try {
      res.json(await checkout(req.body));
    } catch (error) {
      if (error instanceof SandboxError) return res.status(error.status).json({error:error.message});
      res.status(502).json({error:"O teste não terminou. Tente conferir a mesma cobrança novamente."});
    }
  });
}
function scheduleNextRound(r, c) {
  clearTimeout(c.nextTimer);
  c.nextAt ||= Date.now() + (c.mode === "br" ? AUTO_ROUND_WAIT_MS : 15000);
  c.nextTimer = setTimeout(() => { if (r.ch === c && c.auto) play(r); }, Math.max(0,c.nextAt-Date.now()));
}
function play(r) {
  const c = r.ch; if (c.busy || c.si >= c.S.length) return;
  c.nextAt = null;
  if (c.mode === "br") { prepStage(c); return c.auto ? runPlay(r) : startPick(r); }
  startCsMap(r);
}
function csStage(c) {
  c.csStage ||= {
    priorKills: [...c.mvp].map(([id, p]) => [id, p.kills]),
    list: c.S[c.si].gs.map((match, i) => ({
      ...match, i, a: res(c, match.a), b: res(c, match.b), maps: csMaps(match.bo),
      initialSide: c.ffcm ? Math.floor(Math.random() * 2) : 0, games: [], score: [0, 0]
    }))
  };
  return c.csStage;
}
const csSeriesDone = match => match.a == null || match.b == null || Math.max(...match.score) > match.bo / 2;
// Cada mapa abre um draft limpo. A escalação é lida quando o mapa começa.
function startCsMap(r) {
  const c = r.ch, stage = csStage(c);
  stage.start ||= Date.now();
  c.busy = 1;
  // Uma sala retomada pode já ter um draft aberto na versão anterior.
  if (!stage.independent) {
    for (const draft of c.draft?.list || []) {
      const match = stage.list[draft.i];
      if (match) match.draft = { ...draft, mapNo: match.games.length + 1, map: match.maps[match.games.length], bo: match.bo, doneAt: c.draft.doneAt || 0 };
    }
    stage.independent = true;
  }
  clearInterval(c.draftIv); c.draftIv = setInterval(() => draftTick(r, c), 400);
  draftTick(r, c, true);
}
function draftTick(r, c, changed = false) {
  if (!rooms[r.code] || r.ch !== c || !c.csStage) return clearInterval(c.draftIv);
  const stage = c.csStage, now = Date.now();
  for (const match of stage.list) {
    if (match.run) {
      if (now < match.run.end) continue;
      const { game, lineup, stats } = match.run;
      match.games.push({ ...game, lineup });
      match.score[game.ra > game.rb ? 0 : 1]++;
      for (let side = 0; side < lineup.length; side++) {
        const team = r.teams[side === 0 ? match.a : match.b];
        lineup[side].forEach((player, slot) => { playerStats(c, team, player).kills += stats[side][slot].stats.kills; });
      }
      match.run = null;
      changed = true;
    }
    if (csSeriesDone(match)) continue;
    const { i, a, b, bo, games, maps } = match;
    const humanTeams = [a, b].filter(id => r.teams[id].sid);
    if (!humanTeams.length && !match.draft) {
      playCsMatch(r, match, draftAuto(r.cfg.theme).picks);
      changed = true;
      continue;
    }
    if (!match.draft) {
      const firstDraft = c.ffcm ? games.slice(0, 1) : games;
      const [sideA, sideB] = csStartingSide(firstDraft, match.initialSide) === 0 ? [a, b] : [b, a];
      match.draft = { i, a: sideA, b: sideB, bo, mapNo: games.length + 1, map: maps[games.length], step: 0, bans: [[], []], picks: [[], []], t0: now, doneAt: 0, ready: [] };
      changed = true;
    }
    const d = match.draft;
    if (d.step < DRAFT_ORDER.length) {
      const team = r.teams[DRAFT_ORDER[d.step][0] ? d.b : d.a], human = team.sid && io.sockets.sockets.has(team.sid);
      if (now - d.t0 >= (human ? DRAFT_MS : DRAFT_BOT_MS)) changed = draftApply(d, draftBot(d, team, r.cfg.theme)) || changed;
    }
    if (d.step < DRAFT_ORDER.length) continue;
    if (!d.doneAt) { d.doneAt = now; changed = true; }
    if (now - d.doneAt < DRAFT_SETUP_MS && !(humanTeams.length && humanTeams.every(id => d.ready?.includes(id)))) continue;
    playCsMatch(r, match, d.picks);
    changed = true;
  }
  if (stage.list.every(csSeriesDone)) {
    clearInterval(c.draftIv);
    c.draft = null;
    return finishCsStage(r);
  }
  if (changed) syncCsStage(r);
}
function playCsMatch(r, match, chars) {
  const { a, b, bo } = match, teams = [r.teams[a], r.teams[b]];
  const lineup = teams.map(team => team.p.slice(0, 4)), mapNo = match.games.length + 1;
  const stats = lineup.map(players => players.map(() => ({ stats: { kills: 0 } })));
  const firstSideA = csStartingSide(match.games, match.initialSide);
  const draftSideA = match.draft?.a ?? teams[firstSideA].id;
  const teamChars = draftSideA === a ? chars : [chars[1], chars[0]];
  const game = csGame(r, match.maps[mapNo - 1], teams, stats, teamChars, firstSideA);
  if (r.rz && (r.rz.win === a || r.rz.win === b)) r.rz.win = null; // vale para uma partida
  const start = Date.now(), offset = start - r.ch.csStage.start, duration = game.rounds.length * CS_ROUND_MS;
  match.run = {
    game, lineup, stats, end: start + duration + CS_GAP_MS,
    broadcast: { a, b, bo, mapNo, offset, scoreBefore: [...match.score], games: [game], chars: teamChars },
    event: { t: "g", a, b, map: game.map, ra: game.ra, rb: game.rb, k: mapNo, at: offset + duration }
  };
  match.draft = null;
}
function syncCsStage(r) {
  const c = r.ch, stage = c.csStage, list = stage.list.map(match => match.draft).filter(Boolean), running = stage.list.map(match => match.run).filter(Boolean);
  c.draft = list.length ? { list, doneAt: 0 } : null;
  if (!running.length) c.live = null;
  else if (c.live?.cs.length !== running.length || running.some((match, i) => match.broadcast !== c.live.cs[i])) {
    c.live = {
      n: c.S[c.si].n, cs: running.map(match => match.broadcast), roundMs: CS_ROUND_MS, gapMs: CS_GAP_MS,
      ev: running.map(match => match.event).sort((a, b) => a.at - b.at), ms: 650, hpMax: 200, start: stage.start
    };
  }
  push(r);
}
// Mapas da versão anterior podem terminar antes de passar ao fluxo independente.
function armCsMap(r) {
  const c = r.ch, live = c.live;
  clearTimeout(c.liveTimer);
  c.liveTimer = setTimeout(() => {
    if (!rooms[r.code] || r.ch !== c || c.live !== live) return;
    c.live = null; c.liveMvp = null;
    if (c.csStage.list.every(csSeriesDone)) finishCsStage(r);
    else startCsMap(r);
  }, Math.max(0, Math.max(...live.ev.map(event => event.at)) + CS_GAP_MS - (Date.now() - live.start)));
}
function finishCsStage(r) {
  const c = r.ch, stage = c.csStage, s = c.S[c.si], ev = [];
  for (const match of stage.list) {
    const { a, b, id, bo, t, games, score: [wa, wb] } = match;
    if (!games.length) { c.W[id] = a ?? b; ev.push({ t: "bye", team: a ?? b }); continue; }
    const w = wa > wb ? a : b, l = w === a ? b : a;
    c.W[id] = w; c.L[id] = l;
    if (t) {
      const ta = games.reduce((total, g) => total + g.ra, 0), tb = games.reduce((total, g) => total + g.rb, 0);
      c.T[a].mw += wa; c.T[a].ml += wb; c.T[b].mw += wb; c.T[b].ml += wa;
      c.T[a].rw += ta; c.T[a].rl += tb; c.T[b].rw += tb; c.T[b].rl += ta;
      c.T[w].p += 3; c.T[w].sw++; c.T[l].sl++;
    }
    ev.push({ t: "s", a, b, wa, wb, gs: games.map(g => `${g.map} ${g.ra}-${g.rb}`), bo });
  }
  c.csStage = null;
  completeRound(r, s, { ev }, new Map(stage.priorKills), stage.list, false);
}
// O líder define o prazo de escolha. A queda começa antes se todos estiverem prontos.
const botTimers = new WeakMap(); // timers dos bots marcando a call (fora do estado salvo)
const PREP_AFK_WARNING_MS = 15_000;
function notePrepActivity(r, m) {
  const pick = r.ch?.pick;
  if (!pick || Date.now() >= pick.until || !pick.afkTokens?.delete(m.token)) return;
  io.sockets.sockets.get(m.sid)?.emit("prepAfkClear");
}
function schedulePrepAfkWarning(r, c) {
  clearTimeout(c.prepAfkTimer);
  const pick = c.pick;
  if (!pick?.afkTokens?.size || pick.nextAfkWarningAt >= pick.until) return;
  c.prepAfkTimer = setTimeout(() => {
    if (rooms[r.code] !== r || r.ch !== c || c.pick !== pick || Date.now() >= pick.until) return;
    const seconds = Math.ceil((pick.until - Date.now()) / 1000);
    for (const member of participants(r)) {
      if (pick.afkTokens.has(member.token)) io.sockets.sockets.get(member.sid)?.emit("prepAfkWarning", { seconds });
    }
    do { pick.nextAfkWarningAt += PREP_AFK_WARNING_MS; } while (pick.nextAfkWarningAt <= Date.now());
    schedulePrepAfkWarning(r, c);
  }, Math.max(0, pick.nextAfkWarningAt - Date.now()));
}
function startPick(r, seconds = r.cfg.pickSeconds ?? DEFAULT_PICK_SECONDS) {
  const duration = seconds * 1000;
  const c = r.ch; c.busy = 1; c.drops ||= {}; c.rots ||= {}; c.ready = {};
  const now = Date.now(), ids = stageIds(c, c.S[c.si]);
  const afkTokens = new Set(participants(r)
    .filter(m => m.tid >= 0 && (!ids || ids.includes(m.tid)) && io.sockets.sockets.has(m.sid) && !c.drops[m.tid])
    .map(m => m.token));
  c.pick = { until: now + duration, afkTokens, nextAfkWarningAt: now + PREP_AFK_WARNING_MS };
  clearTimeout(c.pickTimer); c.pickTimer = setTimeout(() => endPick(r, c, true), duration);
  schedulePrepAfkWarning(r, c);
  (botTimers.get(c) || []).forEach(clearTimeout);
  const bots = r.teams.filter(t => !t.sid && (!ids || ids.includes(t.id))), span = Math.min(duration * .5, 15000);
  botTimers.set(c, bots.map(t => setTimeout(() => {
    if (!rooms[r.code] || r.ch !== c || !c.pick || c.drops?.[t.id]) return;
    c.drops = { ...(c.drops || {}), [t.id]: aiDrop(r, c, t, { ...(c.drops || {}) }) };
    push(r);
  }, 1500 + Math.random() * span)));
  push(r);
}
function endPick(r, c, expired = false) {
  if (!rooms[r.code] || r.ch !== c || !c.pick) return;
  const inactive = c.pick.afkTokens;
  clearTimeout(c.pickTimer); clearTimeout(c.prepAfkTimer);
  (botTimers.get(c) || []).forEach(clearTimeout); botTimers.delete(c); c.pick = null; c.busy = 0;
  if (expired && inactive?.size) {
    for (const member of participants(r)) {
      if (!inactive.has(member.token)) continue;
      const target = io.sockets.sockets.get(member.sid);
      if (!target) continue;
      target.emit("prepAfkDisconnected");
      target.disconnect();
    }
  }
  runPlay(r);
}
function pickDone(r, c) {
  const ids = stageIds(c, c.S[c.si]), humans = r.teams.filter(t => t.sid && (!ids || ids.includes(t.id)));
  if (humans.length && humans.every(t => c.drops?.[t.id] && c.ready?.[t.id])) endPick(r, c);
}
// Cada lance dura 3360 ms no relógio do mapa. O multiplicador determina a duração real.
const BR_SPEEDS = [2, 3, 4, 6];
const brMs = c => 3360 / (c.speed || 4);
// End game um pouco mais lento: com poucos times vivos cada lance dura um pouco mais (mesmos pesos no mapa e no killfeed).
const slowW = ev => { let alive = new Set(ev.filter(e => e.t === "out").map(e => e.team)).size + Number(ev.some(e => e.t === "b")); return ev.map(e => { const w = alive <= 2 ? 1.4 : alive === 3 ? 1.25 : alive === 4 ? 1.1 : 1; if (e.t === "out") alive--; return w; }); };
const liveUnits = live => live.w ? live.w.reduce((a, b) => a + b, 0) : live.ev.length;
// A mudança no meio da queda mantém os lances já mostrados e reagenda o fim.
function setSpeed(r, v) {
  if (r.st != "champ" || !BR_SPEEDS.includes(v)) return false;
  const c = r.ch; if (c.mode !== "br" || (c.speed || 4) === v) return false;
  c.speed = v;
  const live = c.live;
  if (live && c.liveDone) {
    const now = Date.now(), ms = brMs(c), done = (now - live.start) / live.ms; // lances já mostrados
    live.start = now - done * ms; live.ms = ms;
    clearTimeout(c.liveTimer); c.liveTimer = setTimeout(c.liveDone, Math.max(0, liveUnits(live) * ms + 3000 - (now - live.start)));
  }
  return true;
}
function runPlay(r) {
  const c = r.ch; if (c.busy || c.si >= c.S.length) return; c.busy = 1;
  prepareEwcStartingIgl(r);
  c.liveT = JSON.parse(JSON.stringify(c.T)); // a tabela mostra o placar de antes até o mapa acabar (a simulação já soma tudo agora)
  c.liveMvp = new Map([...c.mvp].map(([k, v]) => [k, { ...v }]));
  const priorKills=new Map([...c.mvp].map(([id,p])=>[id,p.kills]));
  // guarda o que a queda muda, para poder refazer igual quando um técnico abre um barracão no meio
  const snap = c.mode == "br" ? structuredClone({ T: c.T, mvp: c.mvp, win: c.win, S: c.S, nextZone: c.nextZone, zoneHist: c.zoneHist, nextLoot: c.nextLoot, drops: c.drops, rots: c.rots, ready: c.ready }) : null;
  let seed = Math.floor(Math.random() * 2 ** 31);
  const want = { barr: {}, manualBarr: true, radio: {}, gera: {}, geraUse: {}, reroute: {}, geraDirect: true, geraPulseVersion: 4, nearKills: 1 };
  const s = c.S[c.si], br = c.mode === "br";
  const map = br ? mapFor(c.si + 1) : null;
  for (const [tid, on] of Object.entries(c.preRadio || {})) {
    if (br && on && callHasRadioCoins(map, c.drops?.[tid])) want.radio[tid] = [{ at: 0, pre: true }];
  }
  c.preRadio = {};
  const teamsAtStart = br ? structuredClone(r.teams) : null;
  const lineup = br ? teamsAtStart.map(t => t.p) : null;
  if (br && r.rz) want.rz = resenha.plan(r.rz);
  let result = br ? quedaSeeded(r, c, seed, want) : { ev: [] };
  if (br && want.rz?.win != null && (!stageIds(c, s) || stageIds(c, s).includes(want.rz.win))) {
    // procura uma queda em que o time marcado vence, sem travar o servidor
    for (const limit = Date.now() + 700; result.winner !== want.rz.win && Date.now() < limit;) {
      Object.assign(c, structuredClone(snap));
      seed = Math.floor(Math.random() * 2 ** 31);
      result = quedaSeeded(r, c, seed, want);
    }
    r.rz.win = null;
  }
  const ev = result.ev, cs = [];
  const drafted = c.drafted || {}; c.drafted = null;
  (s.gs || []).forEach((x, gi) => {
    const a = res(c, x.a), b = res(c, x.b);
    if (a == null || b == null) { const w = a ?? b; c.W[x.id] = w; ev.push({ t: "bye", team: w }); return; }
    const chars = br ? null : drafted[gi] || draftAuto(r.cfg.theme).picks, q = series(r, a, b, x.bo, chars), w = q.wa > q.wb ? a : b, l = w == a ? b : a;
    let at = 0; q.games.forEach((g, k) => { at += g.rounds.length * CS_ROUND_MS; ev.push({ t: "g", a, b, map: g.map, ra: g.ra, rb: g.rb, k: k + 1, at }); at += CS_GAP_MS; });
    cs.push({ a, b, bo: x.bo, games: q.games, chars });
    c.W[x.id] = w; c.L[x.id] = l;
    if (x.t) { c.T[a].mw+=q.wa; c.T[a].ml+=q.wb; c.T[b].mw+=q.wb; c.T[b].ml+=q.wa; c.T[a].rw += q.ta; c.T[a].rl += q.tb; c.T[b].rw += q.tb; c.T[b].rl += q.ta; c.T[w].p += 3; c.T[w].sw++; c.T[l].sl++; }
    ev.push({ t: "s", a, b, wa: q.wa, wb: q.wb, gs: q.gs, bo: x.bo, at: br ? undefined : at - CS_GAP_MS + 1 });
  });
  if (!br) { ev.forEach(e => e.at ??= 0); ev.sort((x, y) => x.at - y.at); }
  const ms = br ? brMs(c) : 650;
  c.live={n:s.n,winner:result.winner,healthTicks:result.healthTicks,ids:br?stageIds(c,s):null,map:result.map,exp:result.exp,drops:result.drops,rots:result.rots,zone:result.zone,stores:result.stores,loot:result.loot,lootUps:result.lootUps,initWeapons:result.initWeapons,coins:result.coins,pickups:result.pickups,ground:result.ground,lootWeaponStats:result.lootWeaponStats,lootPicks:result.lootPicks,barr:result.barr,manualBarr:want.manualBarr,barrPicks:result.barrPicks,hearts:result.hearts,holds:result.holds,engPairs:result.engPairs,detours:result.detours,rotCuts:result.rotCuts,leaderChanges:result.leaderChanges,radioPicks:result.radioPicks,geraPicks:result.geraPicks,geraAreas:result.geraAreas,cs:br?undefined:cs,roundMs:CS_ROUND_MS,gapMs:CS_GAP_MS,ev,ms,w:br?slowW(ev):undefined,start:Date.now()};
  if (br && snap) c.live.spareRots = Object.fromEntries(r.teams.filter(t => t.sid && snap.drops?.[t.id]).map(t => [t.id, Math.max(0, MAX_ROT - (snap.rots?.[t.id]?.length || 0))]).filter(([, n]) => n > 0));
  // o que a queda ao vivo precisa para terminar ou ser refeita fica em c.liveCtx (dá para salvar e retomar numa versão nova do servidor)
  c.liveCtx = { si: c.si, br, priorKills: [...priorKills], result, snap, seed, want, lineup, teamsAtStart, cs };
  armLive(r);
  push(r);
}
function completeRound(r, s, result, priorKills, seriesResults, br) {
  const c = r.ch;
  if (c.last) c.hist.unshift(roundSummary(c.last, br));
  c.live=null; c.liveCtx=null; c.liveT=null; c.liveMvp=null; c.liveAct = null; c.last = roundSummary({ n: s.n, day: s.day, ...result });
  c.si++; c.busy = 0;
  // Split 1: ao fim do mata-mata (Dia 1), os 8 vencedores viram os grupos da fase de grupos.
  if (c.ffcm16 && c.si === 1 && c.grRef) c.gr = c.grRef.map(group => group.map(ref => c.W[ref.slice(1)]));
  if (c.si >= c.S.length) awardNextAuctionBonus(r);
  try { recordResults(r, priorKills, result, seriesResults); } catch(error){console.error("Falha ao salvar ranking",error.message)}
  if (c.nfa && !s.final && c.S[c.si]?.final) startNfaFinal(c);
  if (c.weeklyDays && !s.ph) {
    for (const { id, rank, points, kills } of result.stats) {
      const team = c.weeklyStandings[id] ||= newT();
      team.p += points;
      team.k += kills;
      team.w += Number(rank === 1);
      team.lastPlace = rank;
    }
    if (s.day % c.weeklyDays === 0 && s.day !== c.S[c.si]?.day) {
      brRank({ T: c.weeklyStandings, tieLastPlace: true }).forEach((id, index) => {
        const bonus = c.headstart[index] || 0;
        c.T[id].p += bonus;
        c.leagueBonuses[id] = (c.leagueBonuses[id] || 0) + bonus;
      });
      c.weeklyStandings = {};
    }
  }
  if (s.pointRush && !c.S[c.si]?.pointRush) {
    const bonuses = c.headstart || [10, 7, 5, 3, 2, 1];
    c.T = Object.fromEntries(brRank(c).map((id, i) => [id, { ...newT(), p: (bonuses[i] || 0) + (c.leagueBonuses?.[id] || 0) }]));
  }
  if (c.auto && c.autoDay != null && c.S[c.si]?.day !== c.autoDay) { c.auto = 0; c.autoDay = null; }
  if (c.auto && c.si < c.S.length) scheduleNextRound(r, c);
  push(r);
}
// liga o fim da queda ao vivo e as ações do técnico no meio dela a partir de c.liveCtx
function armLive(r) {
  const c = r.ch, x = c.liveCtx, s = c.S[x.si], br = x.br, priorKills = new Map(x.priorKills);
  if (br) {
    x.want.geraPulseVersion ??= 1;
    c.live.roundLeaders = roundLeaderResults(x.result.players);
  }
  const finish = () => {
    if (!rooms[r.code] || r.ch !== c) return;
    completeRound(r, s, x.result, priorKills, br ? [] : x.cs, br);
  };
  c.liveDone = finish; clearTimeout(c.liveTimer); c.liveTimer = setTimeout(finish, Math.max(0, (br ? liveUnits(c.live) * c.live.ms : Math.max(0, ...c.live.ev.map(e => e.at || 0))) + 3000 - (Date.now() - c.live.start)));
  // botão "abrir barracão": refaz a queda com a mesma semente; tudo antes do lance do clique sai igual
  // ações do técnico no meio da queda (abrir barracão, rádio): refaz a queda com a mesma semente; tudo antes do lance do clique sai igual
  const exp = x.result.exp || Math.max(1, Math.round((stageIds(c, s)?.length || r.teams.length) * 4));
  c.liveAct = br ? (tid, kind, o) => {
    if (r.cfg.geraEnabled === false && (kind === "gera" || kind === "geraUse")) return false;
    const live = c.live; if (!live || live.n !== s.n) return false;
    if (kind === "gera" && o?.requestId && x.want.gera[tid]?.some(order => order.requestId === o.requestId)) return true;
    const at = Math.floor(liveClock(live, Date.now() - live.start)), ph = Math.min(4, Math.floor(Math.min(1, at / exp) * 5));
    if (at >= live.ev.length || live.ev.some((e, k) => k <= at && (e.t === "b" || (e.t === "out" && e.team === tid)))) return false;
    let geraOrderKey, geraBuyKey;
    const directGera = x.want.geraDirect || x.want.geraQueue;
    if (kind === "barr") {
      if (!x.want.manualBarr || at < exp * BARR_OPEN_PROGRESS || !live.barr?.[o] ||
          (live.barrPicks || []).some(([tick, , i]) => i === o && tick <= at)) return false;
      (x.want.barr[tid] ||= []).push({at,i:o});
    } else if (kind === "radio") {
      if ((live.radioPicks || []).filter(x => x[1] === tid).length >= RADIO_MAX || (x.want.radio[tid] || []).some(a => a.at >= at)) return false; // até 2 rádios por queda
      (x.want.radio[tid] ||= []).push({ at, ph });
    } else if (kind === "gera") {
      const purchases = (live.geraPicks || []).filter(pick => pick[0] <= at);
      if (purchases.length >= GERA_STOCK || purchases.filter(pick => pick[1] === tid).length >= GERA_PER_TEAM) return false;
      const orders = (x.want.gera[tid] ||= []);
      geraBuyKey = tid + ":" + orders.length;
      orders.push({ at, ...(o?.requestId && { requestId: o.requestId }) });
    } else if (kind === "reroute") {
      const orders = ((x.want.reroute ||= {})[tid] ||= []);
      if (orders.some(order => order.at >= at)) return false;
      orders.push({ at, x: o.x, y: o.y });
    } else if (kind === "geraUse") {
      if ((live.geraAreas || []).some(([start, end]) => start <= at && at < end)) return false;
      const ownOrders = (x.want.geraUse[tid] ||= []);
      if (ownOrders.some(order => order.launchAt > at)) return false;
      if (directGera) geraOrderKey = tid + ":" + ownOrders.length;
      const bought = (live.geraPicks || []).filter(pick => pick[1] === tid && pick[0] <= at).length;
      const used = live.ev.slice(0, at + 1).filter(event => event.t === "raio" && event.team === tid).length;
      if (bought <= used) return false;
      const sequence = Object.values(x.want.geraUse).reduce((total, orders) => total + orders.length, 0);
      ownOrders.push({ at, sequence, immediate: true, ...(o || {}) });
    } else return false;
    const original = Object.fromEntries(Object.keys(x.snap).map(key => [key,c[key]]));
    Object.assign(c, structuredClone(x.snap));
    const teams = r.teams;
    r.teams = x.teamsAtStart || teams.map((team, index) => ({ ...team, p: x.lineup[index] || team.p }));
    let result;
    try {
      result = quedaSeeded(r, c, x.seed, x.want);
    } catch (error) {
      Object.assign(c, original);
      x.want[kind][tid].pop();
      console.error("Falha ao aplicar ação da queda:", error.message);
      return false;
    } finally {
      r.teams = teams;
    }
    const field = kind === "radio" ? "radioPicks" : kind === "gera" ? "geraPicks" : kind === "barr" ? "barrPicks" : null;
    const count = (items, match) => (items || []).filter(match).length;
    const belongs = item => item[1] === tid && (kind !== "barr" || item[2] === o);
    const thrown = event => event.t === "raio" && event.team === tid;
    const eventKey = event => event?.t === "out" ? JSON.stringify({ ...event, kills: undefined })
      : event?.t === "k" ? JSON.stringify({ ...event, coinGain: undefined }) : JSON.stringify(event);
    const historyMatches = live.ev.slice(0, at).every((event, i) => eventKey(event) === eventKey(result.ev[i]));
    const oldPurchases = live.geraPicks.filter(pick => pick[0] <= at);
    const purchase = geraBuyKey && result.geraReceipts[geraBuyKey];
    const purchasesMatch = JSON.stringify(oldPurchases) === JSON.stringify(result.geraPicks.filter(pick => pick[0] <= at && pick !== purchase));
    const rerouteOk = kind === "reroute" && (result.rotCuts || []).some(cut => cut[1] === tid && cut[0] >= at && cut[5] === o.x && cut[6] === o.y);
    const accepted = historyMatches && purchasesMatch && (kind === "reroute" ? rerouteOk : geraBuyKey ? !!purchase
      : geraOrderKey ? result.geraOrders[geraOrderKey] != null : field ? count(result[field], belongs) > count(live[field], belongs)
        : count(result.ev, thrown) > count(live.ev, thrown));
    if (!accepted) {
      Object.assign(c, original);
      x.want[kind][tid].pop();
      return false;
    }
    if (directGera) {
      for (const [id, orders] of Object.entries(x.want.geraUse)) {
        orders.forEach((order, i) => { order.launchAt = result.geraOrders[id + ":" + i]; });
      }
    } else if (kind === "geraUse") {
      x.want.geraUse[tid].at(-1).launchAt = result.geraAreas.findLast(area => area[5] === tid)[0];
    }
    x.result = result;
    Object.assign(live, { winner:x.result.winner, healthTicks:x.result.healthTicks, ev: x.result.ev, w: slowW(x.result.ev), lootUps: x.result.lootUps, pickups: x.result.pickups, lootPicks: x.result.lootPicks, barrPicks: x.result.barrPicks, holds: x.result.holds, engPairs: x.result.engPairs, detours: x.result.detours, leaderChanges: x.result.leaderChanges, radioPicks: x.result.radioPicks, geraPicks: x.result.geraPicks, geraAreas: x.result.geraAreas, rotCuts: x.result.rotCuts });
    live.roundLeaders = roundLeaderResults(x.result.players);
    clearTimeout(c.liveTimer); c.liveTimer = setTimeout(finish, Math.max(0, liveUnits(live) * live.ms + 3000 - (Date.now() - live.start)));
    return true;
  } : null;
}

// ---------- conexões ----------
const futuryAuth=require("./futury-auth");
const {activeSupportPlan,plans:supportPlans,supportRenewal,REROUTE_USES,planTier,STICKERS}=require("./support-plans");
// escudos próprios em uso na sala: o cliente acha o escudo pelo nome "escudo:<id>"
function shieldById(id){
  if(!/^[0-9a-f]{16}[01]$/.test(id))return null;
  const slot=+id.slice(-1);
  for(const a of Object.values(site.futuryAccounts||{}))if(a.shields?.[slot]&&futuryAuth.shieldId(a,slot)===id)return {a,slot,shield:a.shields[slot]};
  return null;
}
const tagOf=name=>String(name||"FT").replace(/[^\p{L}\p{N}]/gu,"").slice(0,3).toUpperCase()||"FT";
const shieldTeams=r=>{const out=[],seen=new Set();for(const t of [...r.members.map(m=>({logo:m.logo,name:m.name})),...(r.teams||[]).map(t=>({logo:t.logo,name:t.name}))]){if(!t.logo?.startsWith("escudo:")||seen.has(t.logo))continue;seen.add(t.logo);const f=shieldById(t.logo.slice(7));if(f)out.push({n:t.logo,s:f.shield.tag||tagOf(f.shield.name||t.name),logo:futuryAuth.shieldUrl(f.a,f.slot),name:f.shield.name||"",color:f.shield.color||undefined});}return out;};
const shieldColor=logo=>logo?.startsWith("escudo:")?shieldById(logo.slice(7))?.shield?.color||undefined:undefined;
// nome do time: com escudo próprio que tem nome, o time usa esse nome; senão, o nick do técnico
const teamNameOf=m=>{if(!m?.logo?.startsWith("escudo:"))return m.name;const f=shieldById(m.logo.slice(7));return f?.shield?.name||m.name;};
const memberPlan=m=>activeSupportPlan(futuryAuth.identity(site,m?.ftToken)); // plano de apoio ativo da conta do membro
// Pagamentos mensais confirmados pela administração. Datas no horário de Brasília.
if (!site.plusPaymentsDec16 && site.futuryAccounts) {
  const accounts = {...site.futuryAccounts};
  const payments = {
  "dbb4e692c9327807fd2d2737125b13c2f90e2a0e7ee52a594252a334c7c91aeb": "2026-12-15",
  "1c2f4b103935a387e0efb907bf84458c79696e3520255d5d0f812ae640d8ff7c": "2026-12-15",
  "c5a86d0115bf2ec0912ac75f088683390d15310e634340fb716005d52b267487": "2026-12-16"
};
  for (const [login,account] of Object.entries(accounts)) {
    const paidOn = payments[digest(login).toString("hex")];
    if (!paidOn) continue;
    if (!account?.custom || account.role !== "Apoiador Plus" || account.nick?.toLowerCase() !== login) continue;
    if (account.support && account.support.source !== "courtesy") continue;
    const startedAt = Date.parse(paidOn+"T00:00:00-03:00");
    accounts[login] = {...account,support:{plan:"plus",startedAt,paidOn,until:supportRenewal(startedAt),source:"manual"}};
  }
  saveSite({...site,futuryAccounts:accounts,plusPaymentsDec16:true});
}
// Planos viraram vitalícios: quem já tinha plano ativo fica com ele para sempre.
if (!site.lifetimePlans && site.futuryAccounts) {
  const now = Date.now(), accounts = {...site.futuryAccounts};
  for (const [login,account] of Object.entries(accounts)) {
    if (account?.support && Object.hasOwn(supportPlans, account.support.plan) && account.support.until > now)
      accounts[login] = {...account,support:{...account.support,until:supportRenewal()}};
  }
  saveSite({...site,futuryAccounts:accounts,lifetimePlans:true});
}
const PILOT_LINKS=null; // Adesões pelo WhatsApp enquanto o checkout público está desativado.
futuryAuth.setTeamLookup((tag, ...names) => {
  const T = String(tag || "").trim().toUpperCase();
  const nk = n => String(n).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, ""); // SASKITO = SASKITO! (pontuação e acento não contam)
  const want = new Set(names.filter(Boolean).map(nk)), sets = [["coaches", "Coach"], ["analysts", "Analista"], ["players", "Jogador"]];
  if (!T) { // conta sem tag: acha o time pelo nick, se ele estiver em um time só (ex.: YAGO = Jogador da LOS)
    const hits = new Map();
    for (const d of [DATA.br, ...Object.values(DATA)].filter(Boolean)) for (const [k, role] of sets) for (const p of d[k] || []) if (want.has(nk(p.n))) { const team = (d.teams || []).find(t => t.n === p.team), key = String(team?.s || "").toUpperCase() + "|" + role; if (team?.s && !hits.has(key)) hits.set(key, { role, logo: team.logo, tag: String(team.s).toUpperCase() }); }
    return hits.size === 1 ? [...hits.values()][0] : null;
  }
  let first = null;
  for (const d of Object.values(DATA)) for (const team of d.teams || []) {
    if (String(team.s || "").toUpperCase() !== T) continue;
    first ??= { logo: team.logo };
    for (const [k, role] of sets) if ((d[k] || []).some(p => p.team === team.n && want.has(nk(p.n)))) return { role, logo: team.logo };
  }
  return first;
});
const futuryMembers=[
 {nick:"DAV",role:"Colaborador",custom:true},
 {nick:"LUCAS9",role:"Idealizador",custom:true},
 {nick:"pedroW",role:"Analista",badge:false,profileTeams:["Influence Rage","DUX Invictus"]},
 ...DATA.laff.players.filter(p=>p.team==="FUTURY").map(p=>({nick:p.n,role:"Jogador",photo:p.photo})),
 ...DATA.laff.coaches.filter(p=>p.team==="FUTURY").map(p=>({nick:p.n,role:"Coach",photo:p.photo})),
 {nick:"BAN",role:"Analista",photo:"/futury/BAN.jpg"},
 {nick:"TN",role:"Analista",photo:"/futury/TN.png"},
 {nick:"GABINO",role:"Coach",photo:"/futury/GABINO.jpg"},
 {nick:"FIXA",role:"Coach",photo:"/futury/FIXA.jpg"},
 {nick:"BABALU",role:"Jogador",photo:"/futury/BABALU.jpg"},
 {nick:"PAOLLO",role:"CEO",photo:"/futury/PAOLLO.jpg"},
 {nick:"PSI WESLEY",role:"Psicólogo"},
 {nick:"Jotaa",role:"Membro"}
];
const futuryLimits=new Map();
setInterval(()=>{for(const [k,v] of futuryLimits)if(v.until<=Date.now())futuryLimits.delete(k)},60000).unref();
const accountBadges=account=>{
  const {ownerRole,profileTeams,special,supportPlan,badgeTone}=futuryAuth.publicAccount(account);
  return {ownerRole,profileTeams,special,badgeTone,supportPlan:require("./support-plans").isOwnerAccount(account)?null:supportPlan,futuryRole:account.role};
};
const roomBadges=m=>{
  const account=futuryAuth.identity(site,m?.ftToken);
  return account?accountBadges(account):null;
};
// mudar a rota no meio da queda: usos por campeonato (zera a cada campeonato novo), conforme o plano de apoio da conta (Plus 2, Ultra 5, Mega 10)
function spareLeft(r, m) { // sobra dos pontos de rotação que o time não marcou no preparo desta queda
  const live = r.ch?.live, max = live?.spareRots?.[m?.tid] || 0;
  return { max, left: Math.max(0, max - (live?.spareUsed?.[m?.tid] || 0)) };
}
function rerouteLeft(r, m) {
  const account = futuryAuth.identity(site, m?.ftToken), max = REROUTE_USES[activeSupportPlan(account)] || 0;
  if (!account || !max) return null;
  const key = "ft:" + String(account.nick || "").toLowerCase(), used = r.ch?.rerouteUsed?.[key] || 0;
  return used < max ? { key, left: max - used, max } : null;
}
const memberBadge=m=>!!m&&((account)=>!!account&&!account.custom&&account.badge!==false)(futuryAuth.identity(site,m.ftToken));
// Pico de jogadores por dia (horário de Brasília): conectados no site, jogando (técnicos em sala, sem espectador)
// e salas abertas. Confere a cada 10 s e na hora que alguém entra; grava no site.json no máximo 1x por minuto.
const brDay = (t = Date.now()) => new Date(t).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const nowCounts = () => { const rs = Object.values(rooms); return { online: io.engine.clientsCount, playing: rs.reduce((n, r) => n + r.members.filter(m => !m.spectator && io.sockets.sockets.has(m.sid)).length, 0), rooms: rs.length }; };
const INSIGHT_INTERVAL = 5 * 60 * 1000;
const INSIGHT_HISTORY_START = "2026-12-09";
const insightDir = path.join(storeDir, "daily-insights");
const insightMetrics = ["online", "playing", "rooms"];
const ADMIN_METRICS_ROOM = "admin:metrics";
let peakDirty = false, peakSaved = 0;
let activeInsight;
const pendingInsights = new Map();
function readInsight(day) {
  if (activeInsight?.day === day) return activeInsight;
  if (pendingInsights.has(day)) return pendingInsights.get(day);
  try { return JSON.parse(fs.readFileSync(path.join(insightDir, day + ".json"), "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  return null;
}
function sampleInsights(day, at, counts, peaks) {
  if (day < INSIGHT_HISTORY_START) return;
  if (activeInsight?.day !== day) {
    const archived = readInsight(day);
    const legacy = site.dailyInsights?.day === day ? site.dailyInsights.samples : {};
    activeInsight = archived || { day, samples: { ...legacy } };
  }
  const { samples } = activeInsight;
  const bucket = Math.floor(at / INSIGHT_INTERVAL) * INSIGHT_INTERVAL;
  samples[bucket] = insightMetrics.map((key, i) => Math.max(counts[key], samples[bucket]?.[i] ?? 0));
  Object.assign(activeInsight, { peaks, lastObservedAt: at, lastObserved: counts });
  pendingInsights.set(day, activeInsight);
}
function flushInsights() {
  if (!pendingInsights.size) return;
  try { fs.mkdirSync(insightDir, { recursive: true }); }
  catch (error) { console.error("Falha ao preparar o histórico de insights:", error.message); return; }
  for (const [day, report] of pendingInsights) {
    const file = path.join(insightDir, day + ".json");
    try {
      fs.writeFileSync(file + ".tmp", JSON.stringify(report), { mode: 0o600 });
      fs.renameSync(file + ".tmp", file);
      pendingInsights.delete(day);
    } catch (error) { console.error("Falha ao gravar o relatório diário:", error.message); }
  }
}
const insightDayPattern = /^\d{4}-\d{2}-\d{2}$/;
function insightDates() {
  let files = [];
  try { files = fs.readdirSync(insightDir); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const days = new Set([...files.filter(file => file.endsWith(".json")).map(file => file.slice(0, -5)), ...pendingInsights.keys()]);
  return [...days].filter(day => insightDayPattern.test(day) && day >= INSIGHT_HISTORY_START).sort().reverse();
}
function trackPeak(at = Date.now()) {
  const c = nowCounts(), day = brDay(at);
  const peaks = site.peaks || {}, d = { online: 0, playing: 0, rooms: 0, ...peaks[day] };
  let up = false;
  for (const k of insightMetrics) if (c[k] > d[k]) { d[k] = c[k]; d[k + "At"] = at; up = true; }
  if (up) {
    peaks[day] = d;
    site.peaks = Object.fromEntries(Object.keys(peaks).sort().slice(-90).map(k => [k, peaks[k]])); // guarda 90 dias
    peakDirty = true;
  }
  try { sampleInsights(day, at, c, d); }
  catch (error) { console.error("Falha ao registrar o relatório diário:", error.message); }
  return c;
}
const adminMetrics = (day, now) => ({ day, now, peak: site.peaks?.[day] || null, insightDay: activeInsight?.day === day ? day : null });
let lastAdminMetrics;
let insightsSaved = 0;
setInterval(() => {
  const at = Date.now(), now = trackPeak(at);
  if (io.sockets.adapter.rooms.has(ADMIN_METRICS_ROOM)) {
    const metrics = adminMetrics(brDay(at), now), stamp = JSON.stringify(metrics);
    if (stamp !== lastAdminMetrics) {
      lastAdminMetrics = stamp;
      io.to(ADMIN_METRICS_ROOM).emit("adminMetrics", metrics);
    }
  }
  if (pendingInsights.size && at - insightsSaved >= 60000) {
    insightsSaved = at;
    flushInsights();
  }
  if (peakDirty && Date.now() - peakSaved >= 60000) {
    peakSaved = Date.now();
    try { saveSite({ ...site }); peakDirty = false; }
    catch (error) { console.error("Falha ao gravar os insights do dia:", error.message); }
  }
}, 10000).unref?.();
io.on("connection", s => {
  const ip = clientAddress(s.handshake.address, s.handshake.headers);
  const ftToken = s.handshake.auth?.ftToken;
  const account = typeof ftToken === "string" && ftToken.length === 64 ? futuryAuth.identity(site, ftToken) : null;
  if (account) s.data.ftToken = ftToken;
  s.emit("ftIdentity", account ? futuryAuth.publicAccount(account) : null);
  setTimeout(trackPeak, 0);
  const events = new Map();
  s.use((packet, next) => {
    if (rateLimit(events, "all", 80, 5000)) { traffic.socketLimited++; return; }
    next();
  });
  const ctx = () => { const r = rooms[s.data.room]; const m = r && r.members.find(x => x.sid == s.id); return m && {r,m}; };
  const host = () => { const x = ctx(); return x && x.r.host == s.id ? x.r : null; };
  futuryAuth(s,()=>site,saveSite,futuryMembers,event=>rateLimit(futuryLimits,ip+":"+event,event==="ftRosterPhoto"?40:12,60000),raw=>{
    s.data.ftToken=raw;
    const x=ctx();if(x){x.m.ftToken=raw;push(x.r)}
  },SANDBOX_MODE,!!PILOT_LINKS);
  const enter = (r, name, spectator = false, team) => {
    const m = { token: randomBytes(32).toString("hex"), sid: s.id, name: clean((a=>a&&(a.display||a.nick))(futuryAuth.identity(site,s.data.ftToken))||name) || "Técnico", ftToken:s.data.ftToken, ready: false, spectator };
    if (team) claimTeam(r, m, team);
    else if (!spectator) m.logo = freeLogo(r, m);
    r.members.push(m);
    chatAdd(r, { system: true, name: m.name, text: "{0} entrou na sala." });
    s.join(r.code);
    s.data.room = r.code;
    s.emit("session", { code: r.code, token: m.token, spectator: !!m.spectator });
    electHost(r);
    push(r);
  };
  s.on("resume", (payload) => {
    if (ctx()) return;
    if (handingOff) return s.emit("resumeFailed", "pending");
    const { code, token } = payload || {};
    const r = typeof code === "string" && rooms[code];
    const m = r && typeof token === "string" && r.members.find(x => x.token === token);
    if (!r) return s.emit("resumeFailed", "pending");
    if (!m) return s.emit("resumeFailed", "expired");
    const old = m.sid;
    const previousSocket = io.sockets.sockets.get(old);
    clearTimeout(m.grace);
    m.sid = s.id;
    m.ftToken = s.data.ftToken;
    if (r.host === old) r.host = s.id;
    const t = r.teams[m.tid];
    if (t && !m.spectator) t.sid = s.id;
    notePrepActivity(r, m);
    if (previousSocket && previousSocket !== s) {
      // A vaga já pertence ao novo socket quando o anterior é desconectado.
      previousSocket.data.room = null;
      previousSocket.emit("sessionReplaced");
      previousSocket.disconnect();
    }
    s.join(r.code);
    s.data.room = r.code;
    s.emit("session", { code: r.code, token: m.token, spectator: !!m.spectator });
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
  let lastListDigest;
  s.on("list", () => {
    const rooms = listOpen();
    const digest = createHash("sha256").update(JSON.stringify(rooms)).digest("hex");
    if (s.handshake.auth?.bidUpdates && digest === lastListDigest) return;
    lastListDigest = digest;
    s.emit("rooms", rooms);
  });
  s.emit("notice", activeNotice());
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
    if (!s.data.admin) s.leave(ADMIN_METRICS_ROOM);
    s.emit("adminResult", s.data.admin);
    if (s.data.admin) s.emit("adminData", { notice: activeNotice(), feedback: site.feedback, reports: site.reports, players: adminPlayers(), peaks: site.peaks || {}, now: nowCounts() });
  });
  resenha.attach(s, { io, rooms, getSite: () => site, saveSite, matchesRoomPassword,
    limited: (name, max) => rateLimit(adminAttempts, "resenha:" + name + ":" + ip, max, 60000) });
  s.on("adminLogout", () => { s.data.admin = false; s.leave(ADMIN_METRICS_ROOM); });
  s.on("adminMetricsLive", enabled => {
    if (!s.data.admin) return;
    if (enabled !== true) { s.leave(ADMIN_METRICS_ROOM); return; }
    if (s.rooms.has(ADMIN_METRICS_ROOM)) return;
    s.join(ADMIN_METRICS_ROOM);
    lastAdminMetrics = undefined;
    const at = Date.now(), now = trackPeak(at);
    let reportDays;
    try { reportDays = insightDates(); }
    catch (error) { console.error("Falha ao listar relatórios diários:", error.message); }
    s.emit("adminMetrics", { ...adminMetrics(brDay(at), now), history: site.peaks || {}, reportDays });
  });
  s.on("adminDailyInsights", (requestedDay, ack) => {
    if (typeof requestedDay === "function") { ack = requestedDay; requestedDay = null; }
    if (typeof ack !== "function") return;
    if (!s.data.admin) return ack({ ok: false });
    const generatedAt = Date.now(), today = brDay(generatedAt), day = requestedDay ?? today;
    if (typeof day !== "string" || !insightDayPattern.test(day) || day < INSIGHT_HISTORY_START || day > today) return ack({ ok: false });
    if (day === today) trackPeak(generatedAt);
    try {
      const report = readInsight(day);
      if (!report) return ack({ ok: false });
      ack({ ok: true, day, samples: Object.entries(report.samples).map(([at, values]) => [Number(at), ...values]),
        peaks: report.peaks, now: report.lastObserved, generatedAt, lastObservedAt: report.lastObservedAt, archived: day !== today });
    } catch (error) {
      console.error("Falha ao ler o relatório diário:", error.message);
      ack({ ok: false });
    }
  });
  let pollVoter;
  function sendSelection() {
    if (site.poll && pollVoter) s.emit("pollSelection", {
      id: site.poll.id, choice: site.poll.votes[pollVoter] ?? null
    });
  }
  s.on("pollSubscribe", key => {
    if (!pollVoter && typeof key === "string" && /^[a-f0-9]{32}$/.test(key)) pollVoter = digest(key).toString("hex");
    s.emit("sitePoll", publicPoll(site.poll));
    sendSelection();
  });
  s.on("pollVote", payload => {
    const { id, choice } = payload || {};
    const poll = site.poll;
    if (!pollVoter || !pollIsOpen(poll) || poll.id !== id || !Number.isInteger(choice) ||
        choice < 0 || choice >= poll.options.length || Object.hasOwn(poll.votes, pollVoter)) return s.emit("pollVoteResult", false);
    const updated = { ...poll, votes: { ...poll.votes, [pollVoter]: choice } };
    if (!commit({ ...site, poll: updated }, "pollVoteResult")) return;
    sendSelection();
    io.emit("sitePoll", publicPoll(updated));
    s.emit("pollVoteResult", true);
  });
  s.on("adminPublishPoll", payload => {
    if (!s.data.admin) return;
    const question = bounded(payload?.question, 140);
    const choices = payload?.options;
    const minutes = payload?.minutes;
    if (!question || pollIsOpen(site.poll) || !Number.isInteger(minutes) || minutes < 1 || minutes > 10080 || !Array.isArray(choices) || choices.length < 2 || choices.length > 5 ||
        choices.some(option => typeof option !== "string" || !option.trim() || option.trim().length > 80)) {
      return s.emit("adminPollResult", false);
    }
    const options = choices.map(option => option.trim());
    if (new Set(options.map(option => option.toLowerCase())).size !== options.length) return s.emit("adminPollResult", false);
    const poll = { id: randomBytes(12).toString("hex"), question, options, open: true, endsAt: Date.now() + minutes * 60000, votes: {} };
    if (!commit({ ...site, poll }, "adminPollResult")) return;
    schedulePollEnd();
    io.emit("sitePoll", publicPoll(poll));
    s.emit("adminPollResult", true);
  });
  s.on("adminClosePoll", id => {
    if (!s.data.admin) return;
    if (!pollIsOpen(site.poll) || site.poll.id !== id) return s.emit("adminPollResult", false);
    const poll = { ...site.poll, open: false };
    if (!commit({ ...site, poll }, "adminPollResult")) return;
    schedulePollEnd();
    io.emit("sitePoll", publicPoll(poll));
    s.emit("adminPollResult", true);
  });
  s.on("adminNotice", payload => {
    if (!s.data.admin) return;
    const title = bounded(payload?.title, 80);
    const description = bounded(payload?.description, 600);
    if (payload !== null && (!title || !description)) return s.emit("adminSaved", false);
    const minutes = payload?.minutes ?? 0;
    if (![0, 15, 60, 360, 1440, 10080].includes(minutes)) return s.emit("adminSaved", false);
    const notice = payload === null ? null : { title, description, minutes, endsAt: minutes ? Date.now() + minutes * 60000 : null };
    if (!commit({ ...site, notice }, "adminSaved")) return;
    scheduleNoticeEnd();
    io.emit("notice", notice);
    s.emit("adminSaved", true);
  });
  s.on("adminOvr", payload => {
    if (!s.data.admin) return;
    const { theme, index, rating } = payload || {};
    const player = typeof theme === "string" && Object.hasOwn(DATA, theme) && Number.isInteger(index) && DATA[theme].players[index];
    if (!player || !Number.isInteger(rating) || rating < 1 || rating > MAX_OVR) return s.emit("adminSaved", false);
    const overrides = { ...site.overrides, [playerKey(theme, index)]: rating };
    if (!commit({ ...site, overrides }, "adminSaved")) return;
    player.r = rating;
    catalogJson = undefined;
    io.sockets.sockets.forEach(client => { if (client.data.admin) client.emit("adminPlayers", adminPlayers()); });
    s.emit("adminSaved", true);
  });
  let lastFeedback = 0;
  s.on("feedback", payload => {
    const message = bounded(payload?.message, 1200);
    const name = bounded(payload?.name, 40) || "Anônimo";
    if (!message || Date.now() - lastFeedback < 3000 || rateLimit(feedbackAttempts, ip, 60, 60000) ) return s.emit("feedbackResult", false);
    const feedback = [{ id: randomBytes(16).toString("hex"), name, message, date: Date.now() }, ...site.feedback].slice(0, 1000);
    if (!commit({ ...site, feedback }, "feedbackResult")) return;
    lastFeedback = Date.now();
    s.emit("feedbackResult", true);
    io.sockets.sockets.forEach(client => { if (client.data.admin) client.emit("adminFeedback", feedback); });
  });
  // denúncia de alguém da sala: aparece no painel admin, na parte de denúncias
  s.on("report", (payload, reply) => {
    const done = ok => { if (typeof reply === "function") reply(ok); };
    const x = ctx(); if (!x || !payload || typeof payload !== "object") return done(false);
    const { r, m } = x, reason = bounded(payload.reason, 500);
    const target = typeof payload.target === "string" && r.members.find(t => t.sid === payload.target);
    if (!target || target === m || !reason || reason.length < 3) return done(false);
    if (Date.now() - (m.lastReport || 0) < 30000 || rateLimit(reportAttempts, ip, 5, 600000)) return done("wait");
    const loginOf = member => futuryAuth.identity(site, member.ftToken)?.nick;
    const said = (r.chat || []).filter(c => !c.system && c.name === target.name).slice(-5).map(c => "“" + String(c.sticker ? "[figurinha]" : c.text).slice(0, 120) + "”");
    const who = target.name + (loginOf(target) ? " (conta " + loginOf(target) + ")" : " (convidado)");
    const message = "Contra: " + who + " · Sala " + r.code + "\nMotivo: " + reason + (said.length ? "\nÚltimas mensagens: " + said.join(" ") : "");
    const entry = { id: randomBytes(16).toString("hex"), name: m.name + (loginOf(m) ? " (" + loginOf(m) + ")" : ""), message: message.slice(0, 1200), date: Date.now(), report: true };
    const reports = [entry, ...site.reports].slice(0, 1000);
    try { saveSite({ ...site, reports }); } catch (error) { console.error("Falha ao salvar denúncia:", error.message); return done(false); }
    m.lastReport = Date.now();
    io.sockets.sockets.forEach(client => { if (client.data.admin) client.emit("adminReports", reports); });
    done(true);
  });
  s.on("adminDeleteFeedback", (id, reply) => {
    if (typeof reply !== "function") return;
    if (!s.data.admin || typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)) return reply(false);
    const index = site.feedback.findIndex(item => item.id === id);
    if (index < 0) return reply(false);
    const feedback = site.feedback.slice();
    feedback.splice(index, 1);
    try {
      saveSite({ ...site, feedback });
    } catch (error) {
      console.error("Falha ao apagar feedback:", error.message);
      return reply(false);
    }
    io.sockets.sockets.forEach(client => { if (client.data.admin) client.emit("adminFeedback", feedback); });
    reply(true);
  });
  s.on("adminDeleteReport", (id, reply) => {
    if (typeof reply !== "function") return;
    if (!s.data.admin || typeof id !== "string" || !site.reports.some(item => item.id === id)) return reply(false);
    const reports = site.reports.filter(item => item.id !== id);
    try { saveSite({ ...site, reports }); } catch (error) { console.error("Falha ao apagar denúncia:", error.message); return reply(false); }
    io.sockets.sockets.forEach(client => { if (client.data.admin) client.emit("adminReports", reports); });
    reply(true);
  });
  s.on("adminClearReports", reply => {
    if (typeof reply !== "function") return;
    if (!s.data.admin) return reply(false);
    try { saveSite({ ...site, reports: [] }); } catch (error) { console.error("Falha ao apagar todas as denúncias:", error.message); return reply(false); }
    io.sockets.sockets.forEach(client => { if (client.data.admin) client.emit("adminReports", []); });
    reply(true);
  });
  s.on("adminClearFeedback", reply => {
    if (typeof reply !== "function") return;
    if (!s.data.admin) return reply(false);
    try {
      saveSite({ ...site, feedback: [] });
    } catch (error) {
      console.error("Falha ao apagar todos os feedbacks:", error.message);
      return reply(false);
    }
    io.sockets.sockets.forEach(client => { if (client.data.admin) client.emit("adminFeedback", []); });
    reply(true);
  });
  const officialFormat = theme => THEMES[theme]?.official || OFFICIAL_CF[theme];
  const OFFICIAL_CF = { laff: { days: 6, q: 6, fin: "wb", cls: "rep", total: 24 }, globals: { days: 6, q: 12, fin: "cr", cls: "mundial", total: 24 }, latam: { days: 16, q: 6, fin: "cr", cls: "latam", total: 18 }, br: { days: 14, q: 6, fin: "wb", cls: "top12", total: 14 }, ewc: { days: 2, q: 6, fin: "cr", cls: "ewc", total: 24 } };
  s.on("create", async payload => {
    let { name, open, theme, total, fmt, roomName, pickSeconds, password } = payload || {};
    if (ctx()) return;
    if (Object.keys(rooms).length >= 300) return s.emit("err", "busy");

    theme = typeof theme === "string" && Object.hasOwn(DATA, theme) ? theme : "br";
    if (THEMES[theme].locked) return s.emit("err", "theme_locked");
    open = open === true;
    if (!open && !validRoomPassword(password)) return s.emit("err", "room_password_invalid");
    let roomPassword;
    try {
      if (!open) {
        if (rateLimit(roomPasswordAttempts, "create:" + s.id, 6, 60000)) return s.emit("err", "room_password_rate");
        roomPassword = await hashRoomPassword(password);
      }
    } catch { return s.emit("err", "room_password_error"); }
    if (!s.connected || ctx()) return;
    if (Object.keys(rooms).length >= 300) return s.emit("err", "busy");
    const mode = isFFCM(theme) ? "4v4" : "br";
    const formats = FMTS[mode];
    fmt = formats.includes(fmt) ? fmt : formats[0];
    const c = mkCode();
    const baseCfg = {
      total: Math.max(fmt === "misto" ? 4 : 2, Math.min(cap(DATA[theme], fmt), Math.floor(+total) || 4)), days: 1, q: 6, fin: "wb",
      roomName: clean(roomName), mode, fmt, theme,
      pickSeconds: mode === "br" && PICK_SECONDS.includes(pickSeconds) ? pickSeconds : DEFAULT_PICK_SECONDS,
      hideMoney: false, hideOver: false, open: !!open
    };
    const official = fmt === "cf" && officialFormat(theme);
    if (official) {
      const { days, q, fin, cls, total } = official;
      Object.assign(baseCfg, { days, q, fin, cls });
      if (theme === "ewc" || THEMES[theme].official) baseCfg.total = total;
    }
    if (isFFCM(theme)) Object.assign(baseCfg, ffcmCfg(theme));
    if (theme === "nfa") Object.assign(baseCfg, NFA_WORLD_CONFIG);
    rooms[c] = { code: c, host: s.id, st: "lobby", members: [], cfg: baseCfg, teams: [], offers: [], roomPassword };
    enter(rooms[c], name);
  });
  // sandbox: termina o leilão na hora (para gravar vídeo): o que não foi leiloado vira sobra e completa os times
  s.on("needFull", () => { s.data.sent = {}; const x = ctx(); if (x) emitState(s, x.r, x.m); }); // o navegador perdeu a cópia: manda tudo de novo
  s.on("sandboxHandoff", async () => { if (!SANDBOX_MODE) return; io.emit("serverUpdate"); await handOff(); process.exit(0); }); // sandbox: testa a passagem das salas (salva em disco e desliga)
  s.on("sandboxSkipAuction", () => {
    const r = SANDBOX_MODE && host(); if (!r || r.st !== "auction" || r.sob) return;
    clearInterval(r.iv); clearTimeout(r.to);
    if (r.cur) r.left.push(r.cur.it); r.cur = null;
    while (r.idx < r.queue.length) r.left.push(r.queue[r.idx++]);
    finishRoster(r, "cards");
  });
  // Jogando sozinho contra bots, o técnico pode seguir com os quatro titulares e a comissão.
  s.on("skipToGame", () => {
    const x = ctx(); if (!x) return; const { r, m } = x, t = r.teams[m.tid];
    if (!t || t.sid !== s.id || !["auction", "sobras"].includes(r.st) || t.p.length < 4 || !t.c || !t.a || r.teams.some(o => o !== t && o.sid)) return;
    clearInterval(r.iv); clearTimeout(r.to); if (r.poll?.timer) clearTimeout(r.poll.timer); r.poll = null;
    if (r.cur) r.left.push(r.cur.it); r.cur = null;
    if (r.lots) { for (const l of r.lots) r.left.push(l.it); r.lots = null; r.lotEnd = null; }
    while (r.queue && r.idx < r.queue.length) r.left.push(r.queue[r.idx++]);
    finishRoster(r, "cards");
  });
  s.on("sandboxQuickBR", payload => {
    if (!SANDBOX_MODE || ctx()) return;
    let { name, theme, q } = payload || {};
    theme = typeof theme === "string" && Object.hasOwn(DATA, theme) ? theme : "globals";
    if (THEMES[theme].locked) return s.emit("err", "theme_locked");
    const D = DATA[theme], N = Math.min(12, cap(D)), noFormation = THEMES[theme].formation === false;
    const c = mkCode();
    const r = rooms[c] = { code: c, host: s.id, st: "lobby", members: [], cfg: {
      total: N, roomName: "SANDBOX BR", mode: "br", fmt: "pc", theme, hideMoney: false, hideOver: false, open: false
    }, teams: [], offers: [] };
    enter(r, name || "Você");
    const m = r.members[0];
    const used = new Set([m.logo]);
    const iglReq = theme === "ewc" && usesIgl(r) ? 1 : 0;
    const bots = sh(D.teams.map(t => t.n).filter(n => !used.has(n)));
    r.teams = [
      (m.tid = 0, { id: 0, name: m.name, logo: m.logo, sid: m.sid, budget: 100, p: [], c: null, a: null, iglReq }),
      ...Array.from({ length: N - 1 }, (_, i) => ({ id: i + 1, name: bots[i] || `Bot ${i + 1}`, logo: bots[i] || m.logo, ...newBot(), budget: 100, p: [], c: null, a: null, iglReq }))
    ];
    if (noFormation) r.teams.forEach(t => { t.noFormation = true; });
    const mkCard = (k, x) => ({ ...x, k, id: k + x.n + x.team, role: k == "p" ? x.role : k == "c" ? "COACH" : "ANALISTA" });
    r.left = sh([...D.players.map(x => mkCard("p", x)), ...D.coaches.map(x => mkCard("c", x)), ...D.analysts.map(x => mkCard("a", x))]);
    r.pool = [];
    fill(r);
    r.ch = mkBR(r, "pc", Number.isInteger(+q) && +q >= 1 && +q <= 6 ? +q : 3);
    r.st = "champ";
    startPick(r, 120);
  });
  s.on("join", async payload => {
    const { code, name, spectator, password } = payload || {};
    if (ctx()) return;
    const r = rooms[String(code || "").toUpperCase().trim()];
    if (!r) return s.emit("err", "noroom");
    const joinKey = kickKey(s.data.ftToken);
    if (joinKey && r.kicked?.[joinKey]) return s.emit("err", "kicked_room");
    if (!r.cfg.open) {
      const stored = r.roomPassword;
      if (!stored) return s.emit("err", "room_password_setup");
      if (typeof password !== "string" || !password) return s.emit("roomPasswordRequired", { code: r.code });
      if (rateLimit(roomPasswordAttempts, `join:${s.id}:${r.code}`, 8, 60000) ||
          rateLimit(roomPasswordAttempts, `address:${ip}:${r.code}`, 100, 60000)) return s.emit("err", "room_password_rate");
      let correct = false;
      try { correct = validRoomPassword(password) && await matchesRoomPassword(password, stored); }
      catch { return s.emit("err", "room_password_error"); }
      if (!s.connected || ctx()) return;
      if (rooms[r.code] !== r) return s.emit("err", "noroom");
      if (!r.cfg.open && (!correct || r.roomPassword !== stored)) {
        return s.emit("roomPasswordRequired", { code: r.code, incorrect: true });
      }
    }
    if (r.members.length >= 60) return s.emit("err", "full");
    if (spectator === true) return enter(r, name, true);
    if (r.st !== "lobby") {
      const team = availableTeam(r);
      if (!team) return s.emit("joinAsSpectator");
      return enter(r, name, false, team);
    }
    if (participants(r).length >= Math.min(r.cfg.total, roomCap(r))) return s.emit("err", "full"); // limite fixo: quem cria a sala escolhe
    enter(r, name);
  });
  s.on("roomPrivacy", async (payload, ack) => {
    const reply = code => { if (typeof ack === "function") ack({ ok: !code, code }); };
    const r = host();
    if (!r || typeof payload?.open !== "boolean") return reply("room_password_error");
    if (payload.open && r.rz) return reply("room_password_error"); // resenha nunca vira sala aberta
    if (payload.open) {
      r.cfg.open = true;
      delete r.roomPassword;
    } else {
      if (!validRoomPassword(payload.password)) return reply("room_password_invalid");
      if (rateLimit(roomPasswordAttempts, "change:" + s.id, 6, 60000)) return reply("room_password_rate");
      const prior = r.roomPassword, wasOpen = r.cfg.open;
      let stored;
      try { stored = await hashRoomPassword(payload.password); }
      catch { return reply("room_password_error"); }
      if (!s.connected || host() !== r || r.roomPassword !== prior || r.cfg.open !== wasOpen) return reply("room_password_error");
      r.roomPassword = stored;
      r.cfg.open = false;
    }
    reply();
    push(r);
  });
  // espectador vira técnico: na sala de espera, se ainda tem lugar; depois de começar, assume um time que ficou sem técnico (está com o computador)
  s.on("takeSeat", () => {
    const x = ctx(); if (!x || !x.m.spectator) return;
    const { r, m } = x;
    if (r.st === "lobby") {
      if (participants(r).length >= Math.min(r.cfg.total, roomCap(r))) return s.emit("err", "full");
      m.spectator = false; m.logo = freeLogo(r, m);
    } else {
      const t = availableTeam(r); if (!t) return s.emit("err", "full");
      m.spectator = false; claimTeam(r, m, t);
    }
    s.emit("session", { code: r.code, token: m.token, spectator: false });
    chatAdd(r, { system: true, name: m.name, text: "{0} saiu do modo espectador e virou técnico." });
    electHost(r);
    push(r);
  });
  s.on("kick", id => {
    const r=host(); if(!r || r.st!=="lobby" || typeof id!=="string" || id===s.id) return;
    const m=r.members.find(x=>x.sid===id); if(!m)return;
    clearTimeout(m.grace); r.members=r.members.filter(x=>x!==m); if(r.kickVote?.target===m.token)closeKickVote(r);
    const target=io.sockets.sockets.get(id); if(target){target.leave(r.code);target.data.room=null;target.emit("kicked");}
    chatAdd(r,{system:true,name: m.name, text: "{0} foi removido pelo líder."});push(r);
  });
  s.on("lead", id => { // o líder passa a liderança para outro técnico conectado da sala
    const r=host(); if(!r || typeof id!=="string" || id===s.id) return;
    const m=participants(r).find(x=>x.sid===id); if(!m || !io.sockets.sockets.has(id)) return;
    r.host=id; chatAdd(r,{system:true,name:m.name,text:"{0} agora é o líder da sala."}); push(r);
  });
  s.on("chat", value => {
    const x=ctx();if(!x || typeof value!=="string")return;
    const {r,m}=x, msg=value.trim().slice(0,300);if(!msg || Date.now()-(m.lastChat||0)<800)return;
    notePrepActivity(r, m);
    m.lastChat=Date.now();chatAdd(r,{name:m.name,logo:m.logo,text:msg,futury:memberBadge(m),badges:roomBadges(m)});if(r.st==="lobby")push(r);else io.to(r.code).emit("matchChat",r.chat.at(-1));
  });
  // figurinhas para zoar no chat: Apoiador Ultra e Mega
  s.on("sticker", id => {
    const x=ctx();if(!x || x.m.spectator || !STICKERS.includes(id))return;
    const {r,m}=x;if(planTier(memberPlan(m))<3 || Date.now()-(m.lastChat||0)<2500)return;
    notePrepActivity(r, m);
    m.lastChat=Date.now();chatAdd(r,{name:m.name,logo:m.logo,text:"",sticker:id,futury:memberBadge(m),badges:roomBadges(m)});if(r.st==="lobby")push(r);else io.to(r.code).emit("matchChat",r.chat.at(-1));
  });
  s.on("cfg", o => {
    if (!o || typeof o !== "object") return;
    const r = host(); if (!r || r.st != "lobby") return;
    if (typeof o.theme === "string" && Object.hasOwn(THEMES, o.theme) && THEMES[o.theme].locked) return s.emit("err", "theme_locked");
    const targetTheme = typeof o.theme === "string" && Object.hasOwn(THEMES, o.theme) ? o.theme : r.cfg.theme;
    const targetMode = isFFCM(targetTheme) ? "4v4" : "br";
    const targetFormat = isFFCM(targetTheme) ? ffcmCfg(targetTheme).fmt : targetTheme === "nfa" ? NFA_WORLD_CONFIG.fmt :
      FMTS[targetMode].includes(o.fmt) ? o.fmt : FMTS[targetMode].includes(r.cfg.fmt) ? r.cfg.fmt : FMTS[targetMode][0];
    const targetCapacity = isFFCM(targetTheme) ? ffcmCfg(targetTheme).total : targetTheme === "nfa" ? NFA_WORLD_CONFIG.total : cap(DATA[targetTheme], targetFormat);
    const themeChanged = targetTheme !== r.cfg.theme && participants(r).length <= targetCapacity;
    if (themeChanged) r.cfg.theme = targetTheme;
    const mode = isFFCM(r.cfg.theme) ? "4v4" : "br";
    if (r.cfg.mode !== mode) {
      r.cfg.mode = mode;
      r.cfg.fmt = FMTS[mode][0];
    }
    if (FMTS[r.cfg.mode].includes(o.fmt)) r.cfg.fmt=o.fmt;
    if (Number.isInteger(o.bidSeconds) && o.bidSeconds >= 5 && o.bidSeconds <= 10) r.cfg.bidSeconds = o.bidSeconds;
    const megaHost = memberPlan(r.members.find(x => x.sid === s.id)) === "mega";
    if (megaHost && BUDGETS.includes(o.budget)) r.cfg.budget = o.budget;
    if (megaHost && Array.isArray(o.mix) && o.mix.length <= 2) r.cfg.mix = [...new Set(o.mix.filter(id => typeof id === "string" && mixable(id) && id !== r.cfg.theme))].slice(0, 2);
    if (!mixable(r.cfg.theme)) r.cfg.mix = [];
    else r.cfg.mix = mixOf(r.cfg);
    if (r.cfg.mode === "br" && PICK_SECONDS.includes(o.pickSeconds)) r.cfg.pickSeconds = o.pickSeconds;
    if (r.cfg.mode === "br" && typeof o.geraEnabled === "boolean") r.cfg.geraEnabled = o.geraEnabled;
    if (o.total != null) r.cfg.total = Math.max(r.cfg.fmt === "misto" ? 4 : 2, participants(r).length, Math.floor(+o.total) || 1);
    r.cfg.total = Math.min(cap(dat(r), r.cfg.fmt), r.cfg.total); // sair da Classificatória + Final volta ao limite de 12
    if (r.cfg.fmt === "misto") r.cfg.total = Math.max(4, r.cfg.total);
    if (Number.isInteger(+o.days) && +o.days >= 1 && +o.days <= 16) r.cfg.days = +o.days; // rodadas (dias)
    if (Number.isInteger(+o.q) && +o.q >= 1 && +o.q <= 24) r.cfg.q = +o.q; // quedas por dia
    if (FINS.includes(o.fin)) r.cfg.fin = o.fin; // tipo da final da Classificatória + Final
    if (o.cls !== "ewc" && Object.hasOwn(PHASES, o.cls)) r.cfg.cls = o.cls;
    // escolher Classificatória + Final já monta o regulamento oficial do campeonato do tema
    if (o.fmt === "cf" && officialFormat(r.cfg.theme)) { const { days, q, fin, cls, total } = officialFormat(r.cfg.theme); Object.assign(r.cfg, { days, q, fin, cls, total: Math.max(participants(r).length, Math.min(total, cap(dat(r), "cf"))) }); }
    if (o.hideOver != null) r.cfg.hideOver = !!o.hideOver;
    if (themeChanged) { participants(r).forEach(m => { m.logo = null; }); participants(r).forEach(m => { m.logo = freeLogo(r, m); }); }
    if (r.cfg.fmt === "cf" && r.cfg.theme === "ewc") Object.assign(r.cfg, OFFICIAL_CF.ewc);
    else if (r.cfg.fmt === "cf" && THEMES[r.cfg.theme].official) {
      const { days, q, fin, cls, total } = THEMES[r.cfg.theme].official;
      Object.assign(r.cfg, { days, q, fin, cls, total });
    } else if (r.cfg.cls === "ewc" || r.cfg.cls === "asiaFall" || r.cfg.cls === "mena") {
      if (r.cfg.fmt === "cf" && OFFICIAL_CF[r.cfg.theme]) Object.assign(r.cfg, OFFICIAL_CF[r.cfg.theme]);
      else r.cfg.cls = "top12";
    }
    if (isFFCM(r.cfg.theme)) Object.assign(r.cfg, ffcmCfg(r.cfg.theme));
    if (r.cfg.theme === "nfa") Object.assign(r.cfg, NFA_WORLD_CONFIG);
    push(r);
  });
  s.on("badge", logo => { const x = ctx(); if (!x || x.m.spectator || x.r.st != "lobby") return; const { r, m } = x; if (/^escudo[01]$/.test(logo)) { const a = futuryAuth.identity(site, m.ftToken), slot = +logo.slice(-1); if (a?.shields?.[slot] && activeSupportPlan(a) === "mega") { m.logo = "escudo:" + futuryAuth.shieldId(a, slot); push(r); } return; } if (dat(r).teams.some(t => t.n == logo) && !r.members.some(y => y != m && y.logo == logo)) { m.logo = logo; push(r); } });
  s.on("hideMoney", v => { const x = ctx(); if (!x || x.m.spectator) return; x.m.hideMoney = v === true; if (x.r.st === "lobby" || x.r.st === "auction") push(x.r); else pushSelf(x.r, x.m); });
  s.on("ready", () => { const x = ctx(); if (!x || x.m.spectator || x.r.st != "lobby") return; x.m.ready = !x.m.ready; push(x.r); });
  s.on("kickVote", payload => {
    const x = ctx(); if (!x || x.m.spectator || !payload || typeof payload !== "object") return;
    const { r, m } = x;
    if (typeof payload.start === "string") {
      if (r.kickVote) return s.emit("err", "kick_vote_busy");
      const target = r.members.find(t => t.sid === payload.start);
      if (!target || target === m) return;
      const now = Date.now();
      if (now - (m.lastKickVote || 0) < KICK_VOTE_MS || (r.kickRetry?.[target.token] || 0) > now) return s.emit("err", "kick_vote_wait");
      const voters = kickVoters(r, target);
      if (voters.length < kickNeeded(voters.length)) return s.emit("err", "kick_vote_few");
      m.lastKickVote = now;
      const id = randomBytes(10).toString("hex");
      r.kickVote = { id, target: target.token, name: target.name, by: m.name, yes: new Set([m.token]), no: new Set(), ends: now + KICK_VOTE_MS };
      r.kickVote.timer = setTimeout(() => { if (rooms[r.code] !== r || r.kickVote?.id !== id) return; if (!settleKickVote(r, true)) refreshRoom(r); }, KICK_VOTE_MS);
      chatAdd(r, { system: true, name: target.name, text: "Votação aberta para tirar {0} da sala." });
      if (!settleKickVote(r)) refreshRoom(r);
      return;
    }
    const v = r.kickVote;
    if (!v || payload.id !== v.id || typeof payload.yes !== "boolean" || m.token === v.target) return;
    (payload.yes ? v.yes : v.no).add(m.token); (payload.yes ? v.no : v.yes).delete(m.token);
    if (!settleKickVote(r)) refreshRoom(r);
  });
  s.on("startVote", payload => {
    const x = ctx(); if (!x || x.m.spectator || typeof payload?.yes !== "boolean") return;
    const {r, m} = x, vote = r.startVote;
    if (!vote || payload.id !== vote.id || vote.target !== startVoteTarget(r) || vote.votes.has(m.token) === payload.yes) return;
    if (payload.yes) vote.votes.add(m.token);
    else vote.votes.delete(m.token);
    push(r);
  });
  s.on("start", force => {
    const r = host(); if (!r || r.st != "lobby") return;
    if (THEMES[r.cfg.theme]?.locked) return s.emit("err", "theme_locked");
    const players = participants(r);
    const ready = players.filter(m => m.ready && io.sockets.sockets.has(m.sid)).length;
    if (force === true ? ready <= players.length / 2 : ready !== players.length) {
      return s.emit("err", force === true ? "majority" : "notready");
    }
    if(r.cfg.total>roomCap(r)) return s.emit("err","format");
    startAuction(r);
  });
  const matchesCard = (r, payload) => payload?.idx === r.idx && payload?.extra === !!r.sob;
  s.on("bid", payload => {
    const x = ctx(); if (!x) return; const { r, m } = x, c = r.cur, t = r.teams[m.tid];
    if (r.lots && payload?.lot != null) { // Multileilão: lance num dos 4 lotes da rodada
      const l = r.lots[payload.lot], amount = Math.floor(+payload.amount);
      if (r.st != "auction" || Date.now() >= r.lotEnd || !l || !t || payload.round !== r.round || !(amount > l.bid) || amount > lotRoom(r, t, l) || !canBid(t, l.it) || l.by == t || l.pass.has(t.id)) return;
      return lotBid(r, t, l, amount);
    }
    const request = payload && typeof payload === "object";
    if (request && !matchesCard(r, payload)) return;
    const amount = Math.floor(+(request ? payload.amount : payload));
    if (r.st != "auction" || !c || !t || !(amount > c.bid) || amount > maxBid(t) || !canBid(t, c.it) || c.by == t || c.pass.has(t.id)) return;
    bid(r, t, amount);
  });
  s.on("pass", payload => {
    const x = ctx(); if (!x) return; const { r, m } = x, c = r.cur, t = r.teams[m.tid];
    if (r.lots && payload?.all === true) {
      if (r.st !== "auction" || !t || payload.round !== r.round || Date.now() >= r.lotEnd || r.lots.every(lot => lot.pass.has(t.id))) return;
      for (const lot of r.lots) lot.pass.add(t.id);
      if (allPeoplePassedLots(r)) return closeLots(r);
      pushLots(r, null, t);
      return;
    }
    if (r.lots && payload?.lot != null) { const l = r.lots[payload.lot]; if (Date.now() < r.lotEnd && l && t && payload.round === r.round && l.by != t && !l.pass.has(t.id)) { l.pass.add(t.id); pushLots(r, null, t); } return; }
    if (r.st != "auction" || !c || !t || c.by == t || !mayBid(r, t, c.it) || (payload && !matchesCard(r, payload))) return;
    if (c.pass.has(t.id)) return;
    c.pass.add(t.id); pushBid(r);
  });
  s.on("sobOut", slot => { // Multileilão: marca (ou desmarca) a carta do time que sai se você ganhar a próxima
    const x = ctx(); if (!x) return; const { r, m } = x, t = r.teams[m.tid];
    if (!t || r.st != "auction" || !r.sob) return;
    if (slot == null || slot === t.out) t.out = null;
    else if (Number.isInteger(slot) && slot >= 0 && slot < t.p.length) t.out = slot;
    else if ((slot === "c" || slot === "a") && t[slot]) t.out = slot;
    else return;
    push(r);
  });
  s.on("swap", payload => {
    let { i, j } = payload || {}; // troca a posição de dois jogadores do seu time (titulares 0-3, reserva 4)
    const x = ctx(); if (!x) return; const { r, m } = x, t = r.teams[m.tid]; i = +i; j = +j;
    const c = r.ch;
    const playing = c?.mode === "4v4" ? c.live?.cs?.some(match => match.a === m.tid || match.b === m.tid) : !!c?.live;
    if (!t || !["auction", "squad", "champ"].includes(r.st) || (r.st === "champ" && (playing || c.si >= c.S.length))) return;
    if (!(Number.isInteger(i) && Number.isInteger(j) && i >= 0 && j >= 0 && i < t.p.length && j < t.p.length && i != j)) return;
    if (ewcStartingIglRequired(r) && r.st !== "auction") {
      const lineup = t.p.map((player, index) => index === i ? t.p[j] : index === j ? t.p[i] : player);
      if (!hasStartingIgl(lineup)) return s.emit("err", "igl_starting");
    }
    [t.p[i], t.p[j]] = [t.p[j], t.p[i]]; t.arr = 1; t.out = null;
    notePrepActivity(r, m);
    if (r.st === "champ") pushSelf(r, m);
    else if (r.st === "squad") { pushSelf(r, m); emitSquadStrengths(r, m); }
    else push(r);
  });
  s.on("formation", f => { // escolhe a formação do seu time (null = automática)
    const x = ctx(); if (!x) return; const { r, m } = x, t = r.teams[m.tid];
    if (!t || !["auction", "squad", "champ"].includes(r.st)) return;
    if (r.st === "champ") {
      const c = r.ch;
      const preparing = c.mode === "br" && c.pick && Date.now() < c.pick.until;
      if (c.si >= c.S.length || c.live || (c.busy && !preparing)) return;
    }
    if (!FORMS_ON || t.noFormation || (f != null && !FORMS[f])) return;
    t.f = f || null;
    notePrepActivity(r, m);
    if (r.st === "champ") pushSelf(r, m);
    else if (r.st === "squad") { pushSelf(r, m); emitSquadStrengths(r, m); }
    else push(r);
  });
  s.on("style", v => { // estilo de jogo do seu time (null = misto)
    const x = ctx(); if (!x) return; const { r, m } = x, t = r.teams[m.tid];
    if (!t || !["auction", "squad", "champ"].includes(r.st) || (r.st == "champ" && r.ch.si >= r.ch.S.length)) return;
    if (v != null && !STYLES[v]) return;
    t.sty = v || null;
    notePrepActivity(r, m);
    if (r.st === "champ") pushSelf(r, m);
    else if (r.st === "squad") pushSelf(r, m);
    else push(r);
  });
  s.on("coinPrio", v => { // prioridade das moedas do seu time (null = equilibrado)
    const x = ctx(); if (!x) return; const { r, m } = x, t = r.teams[m.tid];
    if (!t || !["auction", "squad", "champ"].includes(r.st) || (r.st == "champ" && r.ch.si >= r.ch.S.length)) return;
    if (v != null && !COIN_PRIOS.includes(v)) return;
    t.cp = v || null;
    notePrepActivity(r, m);
    if (r.st === "champ") pushSelf(r, m);
    else if (r.st === "squad") pushSelf(r, m);
    else push(r);
  });
  s.on("postAuctionVote", choice => {
    const x = ctx();
    if (!x || x.r.st !== "sobras" || x.m.spectator || !["auction", "trade"].includes(choice)) return;
    if (Date.now() >= x.r.poll.end) return updatePoll(x.r, true);
    x.r.poll.votes.set(x.m.token, choice);
    updatePoll(x.r);
  });
  s.on("trade", payload => {
    const { i, to, j } = payload || {};
    const x = ctx(); if (!x || x.r.st !== "squad" || x.r.postMode !== "trade") return;
    const { r, m } = x, a = r.teams[m.tid], b = Number.isInteger(to) && r.teams[to];
    if (!a || !b || a === b) return;
    const give = tradeCard(a, i), want = tradeCard(b, j);
    if (!give || !want || give.k !== want.k) return;
    if (give.k === "p" && (!keepsIgl(a, i, want) || !keepsIgl(b, j, give) ||
        !keepsEwcStartingIgl(r, a, i, want) || !keepsEwcStartingIgl(r, b, j, give))) return s.emit("err", "igl_trade");
    if (!b.sid) {
      if (give.r < want.r) return s.emit("err", "tradeno");
      swapTrade(r, a, i, b, j);
      pushSelf(r, m); emitSquadStrengths(r, m);
    } else {
      if (r.offers.some(f => f.from===a.id && f.to===b.id && f.gid===give.id && f.wid===want.id)) return;
      r.offers.push({ id: ++r.oid, from: a.id, to: b.id, gid: give.id, wid: want.id });
      pushTeams(r, [a.id, b.id]);
    }
  });
  s.on("tradeans", payload => {
    const { id, ok } = payload || {};
    const x = ctx(); if (!x || x.r.st !== "squad" || x.r.postMode !== "trade") return;
    const { r, m } = x;
    const f = r.offers.find(o => o.id === id && (o.to === m.tid || o.from === m.tid));
    if (!f) return;
    r.offers = r.offers.filter(o => o !== f);
    let swapped = false;
    if (ok === true && f.to === m.tid) {
      const a = r.teams[f.from], b = r.teams[f.to];
      const i = tradeSlot(a, f.gid), j = tradeSlot(b, f.wid);
      const give = tradeCard(a, i), want = tradeCard(b, j);
      if (give && want && give.k === want.k) {
        swapped = swapTrade(r, a, i, b, j);
        if (!swapped) s.emit("err", "igl_trade");
      }
    }
    pushTeams(r, [f.from, f.to]);
    if (swapped) emitSquadStrengths(r, null);
  });
  s.on("champ", () => { const r = host(); if (r) startSquadChamp(r, s); });
  s.on("play", () => { const r = host(); if (r && r.st == "champ") play(r); });
  s.on("speed", v => { const r = host(); if (r && setSpeed(r, v)) push(r); }); // anfitrião muda a velocidade do mapa
  s.on("draft", choice => { // picks e bans: o técnico escolhe na vez do time dele
    const x = ctx(), id = typeof choice === "string" ? choice : choice?.id;
    if (!x || typeof id !== "string") return;
    const { r, m } = x, c = r.ch; if (r.st !== "champ" || !c?.draft || m.spectator || !(m.tid >= 0)) return;
    const d = c.draft.list.find(d => d.step < DRAFT_ORDER.length && (DRAFT_ORDER[d.step][0] ? d.b : d.a) === m.tid);
    if (typeof choice !== "string" && (choice.stage !== c.si || choice.mapNo !== d?.mapNo || choice.step !== d?.step)) return;
    if (d && draftApply(d, id)) push(r);
  });
  s.on("draftSwap", choice => {
    const x = ctx();
    if (!x || !choice) return;
    const { r, m } = x, c = r.ch, { stage, mapNo, i, j } = choice;
    if (r.st !== "champ" || c?.mode !== "4v4" || !c.draft || m.spectator || stage !== c.si) return;
    if (!Number.isInteger(i) || !Number.isInteger(j) || i < 0 || j < 0 || i > 3 || j > 3 || i === j) return;
    const d = c.draft.list.find(item => item.mapNo === mapNo && (item.a === m.tid || item.b === m.tid));
    if (d?.doneAt && Date.now() - d.doneAt >= DRAFT_SETUP_MS) return;
    const side = d?.picks[d.b === m.tid ? 1 : 0];
    if (!side?.[i] || !side[j]) return;
    [side[i], side[j]] = [side[j], side[i]];
    push(r);
  });
  s.on("csReady", choice => {
    const x = ctx();
    if (!x || !choice) return;
    const { r, m } = x, c = r.ch;
    if (r.st !== "champ" || c?.mode !== "4v4" || !c.draft || m.spectator || choice.stage !== c.si) return;
    const d = c.draft.list.find(item => item.mapNo === choice.mapNo && (item.a === m.tid || item.b === m.tid));
    if (!d || d.step < DRAFT_ORDER.length || d.ready?.includes(m.tid)) return;
    (d.ready ||= []).push(m.tid);
    draftTick(r, c, true);
  });
  // no meio da queda: { kind: "barr", i } abre barracão, { kind: "radio" } compra rádio
  s.on("liveAct", (a, ack) => {
    const reply = result => { if (typeof ack === "function") ack(!!result); };
    const x = ctx(); if (!x || !a || typeof a !== "object") return reply(false); const { r, m } = x, c = r.ch;
    if (r.st !== "champ" || c?.mode !== "br" || !c.live || !c.liveAct || m.spectator || !(m.tid >= 0)) return reply(false);
    let o = null;
    if (a.kind === "barr") { if (!Number.isInteger(a.i) || !c.live.barr?.[a.i]) return reply(false); o = a.i; }
    else if (!["radio", "gera", "geraUse", "reroute"].includes(a.kind)) return;
    let rerouteKey = null;
    if (a.kind === "reroute") {
      const spare = spareLeft(r, m).left > 0, left = spare ? { spare: true } : rerouteLeft(r, m); // gasta primeiro a sobra da rotação
      if (!left || !Number.isFinite(a.x) || !Number.isFinite(a.y)) return reply(false);
      o = { x: Math.round(clampPct(a.x) * 100) / 100, y: Math.round(clampPct(a.y) * 100) / 100 };
      if (isDead(c.live.map, o)) return reply(false);
      rerouteKey = left.spare ? "spare" : left.key;
    }
    if (a.kind === "gera" && a.requestId !== undefined) {
      if (typeof a.requestId !== "string" || !/^[a-f0-9]{32}$/.test(a.requestId) || a.room !== r.code || a.round !== c.si) return reply(false);
      o = { requestId: a.requestId };
    }
    if (a.kind === "geraUse") {
      if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) return reply(false);
      o = { x: clampPct(a.x), y: clampPct(a.y) };
    }
    const ok = c.liveAct(m.tid, a.kind, o);
    if (ok && rerouteKey === "spare") (c.live.spareUsed ||= {})[m.tid] = (c.live.spareUsed[m.tid] || 0) + 1;
    else if (ok && rerouteKey) (c.rerouteUsed ||= {})[rerouteKey] = (c.rerouteUsed[rerouteKey] || 0) + 1;
    reply(ok);
    if (ok || a.kind === "barr") { pushSelf(r, m); emitLivePatch(r, m); }
  });
  s.on("drop", (spot, ack) => {
    const reply = value => { if (typeof ack === "function") ack(value); };
    const x = ctx(); if (!x || !spot || typeof spot !== "object") return reply({ok:false});
    const { r, m } = x, c = r.ch;
    if (r.st !== "champ" || c?.mode !== "br" || !c.pick || c.live || c.si >= c.S.length ||
        Date.now() >= c.pick.until || m.spectator || !(m.tid >= 0)) return reply({ok:false});
    if ((spot.room !== undefined && spot.room !== r.code) ||
        (spot.round !== undefined && spot.round !== c.si)) return reply({ok:false});
    const ids = stageIds(c, c.S[c.si]); if (ids && !ids.includes(m.tid)) return reply({ok:false});
    const list = [...(c.rots?.[m.tid] || [])];
    let isPrivate = false;
    if (spot.kind === "rotUndo") { list.pop(); c.rots = { ...(c.rots || {}), [m.tid]: list }; isPrivate = true; }
    else if (spot.kind === "ready") { if (!c.drops?.[m.tid]) return reply({ok:false}); c.ready = { ...(c.ready || {}), [m.tid]: true }; }
    else if (spot.kind === "radio") {
      const enabled = typeof spot.enabled === "boolean" ? spot.enabled : !c.preRadio?.[m.tid];
      const map = mapFor(c.si + 1);
      if (enabled && !callHasRadioCoins(map, c.drops?.[m.tid])) return reply({ok:false});
      c.preRadio = { ...(c.preRadio || {}), [m.tid]: enabled };
      notePrepActivity(r, m);
      const { radioSafe } = prepRadioView(c, m.tid, map, zoneFor(c));
      reply({ok:true, enabled, radioSafe});
      return pushSelf(r, m);
    } // rádio encomendado: compra sozinho assim que o time tiver moedas
    else {
      if (!Number.isFinite(spot.x) || !Number.isFinite(spot.y)) return reply({ok:false});
      const p = { x: clampPct(spot.x), y: clampPct(spot.y) };
      if (isDead(mapFor(c.si + 1), p)) return reply({ok:false}); // zona morta: não dá para cair nem rotacionar lá
      if (spot.kind === "rot") { if (!c.drops?.[m.tid] || list.length >= MAX_ROT) return reply({ok:false}); list.push(p); c.rots = { ...(c.rots || {}), [m.tid]: list }; isPrivate = true; }
      else if (!c.drops?.[m.tid]) c.drops = { ...(c.drops || {}), [m.tid]: p }; // a call só pode ser escolhida uma vez
      else return reply({ok:false});
    }
    notePrepActivity(r, m);
    pushSelf(r, m);
    reply({ok:true});
    if (!isPrivate) emitPickUpdate(r, m);
    pickDone(r, c);
  });
  s.on("auto", o => { const r = host(); if (r && r.st == "champ") { const c = r.ch; c.auto = 1; c.autoDay = o?.day && c.S[c.si]?.day != null ? c.S[c.si].day : null; if (c.pick) endPick(r, c); else play(r); } });
  s.on("pauseAuto", () => { const r = host(); if (r && r.st == "champ") { r.ch.auto = 0; r.ch.autoDay = null; r.ch.nextAt = null; clearTimeout(r.ch.nextTimer); push(r); } });
  s.on("again", () => { const r = host(); if (!r) return; delete r.rz; clearInterval(r.iv); clearTimeout(r.to); clearTimeout(r.poll?.timer); r.poll = null; clearTimeout(r.ch?.nextTimer); clearTimeout(r.ch?.pickTimer); clearInterval(r.ch?.draftIv); r.st = "lobby"; r.teams = []; r.ch = null; r.offers = []; r.members.forEach(m => { delete m.tid; m.ready = false; }); push(r); });
  s.on("disconnect", () => {
    const x = ctx(); if (!x) return; const { r, m } = x;
    const old = s.id;
    m.grace = setTimeout(() => { if (m.sid === old && r.members.includes(m)) removeMember(r, m); }, 5 * 60 * 1000);
    electHost(r);
    if (!settleKickVote(r)) push(r);
  });
});
// ---------- passagem das salas para a versão nova (atualização sem parar a partida) ----------
// Na troca de versão o Railway liga a nova, manda o tráfego para ela e avisa a antiga com SIGTERM. A antiga congela os
// cronômetros, empacota as salas (com Map/Set e referências) e manda para a nova; os jogadores reconectam e voltam à mesma sala.
const HANDOFF_KEY = process.env.HANDOFF_KEY || process.env.ADMIN_PASSWORD || (SANDBOX_MODE ? "sandbox" : "");
const handoffSig = body => createHmac("sha256", HANDOFF_KEY).update(body).digest("hex");
const HANDOFF_FILE = path.join(storeDir, "handoff.json");
let handingOff = false;
function packState(root) {
  const ids = new Map(); let n = 0;
  const enc = v => {
    if (v === null || typeof v !== "object") return typeof v === "function" || typeof v === "symbol" || typeof v === "bigint" ? undefined : v;
    const cn = v.constructor?.name; if (cn === "Timeout" || cn === "Immediate" || cn === "Socket" || cn === "Server") return undefined;
    if (ids.has(v)) return { $r: ids.get(v) };
    const id = n++; ids.set(v, id);
    if (Array.isArray(v)) return { $i: id, $a: v.map(x => { const e = enc(x); return e === undefined ? null : e; }) };
    if (v instanceof Map) return { $i: id, $m: [...v].map(([k, x]) => [enc(k), enc(x)]) };
    if (v instanceof Set) return { $i: id, $s: [...v].map(enc) };
    if (v instanceof Date) return { $i: id, $d: +v };
    const o = {}; for (const k in v) { const e = enc(v[k]); if (e !== undefined) o[k] = e; } return { $i: id, $o: o };
  };
  return enc(root);
}
function unpackState(p) {
  const ids = [];
  const dec = v => {
    if (v === null || typeof v !== "object") return v;
    if ("$r" in v) return ids[v.$r];
    if ("$a" in v) { const a = ids[v.$i] = []; for (const x of v.$a) a.push(dec(x)); return a; }
    if ("$m" in v) { const m = ids[v.$i] = new Map(); for (const [k, x] of v.$m) m.set(dec(k), dec(x)); return m; }
    if ("$s" in v) { const st = ids[v.$i] = new Set(); for (const x of v.$s) st.add(dec(x)); return st; }
    if ("$d" in v) return ids[v.$i] = new Date(v.$d);
    const o = ids[v.$i] = {}; for (const k in v.$o) o[k] = dec(v.$o[k]); return o;
  };
  return dec(p);
}
function stopRoomTimers(r) {
  clearInterval(r.iv); clearTimeout(r.to); clearTimeout(r.poll?.timer);
  const c = r.ch; if (c) { clearTimeout(c.liveTimer); clearTimeout(c.nextTimer); clearTimeout(c.pickTimer); clearTimeout(c.prepAfkTimer); clearInterval(c.draftIv); (botTimers.get(c) || []).forEach(clearTimeout); }
  for (const m of r.members) clearTimeout(m.grace);
  if (r.kickVote) { clearTimeout(r.kickVote.timer); r.kickVote = null; }
}
// religa os cronômetros de uma sala recebida (os horários de fim são absolutos, então continuam de onde pararam)
function rearmRoom(r) {
  r.startVote = null;
  const isClashSquad = r.cfg.mode === "4v4";
  const isEwc = r.cfg.theme === "ewc";
  if (isClashSquad || isEwc) {
    const requireIgl = usesIgl(r);
    // As cartas compradas e os lotes sobrevivem à publicação com os campos antigos.
    const ewcPlayers = isEwc ? new Map(dat(r).players.map(player => ["p" + player.n + player.team, player])) : null;
    const refreshCard = card => {
      if (card?.k === "p" && ewcPlayers && !card.fictional) {
        const player = ewcPlayers.get(card.id);
        if (player) {
          card.role = player.role;
          clearCardIgl(card);
          if (!isClashSquad && (player.igl || card.assignedIgl)) card.igl = player.igl || 1;
          if (!isClashSquad && (player.iglAlt || card.assignedIgl)) card.iglAlt = player.iglAlt || 1;
        }
      }
      if (isClashSquad) clearCardIgl(card);
    };
    for (const team of r.teams) {
      team.iglReq = requireIgl ? 1 : 0;
      team.p.forEach(refreshCard);
      if (isEwc && (team.p.length >= 5 || r.st === "squad" || r.st === "champ")) assignEwcCaptain(team);
    }
    for (const cards of [r.queue, r.left, r.pool]) cards?.forEach(refreshCard);
    refreshCard(r.cur?.it);
    r.lots?.forEach(lot => refreshCard(lot.it));
    if (r.st === "squad" || (r.st === "champ" && !r.ch?.live)) prepareEwcStartingIgl(r);
  }
  const now = Date.now();
  for (const m of r.members) { const old = m.sid; m.grace = setTimeout(() => { if (m.sid === old && r.members.includes(m)) removeMember(r, m); }, 5 * 60 * 1000); }
  if (r.st === "auction") {
    if (r.lots) r.lotEnd ||= now + SOB_MS;
    r.iv = setInterval(() => tick(r), 100);
    if (!r.cur && !r.lots) r.to = setTimeout(() => next(r), 1000);
  }
  if (r.st === "sobras" && r.poll) r.poll.timer = setTimeout(() => updatePoll(r, true), Math.max(0, r.poll.end - now));
  if (r.st === "squad") { r.squadEnd ||= now + SQUAD_MS; armSquad(r); }
  const c = r.st === "champ" && r.ch; if (!c) return;
  if (c.last) c.last = roundSummary(c.last);
  if (c.hist?.length) c.hist = c.hist.map(round => roundSummary(round));
  if (c.live && c.liveCtx) armLive(r);
  else if (c.live && c.csStage && !c.csStage.independent) armCsMap(r);
  else if (c.csStage || c.draft) startCsMap(r);
  else if (c.live) { c.live = null; c.busy = 0; }
  if (c.pick) {
    c.pickTimer = setTimeout(() => endPick(r, c, true), Math.max(0, c.pick.until - now));
    schedulePrepAfkWarning(r, c);
  }
  if (c.auto && !c.live && !c.pick && !c.busy && c.si < c.S.length) scheduleNextRound(r, c);
}
function adoptRooms(data) {
  let n = 0;
  for (const [code, r] of Object.entries(data?.rooms || {})) { if (rooms[code]) continue; rooms[code] = r; try { rearmRoom(r); n++; } catch (e) { delete rooms[code]; console.error("sala", code, "não voltou:", e.message); } }
  return n;
}
function packRooms() { for (const r of Object.values(rooms)) stopRoomTimers(r); return JSON.stringify(packState({ at: Date.now(), rooms })); }
app.post("/api/handoff", express.text({ type: "*/*", limit: "64mb" }), (req, res) => {
  if (!HANDOFF_KEY) return res.sendStatus(404);
  if (handingOff) return res.sendStatus(503);
  const body = typeof req.body === "string" ? req.body : "", sig = String(req.get("x-handoff") || ""), want = handoffSig(body);
  if (sig.length !== want.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return res.sendStatus(403);
  try { const n = adoptRooms(unpackState(JSON.parse(body))); console.log("Salas recebidas da versão anterior:", n); res.json({ ok: true, rooms: n }); }
  catch (e) { console.error("handoff inválido:", e.message); res.sendStatus(400); }
});
async function handOff() {
  flushInsights();
  if (!Object.keys(rooms).length) return;
  handingOff = true;
  const body = packRooms();
  try { fs.mkdirSync(storeDir, { recursive: true }); fs.writeFileSync(HANDOFF_FILE, body); } catch {}
  const url = process.env.HANDOFF_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}/api/handoff` : null);
  if (!url || !HANDOFF_KEY) return;
  const signature = handoffSig(body);
  for (let attempt=0; attempt<3; attempt++) {
    try {
      const res = await fetch(url, {method:"POST",headers:{"content-type":"text/plain","x-handoff":signature},body,signal:AbortSignal.timeout(2500)});
      if (res.ok) { console.log("Salas enviadas para a versao nova:", await res.text()); return; }
      await res.body?.cancel();
      if (res.status < 500) { console.error("Handoff recusado:", res.status); return; }
    } catch (error) {
      console.error("Handoff:", error.message);
    }
    if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 750));
  }
}
// ao ligar: se a versão anterior deixou as salas em disco há pouco (mesmo disco/volume), retoma
try { const st = fs.statSync(HANDOFF_FILE); if (Date.now() - st.mtimeMs < 3 * 60 * 1000) console.log("Salas retomadas do disco:", adoptRooms(unpackState(JSON.parse(fs.readFileSync(HANDOFF_FILE, "utf8"))))); fs.rmSync(HANDOFF_FILE, { force: true }); } catch {}
if (require.main === module) {
  schedulePollEnd();
  const onListening = () => console.log("Leilão FFWS no ar na porta " + (process.env.PORT || 3000));
  const bind = LOCAL_ASAAS_TEST ? "127.0.0.1" : process.env.FFWS_BIND;
  srv.listen(process.env.PORT || 3000, bind, onListening);
  // atualização: o Railway avisa com SIGTERM; avisa os jogadores e só fecha depois de alguns segundos (a versão nova já está no ar)
  process.once("SIGTERM", async () => { io.emit("serverUpdate"); await handOff(); setTimeout(() => process.exit(0), 1500).unref(); });
} else {
  module.exports = { DATA, fill, mkBR, mkChamp, quedaSeeded, prepStage, stageIds, clsPlan, PHASES, C9_PROFILES, BR_WEAPONS, safeSpot, series, draftAuto, teamPlayersView, evaluateWeaponForPlayer, rollBagWeapons, chooseFromBackpack, weaponStatInfo, str, startAuction, runAuction, award, swapTrade };
}
