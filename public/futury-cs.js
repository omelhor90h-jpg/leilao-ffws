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
  const MAP_IMAGES = { Bermuda: "/maps/cs/bermuda.webp?v=1", Kalahari: "/maps/cs/kalahari.webp?v=1", Nexterra: "/maps/cs/nexterra.webp?v=1", Solara: "/maps/cs/solara.webp?v=1" };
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
#ftCS .cs-win{position:absolute;left:50%;top:12%;transform:translateX(-50%);z-index:6;max-width:94%;width:max-content;box-sizing:border-box;padding:8px 14px;border-radius:12px;background:linear-gradient(90deg,#14532d,#052e16);border:1px solid #4ade80;color:#fff;font-size:13px;font-weight:800;display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:center;pointer-events:none}
#ftCS .cs-win[hidden]{display:none}#ftCS .cs-win .lg{width:24px;height:24px;display:grid;place-items:center}#ftCS .cs-win .lg img{width:100%;height:100%;object-fit:contain}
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
    dots = new Map(); drawn = {};
    section.innerHTML = `
      <div class="ms-head"><span>MAPSTREAM 2D · Leilão FFWS · 4v4 · <span class="cs-map"></span></span><span class="live">● ${esc(t_("AO VIVO"))}</span></div>
      <div class="cs-tabs"></div>
      <div class="ms-row">
        <div class="ms-side"></div>
        <div class="ms-map"><div class="ms-world"><img class="bg" alt="" src="${MAP_IMAGES[map] || MAP_IMAGES.Bermuda}"><div class="ms-zone"></div><div class="cs-drop" hidden></div><div class="ms-layer"></div></div><div class="ms-ticker"></div><div class="cs-win" hidden></div></div>
        <div class="ms-teams"></div>
      </div>`;
    const q = sel => section.querySelector(sel);
    view = { map: q(".ms-map"), world: q(".ms-world"), layer: q(".ms-layer"), side: q(".ms-side"), teams: q(".ms-teams"), tabs: q(".cs-tabs"), ticker: q(".ms-ticker"), win: q(".cs-win"), drop: q(".cs-drop"), zone: q(".ms-zone"), mapName: q(".cs-map") };
    view.layer.style.cssText = "position:absolute;inset:0";
  }
  document.addEventListener("click", e => { const b = e.target.closest?.("#ftCS [data-cs]"); if (b) { pick = +b.dataset.cs; built = ""; } });

  // Linha do tempo de uma série: rounds um atrás do outro, com pausa na troca de mapa.
  function timeline(live, sr) {
    const list = []; let t = 0;
    sr.games.forEach((g, gi) => { g.rounds.forEach((rd, ri) => { list.push({ gi, ri, start: t }); t += live.roundMs; }); t += live.gapMs; });
    return { list, end: t - live.gapMs };
  }
  function where(live, sr, el) {
    const tl = timeline(live, sr);
    let cur = tl.list[0];
    for (const x of tl.list) if (x.start <= el) cur = x;
    const f = clamp((el - cur.start) / live.roundMs, 0, 1);
    return { ...cur, f, done: el >= tl.end, gap: f >= 1 && !(el >= tl.end) };
  }
  // placar de mapas da série até agora
  const mapsWon = (sr, gi, finished) => sr.games.slice(0, gi + (finished ? 1 : 0)).reduce((acc, g) => (acc[g.ra > g.rb ? 0 : 1]++, acc), [0, 0]);

  // posição de cada jogador: nasce no lado do time e anda até o meio da área
  function spot(map, rd, ti, k, f) {
    const [px, py] = rd.poi, ang = (seed(map, rd.n, "ang") % 360) * Math.PI / 180, dx = Math.cos(ang), dy = Math.sin(ang);
    const side = ti === 0 ? rd.side : 1 - rd.side, sg = side === 0 ? 1 : -1, off = k - 1.5;
    const a = { x: px + dx * sg * 5 - dy * off * 1.5, y: py + dy * sg * 5 + dx * off * 1.5 };
    const h = seed(map, rd.n, ti, k), b = { x: px + dx * sg * (.8 + (h % 10) / 15) - dy * off * 1.1, y: py + dy * sg * (.8 + (h % 7) / 15) + dx * off * 1.1 };
    const go = smooth(clamp((f - BUY_END) / .45, 0, 1)), wob = Math.sin(f * 20 + h) * .35 * go;
    return { x: a.x + (b.x - a.x) * go + wob, y: a.y + (b.y - a.y) * go - wob };
  }

  function render(s, live) {
    const el = Date.now() - live.start, series = live.cs;
    if (pick == null || !series[pick]) { const mine = series.findIndex(x => x.a === s.me || x.b === s.me); pick = mine >= 0 ? mine : 0; }
    const sr = series[pick], at = where(live, sr, el), g = sr.games[at.gi], rd = g.rounds[at.ri], f = at.f, map = g.map;
    const key = pick + "|" + at.gi + "|" + live.start;
    if (built !== key) { build(map); built = key; }
    const teams = [s.teams?.[sr.a], s.teams?.[sr.b]];
    view.mapName.textContent = MAP_LABEL[map] || map;

    // abas: cada confronto da rodada com o placar de mapas até agora
    setHTML(view.tabs, "tabs", series.map((x, i) => {
      const w = where(live, x, el), won = mapsWon(x, w.gi, w.f >= 1);
      return `<button type="button" data-cs="${i}" aria-pressed="${i === pick}"><span class="lg">${logo(s.teams?.[x.a])}</span>${esc(s.teams?.[x.a]?.name || "")} ${won[0]}-${won[1]} ${esc(s.teams?.[x.b]?.name || "")}<span class="lg">${logo(s.teams?.[x.b])}</span></button>`;
    }).join(""));

    // zoom na área do round
    const zs = ZOOM, zx = clamp(50 - rd.poi[0] * zs, 100 - 100 * zs, 0), zy = clamp(50 - rd.poi[1] * zs, 100 - 100 * zs, 0);
    Object.assign(view.world.style, { left: zx + "%", top: zy + "%", width: zs * 100 + "%", height: zs * 100 + "%" });

    // safe do round: fecha no meio da área durante o combate (no 4v4 ela dá 50 de dano por segundo)
    const zd = SAFE_START - (SAFE_START - SAFE_END) * smooth(clamp((f - BUY_END) / (1 - BUY_END), 0, 1));
    Object.assign(view.zone.style, { left: rd.poi[0] + "%", top: rd.poi[1] + "%", width: zd + "%", height: zd + "%" });

    // quem morreu até agora neste round
    const shown = rd.kills.filter(k => k.t <= f), dead = new Map(shown.map(k => [(1 - k.ks) + "|" + k.v, k]));
    const before = [0, 0]; g.rounds.slice(0, at.ri).forEach(x => before[x.win]++);
    const scoreNow = f >= 1 ? rd.sc : before;
    const phase = at.done ? "end" : f >= 1 ? "end" : f < BUY_END ? "buy" : "fight";

    // jogadores no mapa
    const pos = new Map(), live8 = new Set();
    [0, 1].forEach(ti => rd.buy[ti].forEach((p, k) => {
      const id = ti + "|" + k, death = dead.get(id);
      let at2 = spot(map, rd, ti, k, death ? death.t : f);
      const hit = rd.kills.find(x => x.ks === ti && x.k === k && Math.abs(x.t - f) < .04); // quem atira chega um pouco mais perto
      if (hit && !death) { const v = spot(map, rd, 1 - ti, hit.v, hit.t); at2 = { x: at2.x + (v.x - at2.x) * .3, y: at2.y + (v.y - at2.y) * .3 }; }
      pos.set(id, at2); live8.add(id);
      let d = dots.get(id);
      if (!d) {
        d = document.createElement("div"); d.className = "ms-p"; d.style.setProperty("--c", SIDE_COLOR[ti]);
        view.layer.append(d); dots.set(id, d);
      }
      const html = `<span class="ball">${logo(teams[ti])}</span><span class="nick">${esc(p.n)}</span>`;
      if (d.dataset.n !== p.n) { d.innerHTML = html; d.dataset.n = p.n; }
      d.classList.toggle("dead", !!death);
      d.style.left = clamp(at2.x, 1, 99) + "%"; d.style.top = clamp(at2.y, 1, 99) + "%";
    }));
    for (const [id, d] of dots) if (!live8.has(id)) { d.remove(); dots.delete(id); }

    // drop evolutivo no meio da área
    const dr = rd.drop;
    if (dr && f >= dr.t - .12 && f < dr.t + .03) {
      view.drop.hidden = false; view.drop.style.left = rd.poi[0] + "%"; view.drop.style.top = rd.poi[1] + "%";
      view.drop.textContent = "📦 Nv." + dr.tier;
    } else view.drop.hidden = true;

    // ticker: abates e drop deste round
    const lines = [];
    if (phase === "buy") lines.push(`<div>🛒 ${esc(t_("Compra"))} · ${esc(t_("Round {0}", rd.n))}</div>`);
    if (dr && f >= dr.t) lines.push(`<div class="rev">📦 ${esc(t_("Drop evolutivo"))} Nv.${dr.tier}: ${esc(teams[dr.ti]?.name || "")}</div>`);
    shown.slice(-4).forEach(k => lines.push(k.z ? `<div>☠️ <span style="color:${SIDE_COLOR[1 - k.ks]}">${esc(rd.buy[1 - k.ks][k.v].n)}</span> ${esc(t_("morreu para a safe"))}</div>` : `<div>🔫 <b style="color:${SIDE_COLOR[k.ks]}">${esc(rd.buy[k.ks][k.k].n)}</b> → <span style="color:${SIDE_COLOR[1 - k.ks]}">${esc(rd.buy[1 - k.ks][k.v].n)}</span> <small>${esc(k.w)}</small></div>`));
    setHTML(view.ticker, "ticker", lines.slice(-5).join(""));

    // fim do round / da série
    const won = mapsWon(sr, at.gi, f >= 1 && at.ri === g.rounds.length - 1);
    let banner = "";
    if (at.done) { const w = won[0] > won[1] ? 0 : 1; banner = `<span class="lg">${logo(teams[w])}</span><span>${esc(teams[w]?.name || "")} ${esc(t_("venceu a série"))} ${won[0]}-${won[1]}</span>`; }
    else if (f >= .97) {
      const lastOfMap = at.ri === g.rounds.length - 1;
      banner = `<span class="lg">${logo(teams[rd.win])}</span><span>${esc(teams[rd.win]?.name || "")} ${esc(lastOfMap ? t_("venceu o mapa") : t_("venceu o round {0}", rd.n))} · ${rd.sc[0]}-${rd.sc[1]}</span>`;
    }
    view.win.hidden = !banner; setHTML(view.win, "win", banner);

    // lado esquerdo: mapa, round, placar
    const phaseLabel = { buy: t_("COMPRA"), fight: t_("COMBATE"), end: at.done ? t_("SÉRIE ENCERRADA") : t_("FIM DO ROUND") }[phase];
    setHTML(view.side, "side", `<span class="k">${esc(t_("MAPA {0}/{1}", at.gi + 1, sr.bo))}</span><span class="v" style="font-size:16px">${esc(MAP_LABEL[map] || map)}</span>
      <span class="k">${esc(t_("ROUND {0}", rd.n))}</span><small>📍 ${esc(rd.pn)}</small>
      <div class="cs-score"><span class="a">${scoreNow[0]}</span><i>:</i><span class="b">${scoreNow[1]}</span></div>
      <small>☠️ ${esc(t_("Fora da safe: {0} de dano por segundo", SAFE_DPS))}</small>
      <small>${esc(t_("Série"))}: ${won[0]}-${won[1]} · BO${sr.bo}</small>
      <span class="cs-phase ${phase}">${esc(phaseLabel)}</span><div class="cs-bar"><i style="width:${Math.round(f * 100)}%"></i></div>`);

    // lado direito: cada time com o que comprou
    const mapKills = (ti, k) => g.rounds.slice(0, at.ri).reduce((n, x) => n + x.kills.filter(y => y.ks === ti && y.k === k).length, 0) + shown.filter(y => y.ks === ti && y.k === k).length;
    setHTML(view.teams, "teams", [0, 1].map(ti => `<div class="ms-team" style="--c:${SIDE_COLOR[ti]}"><div class="top"><span class="lg">${logo(teams[ti])}</span><span class="nm">${esc(teams[ti]?.name || "")}</span><span class="tk">${scoreNow[ti]}</span></div>` +
      rd.buy[ti].map((p, k) => `<div class="cs-pl${dead.has(ti + "|" + k) ? " dead" : ""}"><span class="nm">${esc(p.n)}</span><span class="k">${mapKills(ti, k) ? "🎯" + mapKills(ti, k) : ""}</span>` +
        `<span class="eq">🔫 ${esc(p.w || t_("Pistola"))}${p.c ? " · 🦺" : ""}${p.h ? " · ⛑️" : ""}${p.g ? " · 🧊" : ""} · <b>🪙 ${p.$}</b></span></div>`).join("") + `</div>`).join(""));
  }

  function tick() {
    const s = state(), c = s?.ch, live = c?.live;
    if (!(s?.st === "champ" && c?.mode !== "br" && live?.cs?.length && live.roundMs)) { if (section) section.hidden = true; return; }
    ensureSection(); section.hidden = false;
    render(s, live);
  }
  setInterval(tick, 200);
})();
