/*
 * MapStream 2D do 4v4 (Clash Squad, regras do FFCM).
 *
 * As séries da rodada correm juntas no servidor (S.ch.live.cs). Cada técnico assiste a do próprio
 * time por padrão e pode trocar de confronto pelas abas. Cada round dura live.roundMs:
 * compra (início), os times andam do lado deles até o meio da área (POI) e trocam tiro nos
 * horários dos abates; o drop evolutivo cai no meio da área. Tudo sai igual para todos na sala.
 */
(function () {
  "use strict";

  // imagens só do 4v4: sem os ícones de loja, coração e barracão (que são do modo BR)
  const MAP_IMAGES = { Bermuda: "/maps/cs/bermuda.webp?v=2", Kalahari: "/maps/cs/kalahari.webp?v=2", Nexterra: "/maps/cs/nexterra.webp?v=2", Solara: "/maps/cs/solara.webp?v=2" };
  const MAP_LABEL = { Bermuda: "Bermuda", Kalahari: "Kalahari", Nexterra: "Nova Terra", Solara: "Solara" };
  const SIDE_COLOR = ["#38bdf8", "#f87171"]; // time A azul, time B vermelho
  const BUY_END = .18;  // parte do round que é a compra
  const ZOOM = 4;     // zoom na área do round
  const SAFE_START = 13, SAFE_END = 3.5, SAFE_DPS = 50; // diâmetro da safe em % do mapa; dano por segundo fora dela

  const state = () => (typeof S !== "undefined" ? S : null);
  const t_ = (text, ...args) => (typeof ui === "function" ? ui(text, ...args) : text);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const logo = t => (typeof lg === "function" ? lg(t?.logo || t?.name || "") : "");
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const smooth = k => k * k * (3 - 2 * k);
  const seed = (...parts) => { let h = 2166136261; for (const ch of parts.join("|")) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };

  const style = document.createElement("style");
  style.textContent = `
#ftCS{padding:0;overflow:hidden;background:#0a0c14;border-color:rgba(255,255,255,.1)}
#ftCS .cs-tabs{display:flex;flex-wrap:wrap;gap:4px;padding:6px 10px;border-bottom:1px solid rgba(255,255,255,.08)}
#ftCS .cs-tabs button{padding:3px 9px;font-size:11px;font-weight:800;border-radius:6px;background:#1a2233;color:#cbd5e1;border:1px solid #334155;cursor:pointer;display:inline-flex;gap:5px;align-items:center}
#ftCS .cs-tabs button[aria-pressed="true"]{background:#fbbf24;color:#1c1300;border-color:#fbbf24}
#ftCS .cs-tabs .lg{width:14px;height:14px;display:inline-grid;place-items:center}#ftCS .cs-tabs .lg img{width:100%;height:100%;object-fit:contain}
#ftCS .cs-score{display:flex;align-items:center;gap:6px;font-size:26px;font-weight:900;font-variant-numeric:tabular-nums}
#ftCS .cs-score .a{color:${SIDE_COLOR[0]}}#ftCS .cs-score .b{color:${SIDE_COLOR[1]}}#ftCS .cs-score i{font-style:normal;color:rgba(255,255,255,.4);font-size:18px}
#ftCS .cs-bar{height:4px;border-radius:3px;background:rgba(255,255,255,.12);overflow:hidden}#ftCS .cs-bar i{display:block;height:100%;background:#fbbf24}
#ftCS .cs-phase{font-size:11px;font-weight:900;letter-spacing:.04em}#ftCS .cs-phase.buy{color:#fde68a}#ftCS .cs-phase.fight{color:#f87171}#ftCS .cs-phase.end{color:#4ade80}
#ftCS .ms-p.dead{opacity:.75;visibility:visible;transition:opacity .3s}#ftCS .ms-p.dead .ball{filter:grayscale(1);border-style:dashed;opacity:.6}
#ftCS .ms-p.dead .ball::after{content:"✖";position:absolute;font:900 14px/1 sans-serif;color:#f87171;text-shadow:0 0 3px #000}
#ftCS .ms-p .ball{position:relative}#ftCS .ms-p.dead .nick{text-decoration:line-through;color:#fca5a5}
#ftCS .cs-drop{position:absolute;transform:translate(-50%,-50%);z-index:2;font-size:13px;line-height:1;padding:3px 5px;border-radius:6px;background:rgba(28,25,23,.9);border:1px solid #fbbf24;color:#fde68a;font-weight:900;white-space:nowrap;pointer-events:none;transition:opacity .4s}
#ftCS .cs-drop[hidden]{display:none}
#ftCS .cs-pl{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 6px;font-size:10.5px;margin-top:4px;padding-top:4px;border-top:1px solid rgba(255,255,255,.06)}
#ftCS .cs-pl .nm{font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#ftCS .cs-pl .k{color:#fde68a;font-weight:900;text-align:right}
#ftCS .cs-pl .eq{grid-column:1/-1;color:rgba(255,255,255,.65);font-size:10px;display:flex;gap:6px;flex-wrap:wrap}#ftCS .cs-pl .eq b{color:#facc15}
#ftCS .cs-pl.dead{opacity:.45}#ftCS .cs-pl.dead .nm{text-decoration:line-through}
#ftCS .cs-hp{grid-column:1/-1;display:grid;grid-template-columns:1fr auto;align-items:center;gap:6px;color:#dce8dc;font-variant-numeric:tabular-nums}
#ftCS .cs-hp-track{height:4px;background:#343845;border-radius:4px;overflow:hidden}
#ftCS .cs-hp-track i{display:block;height:100%;background:var(--hp-color)}
#ftCS .cs-team-side{color:#e4c777;font-size:10px;white-space:nowrap}
#ftCS .cs-win{position:absolute;left:50%;top:12%;transform:translateX(-50%);z-index:6;max-width:94%;width:max-content;box-sizing:border-box;padding:8px 14px;border-radius:12px;background:linear-gradient(90deg,#14532d,#052e16);border:1px solid #4ade80;color:#fff;font-size:13px;font-weight:800;display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:center;pointer-events:none}
#ftCS .cs-win[hidden]{display:none}#ftCS .cs-win .lg{width:24px;height:24px;display:grid;place-items:center}#ftCS .cs-win .lg img{width:100%;height:100%;object-fit:contain}
#ftCS .cs-win.cs-map-win{inset:50% auto auto 50%;transform:translate(-50%,-50%);width:min(85%,420px);padding:clamp(12px,3vw,26px);display:grid;justify-items:center;gap:5px;text-align:center;color:#fff4ce;background:radial-gradient(ellipse at top,#624411,#1c1309 78%);border:2px solid #ffc94c;box-shadow:0 10px 35px #000c,0 0 22px #ffc94c55}
#ftCS .cs-map-win .lg{width:clamp(30px,7vw,60px);height:clamp(30px,7vw,60px)}#ftCS .cs-map-win strong{font:900 clamp(19px,5vw,42px)/1 var(--game-font, GFF),sans-serif;color:#ffd056}#ftCS .cs-map-win .cs-winner-name{font-size:clamp(14px,3vw,24px);overflow-wrap:anywhere}#ftCS .cs-map-win .cs-winner-score{font-size:clamp(13px,2.5vw,18px)}
#ftCS .cs-win.cs-map-win[hidden]{display:none}
@media(max-width:600px){#ftCS .cs-tabs{padding:4px 6px}#ftCS .cs-tabs button{font-size:10px;padding:2px 6px}#ftCS .cs-score{font-size:20px}#ftCS .cs-pl{font-size:10px}#ftCS .cs-pl .eq{font-size:9.5px}}
`;
  document.head.append(style);

  let section = null, view = null, built = "", pick = null, dots = new Map(), drawn = {};
  const setHTML = (el, key, html) => { if (drawn[key] !== html) { drawn[key] = html; el.innerHTML = html; } };

  function ensureSection() {
    if (section && section.isConnected) return;
    section = document.createElement("section");
    section.id = "ftCS"; section.className = "panel"; section.hidden = true;
    document.getElementById("v").insertAdjacentElement("afterend", section);
    built = "";
  }
  function build(map) {
    dots = new Map(); drawn = {}; lastCsDom = 0;
    section.innerHTML = `
      <div class="ms-head"><span>MAPSTREAM 2D · Leilão FFWS · 4v4 · <span class="cs-map"></span></span><span class="live">● ${esc(t_("AO VIVO"))}</span></div>
      <div class="cs-tabs"></div>
      <div class="ms-row">
        <div class="ms-side" style="flex:1 1 130px"></div>
        <div class="ms-map" style="flex:3 1 320px"><div class="ms-world"><img class="bg" alt="" decoding="async" src="${MAP_IMAGES[map] || MAP_IMAGES.Bermuda}"></div><canvas class="ms-fx"></canvas><div class="ms-overlay"><div class="cs-drop" hidden></div><div class="ms-layer"></div></div><div class="ms-ticker"></div><div class="cs-win" hidden></div></div>
        <div class="ms-teams" style="flex:2 1 260px;max-height:600px"></div>
      </div>`;
    const q = sel => section.querySelector(sel);
    view = { map: q(".ms-map"), world: q(".ms-world"), fx: q(".ms-fx"), ctx: q(".ms-fx").getContext("2d"), layer: q(".ms-layer"), side: q(".ms-side"), teams: q(".ms-teams"), tabs: q(".cs-tabs"), ticker: q(".ms-ticker"), win: q(".cs-win"), drop: q(".cs-drop"), mapName: q(".cs-map"), w: 500, h: 500, dpr: 1 };
    const resize = () => {
      const w = view.map.clientWidth || 500, h = view.map.clientHeight || w;
      if (w < 10) return;
      view.w = w; view.h = h; view.dpr = Math.min(2, window.devicePixelRatio || 1);
      view.fx.width = Math.round(w * view.dpr); view.fx.height = Math.round(h * view.dpr);
    };
    resize();
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(resize).observe(view.map);
  }
  document.addEventListener("click", e => { const b = e.target.closest?.("#ftCS [data-cs]"); if (b) { pick = +b.dataset.cs; built = ""; } });

  // Linha do tempo de uma série: rounds um atrás do outro, com pausa na troca de mapa.
  function timeline(live, sr) {
    const list = []; let t = 0;
    sr.games.forEach((g, gi) => { g.rounds.forEach((rd, ri) => { list.push({ gi, ri, start: t }); t += live.roundMs; }); t += live.gapMs; });
    return { list, end: t - live.gapMs };
  }
  function where(live, sr, el) {
    el = Math.max(0, el - (sr.offset || 0));
    const tl = timeline(live, sr);
    let cur = tl.list[0];
    for (const x of tl.list) if (x.start <= el) cur = x;
    const f = clamp((el - cur.start) / live.roundMs, 0, 1);
    return { ...cur, f, done: el >= tl.end, gap: f >= 1 && !(el >= tl.end) };
  }
  // placar de mapas da série até agora
  const mapsWon = (sr, gi, finished) => sr.games.slice(0, gi + (finished ? 1 : 0)).reduce((acc, g) => (acc[g.ra > g.rb ? 0 : 1]++, acc), [...(sr.scoreBefore || [0, 0])]);

  // posição de cada jogador: nasce no lado do time e anda até o meio da área
  function spot(map, rd, ti, k, f) {
    const [px, py] = rd.poi, ang = (seed(map, rd.n, "ang") % 360) * Math.PI / 180, dx = Math.cos(ang), dy = Math.sin(ang);
    const side = ti === 0 ? rd.side : 1 - rd.side, sg = side === 0 ? 1 : -1, off = k - 1.5;
    const a = { x: px + dx * sg * 5 - dy * off * 1.5, y: py + dy * sg * 5 + dx * off * 1.5 };
    const h = seed(map, rd.n, ti, k), b = { x: px + dx * sg * (.8 + (h % 10) / 15) - dy * off * 1.1, y: py + dy * sg * (.8 + (h % 7) / 15) + dx * off * 1.1 };
    const go = smooth(clamp((f - BUY_END) / .45, 0, 1)), wob = Math.sin(f * 20 + h) * .35 * go;
    return { x: a.x + (b.x - a.x) * go + wob, y: a.y + (b.y - a.y) * go - wob };
  }

  let lastCsDom = 0;
  let lastLivePairs = "";
  function render(s, live, nowMs) {
    const el = Date.now() - live.start, series = live.cs;
    const pairs = [s.code, ...series.map(x => `${x.a}:${x.b}`)].join("|");
    if (pairs !== lastLivePairs) { lastLivePairs = pairs; pick = null; }
    if (pick == null || !series[pick]) { const mine = series.findIndex(x => x.a === s.me || x.b === s.me); pick = mine >= 0 ? mine : 0; }
    const sr = series[pick], at = where(live, sr, el), g = sr.games[at.gi], rd = g.rounds[at.ri], f = at.f, map = g.map;
    const key = [sr.a,sr.b,sr.mapNo,at.gi,live.start+(sr.offset||0)].join("|");
    if (built !== key) { build(map); built = key; }
    const teams = [s.teams?.[sr.a], s.teams?.[sr.b]];
    view.mapName.textContent = MAP_LABEL[map] || map;

    // zoom na área do round via GPU transform
    const zs = ZOOM, zx = clamp(50 - rd.poi[0] * zs, 100 - 100 * zs, 0), zy = clamp(50 - rd.poi[1] * zs, 100 - 100 * zs, 0);
    const W = view.w || 500, H = view.h || 500;
    const toScr = (wx, wy) => [(wx * zs + zx) / 100 * W, (wy * zs + zy) / 100 * H];
    view.world.style.transform = `translate3d(${(zx / 100 * W).toFixed(2)}px,${(zy / 100 * H).toFixed(2)}px,0) scale(${zs})`;

    // safe do round no Canvas FX (zero box-shadow 9999px)
    const zd = SAFE_START - (SAFE_START - SAFE_END) * smooth(clamp((f - BUY_END) / (1 - BUY_END), 0, 1));
    if (view.ctx) {
      const ctx = view.ctx, dpr = view.dpr || 1;
      const [zSx, zSy] = toScr(rd.poi[0], rd.poi[1]), zSr = (zd / 200) * zs * W;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      ctx.arc(zSx, zSy, Math.max(1, zSr), 0, Math.PI * 2, true);
      ctx.fillStyle = "rgba(3,7,18,0.44)";
      ctx.fill("evenodd");
      ctx.beginPath();
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2;
      ctx.arc(zSx, zSy, Math.max(1, zSr), 0, Math.PI * 2);
      ctx.stroke();
    }

    // quem morreu até agora neste round
    const shown = rd.kills.filter(k => k.t <= f), dead = new Map(shown.map(k => [(1 - k.ks) + "|" + k.v, k]));
    const before = [0, 0]; g.rounds.slice(0, at.ri).forEach(x => before[x.win]++);
    const scoreNow = f >= 1 ? rd.sc : before;
    const phase = at.done ? "end" : f >= 1 ? "end" : f < BUY_END ? "buy" : "fight";

    // jogadores no mapa (GPU transform 60 FPS)
    const live8 = new Set();
    [0, 1].forEach(ti => rd.buy[ti].forEach((p, k) => {
      const id = ti + "|" + k, death = dead.get(id);
      let at2 = spot(map, rd, ti, k, death ? death.t : f);
      const hit = rd.kills.find(x => x.ks === ti && x.k === k && Math.abs(x.t - f) < .04);
      if (hit && !death) { const v = spot(map, rd, 1 - ti, hit.v, hit.t); at2 = { x: at2.x + (v.x - at2.x) * .3, y: at2.y + (v.y - at2.y) * .3 }; }
      live8.add(id);
      let d = dots.get(id);
      if (!d) {
        d = document.createElement("div"); d.className = "ms-p"; d.style.setProperty("--c", SIDE_COLOR[ti]);
        view.layer.append(d); dots.set(id, d);
      }
      const html = `<span class="ball">${logo(teams[ti])}</span><span class="nick">${esc(p.n)}</span>`;
      if (d.dataset.n !== p.n) { d.innerHTML = html; d.dataset.n = p.n; }
      d.classList.toggle("dead", !!death);
      const [sx, sy] = toScr(clamp(at2.x, 1, 99), clamp(at2.y, 1, 99));
      d.style.transform = `translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0) translate(-50%,-50%)`;
    }));
    for (const [id, d] of dots) if (!live8.has(id)) { d.remove(); dots.delete(id); }

    const dr = rd.drop;
    if (dr && f >= dr.t - .12 && f < dr.t + .03) {
      view.drop.hidden = false;
      const [dx, dy] = toScr(rd.poi[0], rd.poi[1]);
      view.drop.style.transform = `translate3d(${dx.toFixed(1)}px,${dy.toFixed(1)}px,0) translate(-50%,-50%)`;
      view.drop.textContent = "📦 Nv." + dr.tier;
    } else view.drop.hidden = true;

    if (nowMs - lastCsDom < 200) return;
    lastCsDom = nowMs;

    setHTML(view.tabs, "tabs", series.map((x, i) => {
      const w = where(live, x, el), won = mapsWon(x, w.gi, w.f >= 1);
      return `<button type="button" data-cs="${i}" aria-pressed="${i === pick}"><span class="lg">${logo(s.teams?.[x.a])}</span>${esc(s.teams?.[x.a]?.name || "")} ${won[0]}-${won[1]} ${esc(s.teams?.[x.b]?.name || "")}<span class="lg">${logo(s.teams?.[x.b])}</span></button>`;
    }).join(""));

    // ticker: abates (com distância) e drop deste round
    const lines = [];
    if (phase === "buy") lines.push(`<div class="kf">🛒 ${esc(t_("Compra"))} · ${esc(t_("Round {0}", rd.n))}</div>`);
    if (dr && f >= dr.t) lines.push(`<div class="kf rev">📦 ${esc(t_("Drop evolutivo"))} Nv.${dr.tier}: ${esc(teams[dr.ti]?.name || "")}</div>`);
    shown.slice(-4).forEach(k => {
      if (k.z) {
        lines.push(`<div class="kf">☠️ <b style="color:${SIDE_COLOR[1 - k.ks]}">${esc(rd.buy[1 - k.ks][k.v].n)}</b> <small>${esc(t_("morreu para a safe"))}</small></div>`);
      } else {
        const ka = spot(map, rd, k.ks, k.k, k.t), va = spot(map, rd, 1 - k.ks, k.v, k.t);
        const distM = Math.round(Math.hypot(ka.x - va.x, ka.y - va.y) * 10);
        lines.push(`<div class="kf">🔫 <b style="color:${SIDE_COLOR[k.ks]}">${esc(rd.buy[k.ks][k.k].n)}</b> <span class="wp">${esc(k.w)} · ${distM}m</span> <b class="v" style="color:${SIDE_COLOR[1 - k.ks]}">${esc(rd.buy[1 - k.ks][k.v].n)}</b></div>`);
      }
    });
    setHTML(view.ticker, "ticker", lines.slice(-5).join(""));

    // fim do round / da série
    const won = mapsWon(sr, at.gi, f >= 1 && at.ri === g.rounds.length - 1);
    let banner = "";
    const seriesDone = at.done && Math.max(...won) > sr.bo / 2;
    if (at.done) {
      const w = g.ra > g.rb ? 0 : 1;
      banner = `<span class="lg">${logo(teams[w])}</span><strong>${esc(t_("VENCEU O MAPA"))}</strong><span class="cs-winner-name">${esc(teams[w]?.name || "")}</span><span class="cs-winner-score">${g.ra}–${g.rb} · ${esc(t_("Série"))} ${won[0]}–${won[1]}</span>`;
    }
    else if (f >= .97) {
      const lastOfMap = at.ri === g.rounds.length - 1;
      banner = `<span class="lg">${logo(teams[rd.win])}</span><span>${esc(teams[rd.win]?.name || "")} ${esc(lastOfMap ? t_("venceu o mapa") : t_("venceu o round {0}", rd.n))} · ${rd.sc[0]}-${rd.sc[1]}</span>`;
    }
    view.win.classList.toggle("cs-map-win", at.done);
    view.win.hidden = !banner; setHTML(view.win, "win", banner);

    // lado esquerdo: mapa, round, placar
    const phaseLabel = { buy: t_("COMPRA"), fight: t_("COMBATE"), end: seriesDone ? t_("SÉRIE ENCERRADA") : at.done ? t_("FIM DO MAPA") : t_("FIM DO ROUND") }[phase];
    setHTML(view.side, "side", `<span class="k">${esc(t_("MAPA {0}/{1}", sr.mapNo ?? at.gi + 1, sr.bo))}</span><span class="v" style="font-size:16px">${esc(MAP_LABEL[map] || map)}</span>
      <span class="k">${esc(t_("ROUND {0}", rd.n))}</span><small>📍 ${esc(rd.pn)}</small>
      <div class="cs-score"><span class="a">${scoreNow[0]}</span><i>:</i><span class="b">${scoreNow[1]}</span></div>
      <small>☠️ ${esc(t_("Fora da safe: {0} de dano por segundo", SAFE_DPS))}</small>
      <small>${esc(t_("Série"))}: ${won[0]}-${won[1]} · BO${sr.bo}</small>
      <span class="cs-phase ${phase}">${esc(phaseLabel)}</span><div class="cs-bar"><i style="width:${Math.round(f * 100)}%"></i></div>`);

    // lado direito: cada time com o que comprou
    const mapKills = (ti, k) => g.rounds.slice(0, at.ri).reduce((n, x) => n + x.kills.filter(y => y.ks === ti && y.k === k).length, 0) + shown.filter(y => y.ks === ti && y.k === k).length;
    const health = (ti, k) => {
      const hit = rd.kills.find(x => 1 - x.ks === ti && x.v === k);
      const hp = !hit ? 200 : f >= hit.t ? 0 : f >= hit.ht ? hit.hp * (live.hpMax === 200 ? 1 : 2) : 200;
      const color = hp <= 60 ? "#f87171" : hp <= 120 ? "#fbbf24" : "#4ade80";
      return `<span class="cs-hp" style="--hp-color:${color}"><span class="cs-hp-track" aria-hidden="true"><i style="width:${hp / 2}%"></i></span><span>${hp} HP</span></span>`;
    };
    setHTML(view.teams, "teams", [0, 1].map(ti => `<div class="ms-team" style="--c:${SIDE_COLOR[ti]}"><div class="top"><span class="lg">${logo(teams[ti])}</span><span class="nm">${esc(teams[ti]?.name || "")}</span><span class="cs-team-side">${esc(t_(ti === rd.side ? "Lado A" : "Lado B"))}</span><span class="tk">${scoreNow[ti]}</span></div>` +
      rd.buy[ti].map((p, k) => `<div class="cs-pl${dead.has(ti + "|" + k) ? " dead" : ""}"><span class="nm">${esc(p.n)}</span><span class="k">${mapKills(ti, k) ? "🎯" + mapKills(ti, k) : ""}</span>${health(ti, k)}` +
        `<span class="eq">${p.ch ? `${charPic(p.ch, "sm")}${esc(CHAR_NAME[p.ch] || p.ch)} · ` : ""}🔫 ${esc(p.w || t_("Pistola"))}${p.c ? " · 🦺" : ""}${p.h ? " · ⛑️" : ""}${p.g ? " · 🧊" : ""} · <b>🪙 ${p.$}</b></span></div>`).join("") + `</div>`).join(""));
  }

  // ---------- picks e bans (antes da rodada do 4v4) ----------
  const CHAR_NAME = {}, CHAR_PIC = {};
  // foto do personagem (ou a inicial, se não tiver foto)
  const charPic = (id, cls = "") => CHAR_PIC[id] !== 0 ? `<img class="ch-pic ${cls}" src="/img/chars/${id}.webp" alt="" onerror="this.style.visibility='hidden'">` : `<span class="ch-pic ${cls}">${esc((CHAR_NAME[id] || id || "?")[0].toUpperCase())}</span>`;
  const dstyle = document.createElement("style");
  dstyle.textContent = `
.ch-pic{width:22px;height:22px;border-radius:50%;object-fit:cover;vertical-align:middle;display:inline-grid;place-items:center;background:#334155;color:#e5e7eb;font-size:11px;font-weight:800;flex:none}.ch-pic.big{width:40px;height:40px;border-radius:8px;font-size:18px}.ch-pic.sm{width:16px;height:16px;font-size:9px;margin-right:2px}
#ftDraft{padding:12px;background:#0a0c14;border-color:rgba(255,255,255,.1)}
#ftDraft h3{margin:0 0 4px;font-size:15px}#ftDraft .dr-turn{font-size:13px;font-weight:800;margin:4px 0 10px}#ftDraft .dr-turn.me{color:#fbbf24}
#ftDraft .dr-tabs{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px}#ftDraft .dr-tabs button{padding:3px 9px;font-size:11px;font-weight:800;border-radius:6px;background:#1a2233;color:#cbd5e1;border:1px solid #334155;cursor:pointer}
#ftDraft .dr-tabs button[aria-pressed="true"]{background:#fbbf24;color:#1c1300;border-color:#fbbf24}
#ftDraft .dr-sides{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px}
#ftDraft .dr-side{border:1px solid rgba(255,255,255,.1);border-radius:10px;padding:8px;border-top:3px solid var(--c)}
#ftDraft .dr-side b{display:block;margin-bottom:4px}#ftDraft .dr-side .ban{color:#f87171;font-size:12px;margin-bottom:4px}
#ftDraft .dr-side .pk{display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:12px;padding:3px 0;border-top:1px solid rgba(255,255,255,.06)}#ftDraft .dr-side .pk span{opacity:.7}
#ftDraft .dr-side [data-dsub]{padding:3px 7px;margin-left:auto;font-size:11px;flex:none}
#ftDraft .dr-side [data-dskill]{padding:2px 5px;font-size:11px;text-align:left}
#ftDraft .dr-side [data-dskill][aria-pressed="true"]{background:#fbbf24;color:#1c1300}
#ftDraft .dr-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:6px}
#ftDraft .dr-grid button{display:flex;gap:7px;align-items:center;text-align:left;padding:6px 7px;border-radius:8px;background:#111827;color:#e5e7eb;border:1px solid #334155;cursor:pointer;font-size:11px;line-height:1.3}
#ftDraft .dr-grid button b{font-size:13px;display:block}#ftDraft .dr-grid button i{font-style:normal;color:#fde68a}
#ftDraft .dr-grid button:disabled{opacity:.35;cursor:default}#ftDraft .dr-grid button.ban{border-color:#f87171}#ftDraft .dr-grid button.pick{border-color:#4ade80}
#ftDraft .dr-grid.go button:not(:disabled):hover{border-color:#fbbf24;background:#1f2937}
@media(max-width:600px){#ftDraft .dr-sides{grid-template-columns:1fr}}`;
  document.head.append(dstyle);
  let dsec = null, dpick = null, draftMap = "", skillSlot = null;
  document.addEventListener("click", e => {
    const t = e.target.closest?.("#ftDraft [data-dtab]"); if (t) { dpick = +t.dataset.dtab; skillSlot = null; return; }
    const sub = e.target.closest?.("#ftDraft [data-dsub]");
    if (sub) { socket.emit("swap", {i:+sub.dataset.dsub, j:4}); return; }
    const b = e.target.closest?.("#ftDraft [data-char]");
    const draft = state()?.ch?.draft, current = draft?.list[dpick];
    const ready = e.target.closest?.("#ftDraft [data-dready]");
    if (ready && current && !ready.disabled) {
      socket.emit("csReady", {stage:draft.stage, mapNo:current.mapNo});
      return;
    }
    const skill = e.target.closest?.("#ftDraft [data-dskill]");
    if (skill && current) {
      const slot = +skill.dataset.dskill;
      if (skillSlot != null && skillSlot !== slot) {
        socket.emit("draftSwap", {stage:draft.stage, mapNo:current.mapNo, i:skillSlot, j:slot});
        skillSlot = null;
      } else skillSlot = skillSlot === slot ? null : slot;
      return;
    }
    if (b && !b.disabled && current && +b.dataset.step === current.step) {
      socket.emit("draft", {id:b.dataset.char, stage:draft.stage, mapNo:current.mapNo, step:current.step});
    }
  });
  function renderDraft(s, dr) {
    if (!dsec || !dsec.isConnected) { dsec = document.createElement("section"); dsec.id = "ftDraft"; dsec.className = "panel"; document.getElementById("v").insertAdjacentElement("afterend", dsec); }
    dsec.hidden = false;
    for (const x of dr.chars) { CHAR_NAME[x.id] = x.n; CHAR_PIC[x.id] = x.p; }
    const mine = dr.list.findIndex(d => d.a === s.me || d.b === s.me);
    const key = [s.code, dr.stage, ...dr.list.map(d => `${d.a}:${d.b}:${d.mapNo}`)].join("|");
    if (key !== draftMap) { draftMap = key; dpick = null; skillSlot = null; }
    if (dpick == null || !dr.list[dpick]) dpick = mine >= 0 ? mine : 0;
    const d = dr.list[dpick], name = id => dr.chars.find(x => x.id === id)?.n || id, team = i => s.teams?.[i];
    const cur = dr.order[d.step], turnTeam = cur ? (cur[0] ? d.b : d.a) : null, myTurn = cur && turnTeam === s.me && !s.spectator;
    const used = new Set([...d.bans.flat(), ...d.picks.flat()]);
    const side = (ti, id) => { const t = team(id), starters = (t?.p || []).slice(0, 4), reserve = t?.p?.[4], mine = id === s.me && !s.spectator, canSub = mine && reserve, canSwapSkill = mine && d.picks[ti].length > 1;
      const skill = (char, k) => {
        if (!char) return "…";
        const label = charPic(char) + " " + esc(name(char));
        return canSwapSkill ? `<button type="button" data-dskill="${k}" aria-pressed="${k === skillSlot}" title="${esc(t_("Trocar habilidade"))}">${label}</button>` : label;
      };
      return `<div class="dr-side" style="--c:${ti ? "#f87171" : "#38bdf8"}"><b>${esc(t?.name || "")}</b><div class="ban">🚫 ${d.bans[ti].map(id => charPic(id, "sm") + esc(name(id))).join(", ") || "—"}</div>` +
        [0, 1, 2, 3].map(k => `<div class="pk"><span>${esc(starters[k]?.n || "Jogador " + (k + 1))}</span><b>${skill(d.picks[ti][k], k)}</b>${canSub && starters[k] ? `<button type="button" data-dsub="${k}" aria-label="${esc(t_("Trocar {0} por {1}", starters[k].n, reserve.n))}">⇄ Sub</button>` : ""}</div>`).join("") +
        (canSub ? `<small>${esc(t_("Reserva"))} · ${esc(reserve.n)}</small>` : "") +
        (canSwapSkill ? `<p class="small">${esc(t_("Selecione duas habilidades para trocar."))}</p>` : "") + "</div>"; };
    const turn = dr.done || !cur ? `✅ ${esc(t_("Picks e bans prontos. O mapa já vai começar."))}` :
      `${myTurn ? "👉 " : ""}${esc(t_("Vez de {0}: {1}", team(turnTeam)?.name || "", cur[1] === "ban" ? t_("banir 1") : t_("escolher 1")))} · ${Math.ceil(d.left / 1000)}s`;
    const html = `<h3>⚔️ ${esc(t_("Picks e bans"))} · ${esc(team(d.a)?.name || "")} x ${esc(team(d.b)?.name || "")}</h3>` +
      (d.map ? `<small>${esc(t_("MAPA {0}/{1}", d.mapNo, d.bo))} · ${esc(MAP_LABEL[d.map] || d.map)}</small>` : "") +
      (dr.list.length > 1 ? `<div class="dr-tabs">${dr.list.map((x, i) => `<button type="button" data-dtab="${i}" aria-pressed="${i === dpick}">${esc(team(x.a)?.name || "")} x ${esc(team(x.b)?.name || "")}</button>`).join("")}</div>` : "") +
      `<div class="dr-turn${myTurn ? " me" : ""}">${turn}</div>` +
      (!cur && !s.spectator && (d.a === s.me || d.b === s.me) ? `<button type="button" data-dready ${d.ready?"disabled":""}>${esc(t_(d.ready?"Pronto para jogar":"Começar mapa"))}</button>` : "") +
      `<div class="dr-sides">${side(0, d.a)}${side(1, d.b)}</div>` +
      `<small>${esc(t_("Ordem: A bane, B bane, A escolhe 1, B escolhe 2, A escolhe 2, B escolhe 2, A escolhe 1. A 1ª escolha vai para o 1º titular, e assim por diante."))}</small>` +
      `<div class="dr-grid${myTurn ? " go" : ""}" style="margin-top:8px">${dr.chars.map(x => { const ban = d.bans.flat().includes(x.id), pk = d.picks.flat().includes(x.id);
        return `<button type="button" data-char="${x.id}" data-step="${d.step}" class="${ban ? "ban" : pk ? "pick" : ""}" ${!myTurn || used.has(x.id) ? "disabled" : ""}>${charPic(x.id, "big")}<span><b>${esc(x.n)}</b>${x.h ? `<i>${esc(x.h)}</i><br>` : ""}${esc(x.d)} · +${Math.round(x.b * 100)}%</span></button>`; }).join("")}</div>`;
    if (dsec.dataset.html !== html) { dsec.dataset.html = html; dsec.innerHTML = html; }
  }
  function frame(nowMs) {
    requestAnimationFrame(frame);
    if (document.hidden) return;
    const s = state(), c = s?.ch, live = c?.live;
    if (s?.st === "champ" && c?.mode !== "br" && c?.draft) renderDraft(s, c.draft); else if (dsec) dsec.hidden = true;
    for (const x of c?.draft?.chars || []) { CHAR_NAME[x.id] = x.n; CHAR_PIC[x.id] = x.p; }
    if (!(s?.st === "champ" && c?.mode !== "br" && live?.cs?.length && live.roundMs)) { if (section) section.hidden = true; return; }
    ensureSection(); section.hidden = false;
    render(s, live, nowMs);
  }
  requestAnimationFrame(frame);
})();
