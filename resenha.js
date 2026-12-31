// Painel resenha: brincadeiras combinadas entre amigos, só em sala privada com senha.
// Regras: precisa do código e da senha da sala; liga antes da primeira carta vendida; a partida não conta
// para ranking, recordes nem bônus; o resultado final mostra "Partida resenha · não conta para o ranking".
const { randomBytes, scrypt, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");
const derive = promisify(scrypt);
const OPERATOR = "jota99z", MIN_PASSWORD = 8;

const isPrivate = r => !!r && r.cfg.open === false && !!r.roomPassword;
const canArm = r => isPrivate(r) && !r.rz && (r.st === "lobby" || (r.st === "auction" && !r.sid));
const free = (r, team) => !!r.rz?.money?.[team.id];
// força de um jogador ou time na simulação: o time marcado vence, o jogador bugado some do jogo
const plan = rz => rz && { win: rz.win ?? null, bug: Object.keys(rz.bug || {}) };
const teamPower = (p, id) => p && p.win === id ? 6 : 1;
const isBugged = (p, team, player) => !!p?.bug.includes(team.id + ":" + player.id);

async function makeHash(password) {
  const salt = randomBytes(16).toString("hex");
  return { nick: OPERATOR, salt, hash: (await derive(password, salt, 32)).toString("hex") };
}
async function matches(stored, nick, password) {
  if (!stored || typeof nick !== "string" || typeof password !== "string" || password.length > 256) return false;
  if (nick.trim().toLowerCase() !== stored.nick) return false;
  const expected = Buffer.from(stored.hash, "hex");
  return timingSafeEqual(expected, await derive(password, stored.salt, expected.length));
}

function attach(s, { io, rooms, getSite, saveSite, limited, matchesRoomPassword }) {
  const allowed = () => s.data.admin === true || s.data.resenha === true;
  const room = () => { const r = rooms[s.data.rzRoom]; return isPrivate(r) ? r : null; };
  const answer = ack => typeof ack === "function" ? ack : () => {};
  function status() {
    const r = room();
    const base = { ok: true, admin: s.data.admin === true, operator: OPERATOR, hasPassword: !!getSite().resenhaLogin };
    if (!s.data.admin) delete base.hasPassword;
    if (!r) return { ...base, room: null };
    return { ...base, room: {
      code: r.code, name: r.cfg.roomName || "", stage: r.st, mode: r.cfg.mode, armed: !!r.rz, canArm: canArm(r),
      done: r.st === "champ" && r.ch.si >= r.ch.S.length,
      teams: r.st === "lobby" ? [] : r.teams.map(t => ({
        id: t.id, name: t.name, human: !!t.sid, coach: r.members.find(m => !m.spectator && m.tid === t.id)?.name || "",
        money: free(r, t), win: r.rz?.win === t.id,
        players: t.p.map(p => ({ id: p.id, n: p.n, bug: !!r.rz?.bug?.[t.id + ":" + p.id] }))
      }))
    } };
  }
  s.on("resenhaLogin", async (payload, ack) => {
    const reply = answer(ack);
    if (limited("login", 8)) return reply({ ok: false, error: "Muitas tentativas. Espere um minuto." });
    let ok = false;
    try { ok = await matches(getSite().resenhaLogin, payload?.nick, payload?.password); } catch {}
    s.data.resenha = ok && s.connected;
    reply(ok ? status() : { ok: false, error: "Nick ou senha errados." });
  });
  s.on("resenhaLogout", () => { s.data.resenha = false; s.data.rzRoom = null; });
  s.on("resenhaState", ack => answer(ack)(allowed() ? status() : { ok: false }));
  // só o admin define ou corta o acesso do operador
  s.on("resenhaPassword", async (password, ack) => {
    const reply = answer(ack);
    if (s.data.admin !== true) return reply({ ok: false, error: "Só o admin muda essa senha." });
    if (password !== null && (typeof password !== "string" || password.length < MIN_PASSWORD || password.length > 256))
      return reply({ ok: false, error: `A senha precisa de pelo menos ${MIN_PASSWORD} caracteres.` });
    try {
      const login = password === null ? undefined : await makeHash(password);
      if (s.data.admin !== true) return reply({ ok: false });
      const next = { ...getSite() };
      if (login) next.resenhaLogin = login; else delete next.resenhaLogin;
      saveSite(next);
    } catch (error) { console.error("Falha ao salvar o acesso resenha:", error.message); return reply({ ok: false, error: "Não foi possível salvar." }); }
    for (const other of io.sockets.sockets.values()) if (other.data.resenha) { other.data.resenha = false; other.data.rzRoom = null; other.emit("resenhaOut"); }
    reply(status());
  });
  s.on("resenhaRoom", async (payload, ack) => {
    const reply = answer(ack);
    if (!allowed()) return reply({ ok: false });
    if (limited("room", 8)) return reply({ ok: false, error: "Muitas tentativas. Espere um minuto." });
    const r = rooms[String(payload?.code || "").toUpperCase().trim()], stored = r?.roomPassword;
    let ok = false;
    try { ok = isPrivate(r) && typeof payload.password === "string" && payload.password.length <= 64 && await matchesRoomPassword(payload.password, stored); } catch {}
    if (!ok || !allowed() || rooms[r.code] !== r || r.roomPassword !== stored)
      return reply({ ok: false, error: "Sala privada não encontrada, ou senha errada. Sala aberta não aceita resenha." });
    s.data.rzRoom = r.code;
    reply(status());
  });
  s.on("resenhaAct", (payload, ack) => {
    const reply = answer(ack), r = allowed() && room(), { kind, team, player, on } = payload || {};
    if (!r) return reply({ ok: false, error: "Entre de novo na sala." });
    if (kind === "arm") {
      if (!canArm(r)) return reply({ ok: false, error: "Só dá para ligar antes da primeira carta ser vendida." });
      r.rz = { money: {}, bug: {}, win: null };
      return reply(status());
    }
    const t = Number.isInteger(team) ? r.teams[team] : null;
    if (!r.rz || !t) return reply({ ok: false, error: "Ligue a resenha nesta sala primeiro." });
    if (kind === "money") { if (on === true) r.rz.money[t.id] = 1; else delete r.rz.money[t.id]; }
    else if (kind === "win") r.rz.win = on === true ? t.id : null;
    else if (kind === "bug") {
      const p = t.p.find(p => p.id === player);
      if (!p) return reply({ ok: false, error: "Esse jogador não está mais no time." });
      const key = t.id + ":" + p.id;
      if (on === true) r.rz.bug[key] = 1; else delete r.rz.bug[key];
    } else return reply({ ok: false });
    reply(status());
  });
}
module.exports = { attach, isPrivate, canArm, free, plan, teamPower, isBugged, makeHash, matches };
