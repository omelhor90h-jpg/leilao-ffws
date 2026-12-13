// Overs da LAFF a partir da planilha oficial (abates por jogador + tabela geral). Uso: node laff-ovr.js <proj> <sheetdir> [apply]
const fs = require("fs"), path = require("path");
const [, , proj, sdir, mode] = process.argv;
const csv = f => fs.readFileSync(path.join(sdir, f), "utf8").split(/\r?\n/).map(l => { const o = []; let cur = "", q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === "," && !q) { o.push(cur); cur = ""; } else cur += ch; } o.push(cur); return o; });
const f = path.join(proj, "data/laff.json"), raw = fs.readFileSync(f, "utf8"), d = JSON.parse(raw);
const norm = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const TEAM = { "FUTURY E-SPORTS": "FUTURY", "CIVIS SPORTS": "CIVIS", "VASCO E-SPORTS": "VASCO ESPORTS", "TEAM ANTISOCIAL": "ANTISOCIAL TEAM", "MAZE GG": "MAZE", "K9 E-SPORTS": "K9", "LEOPARDOS RUSH AC": "RUSH LEOPARDOS ACADEMY", "SANA ESPORTES": "SANA ESPORTS" };
const teamOf = n => TEAM[n] || n;
// tabela geral: pontos por queda de cada time
const teams = {};
for (const r of csv("geral.csv")) { const n = r[3], q = +r[7]; if (n && q > 0) teams[teamOf(n)] = { ppq: +r[4] / q, kpq: +r[6] / q }; }
// abates por jogador
const rows = csv("stats.csv").filter(r => r[1] && /^\d+$/.test(r[2])).map(r => ({ nick: r[1], k: +r[2], team: teamOf(r[3]), q: +r[5] }));
const manual = { "VST WILL7": "WILLPRODIGY", "CPX.2eni": "2N", "rojao": "ROJÃOWQ", "OUT.THEUS7": "THEUS7AWP", "VST Jvrawp7": "JVR", "TLR.rdzzking": "RDZKING", "AF4 dav1rcX!": "DAV1CRX", "CPX.Ruan.x77": "RUAN", "Shotzzrx": "SHOTZZXR", "DUX.R7xy": "R7", "BLG.Andrey": "ANDREY", "BLG.Andrade7": "ANDRADE7", "WILL7": "WILLPRODIGY", "R7xy": "R7", "rdzzking": "RDZKING", "2eni": "2N", "Ruan.x77": "RUAN", "FXZN7": "FXIS7", "PETERBOT": "PTERBOT", "hog.xl": "HOG.XL", "wlz.r7": "WLZ.R7", "ISO21": "ISOPOR21", "dav1rcX!": "DAV1CRX", "gn7.wp": "GN7", "AgaerriZ": "HRZ", "Knk!ng$": "KNKING", "aceee": "ACEMVP", "Gordinrx": "GORDIN7", "Mandela7": "MANDELAWP" };
const strip = n => n.replace(/^[A-Za-z0-9]{1,4}[. ]/, ""); // tira o prefixo do time (TLR., DUX., VST ...)
const used = new Set(), matched = [], miss = [];
for (const r of rows) {
  const pool = d.players.filter(p => p.team === r.team && !used.has(p));
  if (manual[r.nick] === "-") { miss.push(r); continue; }
  let p = manual[r.nick] && pool.find(x => x.n === manual[r.nick]);
  if (!p) { const a = norm(strip(r.nick)); p = pool.find(x => norm(x.n) === a) || pool.find(x => { const b = norm(x.n); return a.length >= 3 && b.length >= 3 && (a.startsWith(b) || b.startsWith(a) || a.includes(b) || b.includes(a)); }); }
  if (p) { used.add(p); matched.push({ ...r, p }); } else miss.push(r);
}
// fórmula: abates por queda (com 2 quedas "de média" para quem jogou pouco) + força do time
const allK = rows.reduce((s, r) => s + r.k, 0), allQ = rows.reduce((s, r) => s + r.q, 0), avg = allK / allQ;
const kpq = r => (r.k + 2 * avg) / (r.q + 2);
const ks = matched.map(kpq), kmin = Math.min(...ks), kmax = Math.max(...ks);
const ps = Object.values(teams).map(t => t.ppq), pmin = Math.min(...ps), pmax = Math.max(...ps);
const tN = n => teams[n] ? (teams[n].ppq - pmin) / (pmax - pmin) : null;
// bônus por time (pedido do dono do site): soma no over de jogadores, coach e analista
const BONUS = { "LOOPS": 2, "VISION STCZ": 2 }, bon = (t, r) => Math.min(97, r + (BONUS[t] || 0));
const out = [];
for (const m of matched) {
  const kn = (kpq(m) - kmin) / (kmax - kmin), tn = tN(m.team);
  m.r = Math.round(Math.min(97, 70 + 21 * Math.pow(kn, .8) + 10 * tn)); // individual até +19, coletivo até +10 // 1ª rodada: escala mais alta
}
// quem é de time com estatística mas não aparece na planilha (não jogou): fica abaixo do time
const played = new Set(Object.keys(teams));
const benchR = () => 80; // quem está no elenco mas não jogou nenhuma queda
const staffR = n => Math.round(74 + 21 * tN(n));
const changes = [];
for (const p of d.players) {
  if (!played.has(p.team)) continue;
  const m = matched.find(x => x.p === p), r = bon(p.team, m ? m.r : benchR(p.team));
  changes.push({ k: "Jogador", n: p.n, team: p.team, from: p.r, to: r, info: m ? `${m.k} abates / ${m.q} quedas` : "não jogou" });
  if (mode === "apply") p.r = r;
}
for (const [k, label] of [["coaches", "Coach"], ["analysts", "Analista"]]) for (const p of d[k]) {
  if (!played.has(p.team)) continue;
  const r = bon(p.team, staffR(p.team));
  changes.push({ k: label, n: p.n, team: p.team, from: p.r, to: r, info: `time ${teams[p.team].ppq.toFixed(1)} pts/queda` });
  if (mode === "apply") p.r = r;
}
if (mode === "apply") fs.writeFileSync(f, JSON.stringify(d, null, 2) + (raw.endsWith("\n") ? "\n" : ""));
console.log(JSON.stringify({ matched: matched.map(m => m.nick + " -> " + m.p.n), miss: miss.map(r => r.nick + " (" + r.team + ")"), teamsSemDados: [...new Set(d.players.map(p => p.team))].filter(t => !played.has(t)) }, null, 1));
fs.writeFileSync(path.join(sdir, "changes.json"), JSON.stringify(changes, null, 1));
