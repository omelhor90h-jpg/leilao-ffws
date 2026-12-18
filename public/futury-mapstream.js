/*
 * MapStream 2D do Leilão FFWS (Battle Royale) — motor 60 FPS com GPU transform + Canvas FX.
 *
 * Dois modos:
 * - Antes da queda: cada técnico clica no mapa para escolher onde o time cai (socket "drop")
 *   e pode inspecionar as mochilas (🎒) com armas aleatórias e suas estatísticas reais.
 * - Durante a queda: interpola posições, câmera e safe a 60 FPS cravados (requestAnimationFrame)
 *   usando transform: translate3d e Canvas 2D para tempestade/safe/moedas/tiros, sem layout thrashing.
 */
(function () {
  "use strict";

  const SPEEDS = [2, 3, 4, 6];
  const speedOf = s => SPEEDS.includes(s?.ch?.speed) ? s.ch.speed : 4;
  const MAX_HP = 200;
  const CALL_RADIUS = 9;
  const COIN_REACH = 5;
  const MAX_TEAMS = 12;
  // times desta queda: na Classificatória + Final com mais de 12 times, só os 12 que jogam (o servidor manda ids)
  const inQueda = (s, live) => { const all = s?.teams || [], ids = live ? live.ids : s?.ch?.ids; return ids ? all.filter(t => ids.includes(t.id)) : all; };
  const byId = (s, id) => (s?.teams || [])[id];
  const HEAL_WAIT = 2;
  const HEAL_RATE = 25;
  const GAS_DMG = [0, 4, 10, 22, 42, 68, 95]; // sincronizado com server.js (fases 1 a 7)
  const KIT_HP = 75;
  const KIT_CHANCE = 12;
  const KIT_MAX = 3;
  const MAX_ROT = 10;
  const RADIO_COST = 2, RADIO_MAX = 2, GERA_COST = 7, GERA_STOCK = 5, GERA_PER_TEAM = 2, GERA_R = 5, GERA_THROW = 20; // mesmos valores do servidor (área do raio e alcance da mira) // Gera Raio: 7 moedas, só os 5 primeiros times de cada queda
  let liveMsg = null;
  const MAP_IMAGES = { bermuda: "/maps/bermuda.webp?v=2", kalahari: "/maps/kalahari.webp?v=2", purgatorio: "/maps/purgatorio.webp?v=2", nexterra: "/maps/nexterra.webp?v=2", solara: "/maps/solara.webp?v=2" };
  const MAP_LABEL = { bermuda: "Bermuda", kalahari: "Kalahari", purgatorio: "Purgatório", nexterra: "Nexterra", solara: "Solara" };
  const COLORS = ["#ff4d4d", "#4da6ff", "#ffd24d", "#4dff88", "#c44dff", "#ff8c1a", "#1affd5", "#ff4da6", "#a6ff4d", "#8080ff", "#f0f0f0", "#d4a017"];
  const SLOT_LABEL = { sniper: "Sniper", rifle: "Rifle", close: "Curta", throw: "Arrem." };

  const state = () => (typeof S !== "undefined" ? S : null);
  const t_ = (text, ...args) => (typeof ui === "function" ? ui(text, ...args) : text);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const logo = t => (typeof lg === "function" ? lg(t?.logo || t?.name || "") : "");
  const color = id => state()?.teams?.find(t => t.id === id)?.color || COLORS[id % COLORS.length]; // escudo próprio pode ter cor de destaque
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const pad = n => String(n).padStart(2, "0");
  const clock = ms => pad(Math.floor(ms / 60000)) + ":" + pad(Math.floor(ms / 1000) % 60);
  const seed = (...parts) => { let h = 2166136261; for (const ch of parts.join("|")) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };
  const starters = t => (t?.p || []).filter(Boolean).slice(0, 4);

  // ---------- estilos ----------
  const style = document.createElement("style");
  style.textContent = `
#ftMapstream{padding:0;overflow:hidden;background:#0b0f19;border-color:rgba(255,255,255,.1)}
.ms-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid rgba(255,255,255,.08);font-size:11px;font-weight:800;color:rgba(255,255,255,.86);letter-spacing:.04em;background:linear-gradient(180deg,rgba(255,255,255,.04),rgba(255,255,255,.01))}
.ms-head .live{color:#34d399;white-space:nowrap}.ms-head .plan{color:#fbbf24;white-space:nowrap}
.ms-speed{display:inline-flex;gap:4px;margin-left:auto;align-items:center}
.ms-speed button{padding:2px 8px;font-size:11px;font-weight:800;border-radius:6px;background:#161e2e;color:#cbd5e1;border:1px solid rgba(148,163,184,.25);cursor:pointer;line-height:1.3}
.ms-speed button[aria-pressed="true"]{background:#34d399;color:#04130c;border-color:#34d399}
.ms-speed b{color:#34d399}
.ms-row{display:flex;flex-wrap:wrap}
.ms-side{padding:10px 12px;color:#fff;display:flex;flex-direction:column;gap:5px}
.ms-side-top{display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap}
.ms-side .k{font-size:10px;font-weight:900;color:#38bdf8;letter-spacing:.06em;text-transform:uppercase}
.ms-side .v{font-size:24px;font-weight:900;font-variant-numeric:tabular-nums;line-height:1.05}
.ms-side .meta-pills{display:flex;flex-wrap:wrap;gap:5px;margin-top:2px}
.ms-side .meta-pill{font-size:10.5px;font-weight:700;padding:2px 7px;border-radius:999px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.09);color:#e2e8f0;white-space:nowrap}
.ms-side .meta-pill.gas{color:#fca5a5;border-color:rgba(248,113,113,.3);background:rgba(239,68,68,.12)}
.ms-side small{color:rgba(226,232,240,.66);font-size:10.5px;line-height:1.35}
.ms-map-card{border-radius:12px;overflow:hidden;border:1px solid rgba(255,255,255,.11);background:#070a12;box-shadow:0 14px 36px rgba(0,0,0,.45)}
.ms-map{width:100%;position:relative;container-type:inline-size;aspect-ratio:1/1;overflow:hidden;background:#05060a;user-select:none;contain:layout paint style}
.ms-world{position:absolute;left:0;top:0;width:100%;height:100%;transform-origin:0 0;will-change:transform}
.ms-world>img.bg{position:absolute;inset:0;width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;object-fit:fill;opacity:.92;pointer-events:none;display:block}
.ms-fx{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;display:block}
.ms-overlay{position:absolute;inset:0;pointer-events:none;z-index:3;overflow:hidden}
.ms-map.pick{cursor:crosshair}
.ms-map.rot{cursor:alias}
.ms-radio-status{position:absolute;inset:auto auto 10px 10px;z-index:6;max-width:calc(100% - 20px);padding:5px 9px;border:1px solid #93c5fd;border-radius:7px;background:#0f172a;color:#eff6ff;font-size:11px;font-weight:800;pointer-events:none}
.ms-radio-status[data-state=active]{border-color:#fde047;color:#fde047}
.ms-radio-status[hidden]{display:none}
.ms-leaders{position:absolute;right:10px;bottom:10px;z-index:5;display:grid;gap:6px;width:min(230px,calc(100% - 20px));pointer-events:none}
.ms-leader{display:grid;grid-template-columns:34px minmax(0,1fr) auto;align-items:center;gap:8px;border:1px solid var(--award);border-radius:8px;background:#101827f5;color:#fff;padding:5px 8px;box-shadow:0 3px 10px #0008;--award:#facc15}
.ms-leader.damage{--award:#fb923c}
.ms-leader-portrait{width:34px;height:38px;object-fit:cover;object-position:center top;border-radius:4px;background:#0a0f18}
.ms-leader-copy,.ms-leader-value{display:grid;gap:2px;line-height:1.1}
.ms-leader-copy small{color:var(--award);font-size:10px;font-weight:800}
.ms-leader-copy b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:#fff}
.ms-leader-value{text-align:right;color:#cbd5e1;font-size:9px}
.ms-leader-value b{color:var(--award);font-size:16px;font-variant-numeric:tabular-nums}
.ms-elim-pin{position:absolute;left:0;top:0;z-index:7;display:grid;place-items:center;width:24px;height:24px;border-radius:50%;border:2px solid #fca5a5;background:#521414;color:#fff;box-shadow:0 0 0 4px #450a0a9c;font-size:12px}
.ms-elim-pin[hidden]{display:none}
.ms-elim-pin b{position:absolute;bottom:calc(100% + 5px);left:50%;transform:translateX(-50%);width:max-content;max-width:110px;overflow:hidden;text-overflow:ellipsis;padding:3px 5px;background:#451419;color:#fff;border-radius:4px;font-size:10px}
.ms-store,.ms-mark,.ms-loot,.ms-drop,.ms-p{position:absolute;left:0;top:0;will-change:transform}
.ms-store{font-size:11px;line-height:1;width:18px;height:18px;display:grid;place-items:center;border-radius:50%;background:rgba(10,14,24,.78);border:1px solid rgba(255,255,255,.35);opacity:.82;pointer-events:none}
.ms-store.hot{opacity:1;border-color:#4ade80;box-shadow:0 0 0 3px rgba(74,222,128,.35),0 0 12px #4ade80}
.ms-mark{width:17px;height:17px;display:grid;place-items:center;font-size:10px;line-height:1;border-radius:5px;pointer-events:none}
.ms-mark.h{background:rgba(15,118,110,.92);border:1px solid #5eead4}
.ms-mark.b{background:rgba(28,25,23,.92);border:1px solid #fbbf24}
.ars{width:12px;height:12px;display:inline-block;vertical-align:-2px}
.ms-mark.used{opacity:.26;filter:grayscale(1)}
.ms-mark.hot{opacity:1;box-shadow:0 0 0 3px rgba(45,212,191,.42),0 0 12px #2dd4bf}
.ms-loot{font-size:12px;line-height:1;pointer-events:none;z-index:2}
.ms-p{display:flex;flex-direction:column;align-items:center;gap:1px;pointer-events:none;z-index:3;contain:layout style}
.ms-p .ball{width:24px;height:24px;border-radius:50%;border:2px solid var(--c);background:#111;display:grid;place-items:center;overflow:hidden;position:relative}
.ms-p .ball img{width:100%;height:100%;object-fit:contain}.ms-p .ball .bd{font-size:7px}
.ms-p .nick{font-size:10px;line-height:1.15;color:#fff;background:rgba(0,0,0,.72);padding:0 4px;border-radius:3px;white-space:nowrap;max-width:80px;overflow:hidden;text-overflow:ellipsis}
.ms-p .hp{width:30px;height:3px;border-radius:2px;background:rgba(255,255,255,.2);overflow:hidden}
.ms-p .hp i{display:block;width:100%;height:100%;background:#4ade80;transform-origin:0 50%;will-change:transform}
.ms-p.dead,.ms-p.down{opacity:0;visibility:hidden}
#ftMapstream img[src$="/laff/logos/K9.png"],.ms-map-card img[src$="/laff/logos/K9.png"],.ms-teams img[src$="/laff/logos/K9.png"]{filter:brightness(0) invert(1)}
.ms-p.heal .hp{box-shadow:0 0 0 1px #4ade80,0 0 5px #4ade80}
.ms-p.heal .ball::after{content:"+";position:absolute;top:-7px;right:-7px;font:900 11px/1 sans-serif;color:#4ade80;text-shadow:0 0 3px #000}
.ms-p.fk .ball{box-shadow:0 0 0 2px #fde047,0 0 10px #fde047}.ms-p.fv .ball{box-shadow:0 0 0 2px #f87171,0 0 10px #f87171}.ms-p.fk,.ms-p.fv{z-index:6}.ms-p.picked .nick{background:#fde047;color:#111}
.ms-p.fol .ball{box-shadow:0 0 0 2px #fff,0 0 10px #fff}
.ms-drop{display:flex;flex-direction:column;align-items:center;gap:2px;pointer-events:none;z-index:4}
.ms-drop .ring{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);border-radius:50%;border:1px dashed var(--c);background:color-mix(in srgb,var(--c) 14%,transparent)}
.ms-drop .ball{width:21px;height:21px;border-radius:50%;border:2px solid var(--c);background:#111;overflow:hidden;display:grid;place-items:center;position:relative;z-index:1}
.ms-drop .ball img{width:100%;height:100%;object-fit:contain}
.ms-drop .nick{font-size:10px;font-weight:800;color:#fff;background:rgba(0,0,0,.74);padding:1px 5px;border-radius:4px;white-space:nowrap;position:relative;z-index:1}
.ms-drop.me .ball{box-shadow:0 0 0 3px #fbbf24,0 0 14px #fbbf24}
.ms-drop.clash .ring{border:2px solid #f87171;background:rgba(248,113,113,.18)}
.ms-elim{position:absolute;left:50%;top:13%;transform:translateX(-50%);z-index:7;display:flex;align-items:center;gap:9px;padding:8px 14px;border-radius:12px;background:linear-gradient(90deg,#7f1d1d,#450a0a);border:1px solid #f87171;box-shadow:0 8px 26px #000a;color:#fff;font-size:13px;white-space:nowrap;flex-wrap:wrap;justify-content:center;row-gap:4px;max-width:94%;width:max-content;box-sizing:border-box;pointer-events:none}
.ms-elim[hidden]{display:none}.ms-elim .lg{width:28px;height:28px;display:grid;place-items:center;border-radius:50%;background:#111;overflow:hidden}.ms-elim .lg img{width:100%;height:100%;object-fit:contain}.ms-elim .tot{padding:2px 8px;border-radius:8px;background:rgba(0,0,0,.35);color:#fde68a;font-size:11.5px;white-space:nowrap}.ms-elim .tot b{color:#fff}.ms-elim .pl{font-weight:900;color:#fca5a5}.ms-elim b::before{content:"💀 "}
.ms-ticker{position:absolute;top:8px;right:8px;display:flex;flex-direction:column;gap:4px;align-items:flex-end;max-width:74%;z-index:5;pointer-events:none}
.ms-ticker .kf{display:flex;align-items:center;gap:5px;font-size:11px;font-weight:700;color:#fff;background:rgba(7,10,18,.84);padding:3px 8px;border-radius:5px;border-right:2px solid transparent;white-space:nowrap;max-width:100%;overflow:hidden}
.ms-ticker .kf:nth-child(3){opacity:.85}.ms-ticker .kf:nth-child(4){opacity:.7}
.ms-ticker .kf b{color:#fff;overflow:hidden;text-overflow:ellipsis;max-width:110px}.ms-ticker .kf b.v{color:rgba(255,255,255,.62)}.ms-ticker .kf b.me{color:#fde047}
.ms-ticker .kf small{font-size:10px;font-weight:600;color:rgba(255,255,255,.62)}
.ms-ticker .kf .lg{width:14px;height:14px;flex:none;display:inline-grid;place-items:center}.ms-ticker .kf .lg img{width:100%;height:100%;object-fit:contain}.ms-ticker .kf .ic{font-size:11px;line-height:1}
.ms-ticker .kf .wp{font-size:9px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#93c5fd}
.ms-ticker .kf.call{border-right-color:#f87171}.ms-ticker .kf.rev{border-right-color:#4ade80}
.ms-ticker .kf.mine{background:rgba(10,14,26,.92);border-right:3px solid #facc15}
.ms-ticker .kf.mine.lost{border-right-color:#ef4444}
.ms-banner{position:absolute;left:8px;right:8px;bottom:8px;z-index:6;font-size:12px;font-weight:700;color:#fff;background:rgba(0,0,0,.75);padding:6px 10px;border-radius:8px;border:1px solid rgba(255,255,255,.15);pointer-events:none}
.ms-banner.win{left:50%;top:50%;right:auto;bottom:auto;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;gap:4px;padding:16px 30px 14px;border-radius:16px;background:radial-gradient(circle at 50% 30%,rgba(60,40,0,.94),rgba(0,0,0,.9));border:2px solid #fbbf24;box-shadow:0 0 30px rgba(251,191,36,.5);text-align:center}
.ms-banner.win .lg{width:80px;height:80px;display:grid;place-items:center}.ms-banner.win .lg img{max-width:100%;max-height:100%;object-fit:contain}
.ms-banner.win b{font-size:38px;line-height:1;letter-spacing:2px;font-style:italic;background:linear-gradient(180deg,#fff7c2,#fbbf24 55%,#b45309);-webkit-background-clip:text;background-clip:text;color:transparent}
.ms-banner.win .tn{font-size:20px;font-weight:900;letter-spacing:1px;text-transform:uppercase;color:#fff}
.ms-teams{padding:10px;color:#fff;display:flex;flex-direction:column;gap:7px;overflow-y:auto;scrollbar-width:thin;scrollbar-color:rgba(148,163,184,.3) transparent}
.ms-teams .hd{display:flex;justify-content:space-between;align-items:center;font-size:10.5px;font-weight:800;color:rgba(203,213,225,.7);text-transform:uppercase;letter-spacing:.06em;padding:0 2px}
.ms-follow{display:flex;align-items:center;gap:6px;font-size:10.5px;font-weight:700;color:#cbd5e1;padding:0 2px}
.ms-follow button{padding:1px 7px;font-size:10.5px;border-radius:5px;background:#1a2233;color:#cbd5e1;border:1px solid #334155;cursor:pointer}
.ms-team{border:1px solid rgba(255,255,255,.08);border-left:3px solid var(--c);border-radius:8px;padding:6px 8px;background:rgba(255,255,255,.025);cursor:pointer;transition:background .15s,border-color .15s}
.ms-team:hover{background:rgba(255,255,255,.055);border-color:rgba(255,255,255,.16)}
.ms-team.fol{box-shadow:0 0 0 1.5px var(--c);background:rgba(255,255,255,.07)}
.ms-team.out{opacity:.38}
.ms-team .eye{font-size:10px;opacity:0}.ms-team:hover .eye{opacity:.6}.ms-team.fol .eye{opacity:1}
.ms-team .top{display:flex;align-items:center;gap:5px;font-size:11.5px;font-weight:800;margin-bottom:3px}
.ms-team .top .lg{width:18px;height:18px;display:grid;place-items:center;flex:none}.ms-team .top .lg img{width:100%;height:100%;object-fit:contain}
.ms-team .top .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ms-team .top .ct{font-size:10.5px;color:rgba(255,255,255,.65);font-variant-numeric:tabular-nums;white-space:nowrap}
.ms-team .loot{font-size:10px;font-weight:900;white-space:nowrap;opacity:.8}.ms-team .loot.l3{color:#fef08a}.ms-team .loot.l4{color:#fde047}.ms-team .loot.l5{color:#f59e0b}.ms-team .loot.max{color:#fb923c}
.ms-team .co{font-size:10.5px;font-weight:800;color:#facc15;white-space:nowrap}
.ms-team .tk{font-size:10.5px;font-weight:900;color:#fde68a;white-space:nowrap}
/* Linha compacta de jogador: nome + arma colados à esquerda, sem vazio; stats sem corte */
.ms-pl{display:grid;grid-template-columns:minmax(0,1fr) auto 38px 25px;align-items:center;gap:6px;font-size:10.5px;margin-top:3px;line-height:1.25}
.ms-pl .pl-id{display:flex;align-items:center;gap:5px;min-width:0}
.ms-pl .pl-nm{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700;color:#f1f5f9}
.ms-pl .wep{flex:0 0 auto;font-size:9.5px;font-weight:700;color:#cbd5e1;background:rgba(148,163,184,.13);border:1px solid rgba(148,163,184,.16);padding:0 5px;border-radius:4px;max-width:96px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:1.45}
.ms-pl .pk{display:inline-flex;align-items:center;justify-content:flex-end;gap:4px;font-size:10px;font-weight:800;white-space:nowrap;font-variant-numeric:tabular-nums}
.ms-pl .pk .st-k{color:#fde047}.ms-pl .pk .st-k.z{color:rgba(148,163,184,.45);font-weight:700}
.ms-pl .pk .st-m{color:#7dd3fc}.ms-pl .pk .st-c{color:#fbbf24}
.ms-pl .bar{height:5px;border-radius:3px;background:rgba(255,255,255,.12);overflow:hidden}
.ms-pl .bar i{display:block;width:100%;height:100%;transform-origin:0 50%;will-change:transform}
.ms-pl b{text-align:right;font-variant-numeric:tabular-nums;font-weight:800;white-space:nowrap;font-size:10px;color:#e2e8f0}
.ms-pl.down .pl-nm{color:#fca5a5}.ms-pl.dead{opacity:.42}.ms-pl.dead .pl-nm{text-decoration:line-through}
.ms-help{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 12px;color:rgba(226,232,240,.84);font-size:11.5px;background:rgba(15,23,42,.65);border-bottom:1px solid rgba(255,255,255,.08)}
.ms-help[hidden]{display:none}
.ms-gera-hud{position:absolute;left:50%;top:10px;transform:translateX(-50%);z-index:45;padding:8px 14px;border-radius:10px;font:900 13px/1.2 sans-serif;letter-spacing:.02em;white-space:nowrap;color:#111;background:linear-gradient(90deg,#facc15,#fb923c);box-shadow:0 0 0 2px rgba(0,0,0,.45),0 0 18px rgba(250,204,21,.6);cursor:pointer;animation:msGeraPulse 1.2s ease-in-out infinite}
.ms-gera-hud[hidden]{display:none}
.ms-gera-hud.busy{background:#334155;color:#fde68a;animation:none;cursor:default}
.ms-gera-hud.aim{background:#ef4444;color:#fff;animation:none;pointer-events:none}
@keyframes msGeraPulse{50%{box-shadow:0 0 0 2px rgba(0,0,0,.45),0 0 32px rgba(250,204,21,.95);transform:translateX(-50%) scale(1.04)}}
.ms-gera-hud.danger{background:#b91c1c;color:#fff;animation:msGeraDanger .6s ease-in-out infinite;cursor:default}
.ms-gera-hud.live{background:linear-gradient(90deg,#7c3aed,#c026d3);color:#fff;animation:none;cursor:default}
@keyframes msGeraDanger{50%{box-shadow:0 0 0 2px rgba(0,0,0,.45),0 0 28px rgba(239,68,68,.95);transform:translateX(-50%) scale(1.05)}}
.ms-help .ms-gera-card{display:inline-flex;align-items:center;gap:8px;padding:5px 10px 5px 8px;border-radius:10px;border:1px solid rgba(250,204,21,.45);background:rgba(250,204,21,.08);color:#fde68a;text-align:left;position:relative;overflow:hidden;min-width:190px}
.ms-gera-card .ic{font-size:20px;line-height:1;filter:drop-shadow(0 0 6px rgba(250,204,21,.7))}
.ms-gera-card .tx{display:flex;flex-direction:column;line-height:1.15}
.ms-gera-card .tx b{font-size:12px;font-weight:900;letter-spacing:.02em}
.ms-gera-card .tx small{font-size:10.5px;opacity:.8}
.ms-gera-card .bar{position:absolute;left:0;right:0;bottom:0;height:3px;background:rgba(255,255,255,.12)}
.ms-gera-card .bar i{display:block;height:100%;background:#e879f9}
.ms-gera-card.st-ready,.ms-gera-card.st-buy{background:linear-gradient(90deg,#facc15,#fb923c);color:#111;border-color:#facc15;animation:msGeraBtn 1.2s ease-in-out infinite}
.ms-gera-card.st-ready .ic,.ms-gera-card.st-buy .ic{filter:none}
.ms-gera-card.st-buy{animation:none}
.ms-gera-card.st-aim{background:#ef4444;color:#fff;border-color:#fca5a5}
.ms-gera-card.st-live{background:linear-gradient(90deg,#6d28d9,#a21caf);color:#fff;border-color:#e879f9}
.ms-gera-card.st-used,.ms-gera-card.st-out,.ms-gera-card.st-poor{opacity:.6;filter:grayscale(.4)}
.ms-gera-card.st-busy{border-style:dashed}
@keyframes msGeraBtn{50%{box-shadow:0 0 16px rgba(250,204,21,.85)}}
.ms-team .gera{color:#facc15;filter:drop-shadow(0 0 4px rgba(250,204,21,.8))}
.ms-help .warn{color:#fca5a5;font-weight:800}
.ms-tabs{display:inline-flex;flex-wrap:wrap;gap:5px;align-items:center}
.ms-tabs button{padding:4px 10px;font-size:11px;font-weight:800;border-radius:7px;background:#1a2233;color:#cbd5e1;border:1px solid #334155;cursor:pointer}
.ms-tabs button[aria-pressed=true]{background:#0ea5e9;color:#04121f;border-color:#38bdf8}
.ms-tabs button:disabled{opacity:.55;cursor:default}
.ms-tabs kbd{display:inline-grid;place-items:center;min-width:15px;height:15px;padding:0 3px;margin-left:3px;border:1px solid #475569;border-radius:4px;background:#0b1220;color:#94a3b8;font-size:9.5px;line-height:1}
.ms-tabs button.ready{background:#16a34a;color:#fff;border-color:#4ade80}
.pick-clock{color:#facc15}
#fd [data-ev]{cursor:pointer;border-radius:6px}#fd [data-ev]:hover{background:#ffffff14}
@media(max-width:600px){
 .ms-ticker{top:4px;right:4px;max-width:calc(100% - 8px);gap:3px}
 .ms-ticker .kf{font-size:9.5px;padding:2px 6px;gap:4px}
 .ms-ticker .kf b{max-width:68px}
 .ms-pl{grid-template-columns:minmax(0,1fr) auto 32px 24px;gap:4px;font-size:10px}
 .ms-pl .wep{max-width:74px;font-size:9px;padding:0 4px}
 .ms-pl .pk{gap:3px;font-size:9.5px}
}
`;
  document.head.append(style);

  // ---------- estrutura & montagem nos slots do layout Paint ----------
  let section = null, view = null, mode = null, dots = new Map(), teamHeading = new Map(), drawn = {}, mountedInSlots = false;
  let mapW = 500, mapH = 500, mapRO = null;

  function getSlots() {
    const mapSlot = document.getElementById("msMapSlot");
    const teamsSlot = document.getElementById("msTeamsSlot");
    const sideSlot = document.getElementById("msSideSlot");
    const helpSlot = document.getElementById("msHelpSlot");
    return mapSlot && teamsSlot && sideSlot && helpSlot ? { mapSlot, teamsSlot, sideSlot, helpSlot } : null;
  }

  function ensureSection() {
    if (section && section.isConnected) return;
    section = document.createElement("section");
    section.id = "ftMapstream";
    section.className = "panel";
    section.hidden = true;
    const v = document.getElementById("v");
    if (v) v.insertAdjacentElement("afterend", section);
    mode = null;
  }

  let lastMap = null;
  function cityFade(mapId) {
    const box = view?.map; if (!box) return;
    const el = document.createElement("div");
    el.style.cssText = "position:absolute;inset:0;z-index:50;background:#000;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:6px;color:#fff;font-weight:900;letter-spacing:.08em;text-transform:uppercase;pointer-events:none";
    el.innerHTML = `<small style="opacity:.6;font-size:.75rem">${esc(t_("Próxima cidade"))}</small><span style="font-size:1.6rem">${esc(MAP_LABEL[mapId] || mapId)}</span>`;
    box.appendChild(el);
    el.animate([{ opacity: 1 }, { opacity: 1, offset: .65 }, { opacity: 0 }], { duration: 1800, easing: "ease-in", fill: "forwards" }).onfinish = () => el.remove();
  }

  function measureMap() {
    if (!view?.map || !view?.fx) return;
    const w = view.map.clientWidth || 500;
    const h = view.map.clientHeight || w;
    if (w < 10 || h < 10) return;
    mapW = w; mapH = h;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (view.fx.width !== pw || view.fx.height !== ph) {
      view.fx.width = pw;
      view.fx.height = ph;
    }
    view.dpr = dpr;
  }

  function build(newMode, mapId) {
    lastMap = mapId;
    mode = newMode + "|" + mapId;
    dots = new Map(); teamHeading = new Map(); drawn = {}; simCache = null; lastDomPaint = 0; lastDomDue = -1;
    if (mapRO) { mapRO.disconnect(); mapRO = null; }

    const slots = getSlots();
    const headHTML = `<div class="ms-head"><span>MAPSTREAM 2D · ${esc(MAP_LABEL[mapId] || mapId)}</span><span class="ms-speed"></span><span class="${newMode === "live" ? "live" : "plan"}">${newMode === "live" ? "● " + esc(t_("PARTIDA SIMULADA")) : "● " + esc(t_("ESCOLHA DE QUEDA"))}</span></div>`;
    const mapInnerHTML = `<div class="ms-map"><div class="ms-world"><img class="bg" alt="" decoding="async" src="${MAP_IMAGES[mapId] || MAP_IMAGES.bermuda}"></div><canvas class="ms-fx"></canvas><div class="ms-overlay"><div class="ms-ground"></div><div class="ms-marks"></div><div class="ms-stores"></div><div class="ms-layer"></div></div><div class="ms-ticker"></div><div class="ms-banner" hidden></div><div class="ms-elim" hidden></div><div class="ms-radio-status" role="status" hidden></div></div>`;

    if (slots) {
      mountedInSlots = true;
      if (section) section.hidden = true;
      slots.sideSlot.innerHTML = `<div class="ms-side"></div>`;
      slots.mapSlot.innerHTML = `<div class="ms-map-card">${headHTML}${mapInnerHTML}</div>`;
      slots.helpSlot.innerHTML = `<div class="ms-help" hidden></div>`;
      slots.teamsSlot.innerHTML = `<div class="ms-teams"></div>`;
      view = {
        root: slots.mapSlot,
        side: slots.sideSlot.querySelector(".ms-side"),
        map: slots.mapSlot.querySelector(".ms-map"),
        world: slots.mapSlot.querySelector(".ms-world"),
        fx: slots.mapSlot.querySelector(".ms-fx"),
        ctx: slots.mapSlot.querySelector(".ms-fx").getContext("2d"),
        layer: slots.mapSlot.querySelector(".ms-layer"),
        ticker: slots.mapSlot.querySelector(".ms-ticker"),
        banner: slots.mapSlot.querySelector(".ms-banner"),
        stores: slots.mapSlot.querySelector(".ms-stores"),
        speed: slots.mapSlot.querySelector(".ms-speed"),
        marks: slots.mapSlot.querySelector(".ms-marks"),
        ground: slots.mapSlot.querySelector(".ms-ground"),
        elim: slots.mapSlot.querySelector(".ms-elim"),
        teams: slots.teamsSlot.querySelector(".ms-teams"),
        help: slots.helpSlot.querySelector(".ms-help"),
        dpr: 1,
        cam: null
      };
    } else {
      mountedInSlots = false;
      ensureSection();
      section.hidden = false;
      section.innerHTML = `${headHTML}<div class="ms-row"><div class="ms-side" style="flex:1 1 130px"></div><div style="flex:3 1 320px">${mapInnerHTML}</div><div class="ms-teams" style="flex:2 1 280px;max-height:640px"></div></div><div class="ms-help" hidden></div>`;
      view = {
        root: section,
        side: section.querySelector(".ms-side"),
        map: section.querySelector(".ms-map"),
        world: section.querySelector(".ms-world"),
        fx: section.querySelector(".ms-fx"),
        ctx: section.querySelector(".ms-fx").getContext("2d"),
        layer: section.querySelector(".ms-layer"),
        ticker: section.querySelector(".ms-ticker"),
        banner: section.querySelector(".ms-banner"),
        stores: section.querySelector(".ms-stores"),
        speed: section.querySelector(".ms-speed"),
        marks: section.querySelector(".ms-marks"),
        ground: section.querySelector(".ms-ground"),
        elim: section.querySelector(".ms-elim"),
        teams: section.querySelector(".ms-teams"),
        help: section.querySelector(".ms-help"),
        dpr: 1,
        cam: null
      };
    }

    view.radioStatus = view.map.querySelector(".ms-radio-status");
    view.elimPin = document.createElement("span");
    view.elimPin.className = "ms-elim-pin";
    view.elimPin.hidden = true;
    view.layer.append(view.elimPin);
    measureMap();
    if (typeof ResizeObserver !== "undefined") {
      mapRO = new ResizeObserver(() => measureMap());
      mapRO.observe(view.map);
    }

    view.map.addEventListener("click", onMapClick);
    view.map.addEventListener("mouseleave", () => { view.aimPt = null; });
    aimNow = () => { // liga a mira já no ponto onde o mouse está (ou no centro do mapa)
      const s = state(), live = s?.ch?.live;
      if (!live || s.cfg.geraEnabled === false || geraSending || activeGera(live, evClock(live, Date.now() - live.start))) return false;
      geraAim = true; view.map.classList.add("pick"); view.map.style.cursor = "crosshair";
      const box = view.map.getBoundingClientRect(), m = lastMouse, inside = m && m.x >= box.left && m.x <= box.right && m.y >= box.top && m.y <= box.bottom;
      view.aimPt = inside ? { sx: (m.x - box.left) / box.width * 100, sy: (m.y - box.top) / box.height * 100 } : { sx: 50, sy: 50 };
      liveMsg = { text: "Clique no mapa onde o raio vai cair.", until: Date.now() + 15000 };
      return true;
    };
    view.map.addEventListener("mousemove", e => {
      { const box = view.map.getBoundingClientRect(); view.aimPt = { sx: (e.clientX - box.left) / box.width * 100, sy: (e.clientY - box.top) / box.height * 100 }; }
      if (geraAim) view.map.style.cursor = "crosshair";
      const s = state();
      if (mode?.startsWith("plan") && canPick(s)) {
        const p = mapPoint(e);
        view.map.style.cursor = isDead(s.ch.nextMap, p) ? "not-allowed" : "";
      }
    });

    // ação já no apertar (pointerdown): a barra é redesenhada a cada lance (moedas mudam) e um "click" inteiro às vezes se perdia → tinha que clicar 2 vezes
    let liveBusy = 0;
    const liveBtn = b => {
      if (!b || b.disabled) return;
      const k = b.dataset.live;
      if (k !== "gera" && Date.now() - liveBusy < 350) return;
      liveBusy = Date.now();
      if (k === "geraUse") {
        if (geraAim) cancelGeraAim();
        else aimNow();
        return;
      }
      if (k === "reroute") {
        if (routeAim) cancelRouteAim();
        else {
          if (geraAim) cancelGeraAim();
          routeAim = true; view.map.classList.add("pick"); view.map.style.cursor = "crosshair";
          liveMsg = { text: "Clique no mapa no ponto da nova rota.", until: Date.now() + 15000 };
        }
        return;
      }
      if (k === "gera") {
        const s = state(), live = s?.ch?.live;
        if (!live || geraBuyRequest?.waiting) return;
        const request = geraBuyRequest ||= {
          room: s.code, round: s.ch.si,
          requestId: Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join(""),
          owned: Number(b.dataset.geraBought) || 0
        };
        request.waiting = true;
        request.until = Date.now() + 8000;
        b.disabled = true;
        const { room, round, requestId } = request;
        socket.timeout(8000).emit("liveAct", { kind: "gera", room, round, requestId }, (error, ok) => {
          if (geraBuyRequest !== request || !sameGeraRound(state(), request)) return;
          if (!error && ok) return; // a confirmação só libera o botão quando a compra aparece no mapa
          if (error) request.waiting = false;
          else geraBuyRequest = null;
          liveMsg = { text: error ? "Compra sem confirmação. Toque novamente para conferir."
            : "Compra recusada. Confira o saldo, o estoque e se o time ainda está vivo.", until: Date.now() + 3500 };
        });
        return;
      }
      socket.emit("liveAct", k === "barr" ? { kind: "barr", i: +b.dataset.i } : { kind: "radio" }, ok => {
        liveMsg = { text: ok ? (k === "barr" ? "Barracão aberto!" : "Rádio comprado: a próxima safe aparece em amarelo.") : (k === "barr" ? "Não deu para abrir: longe, sem moedas ou outro time chegou antes." : "Não deu para comprar o rádio."), until: Date.now() + 3500 };
      });
    };
    view.help.addEventListener("pointerdown", e => { if (e.button === 0) liveBtn(e.target.closest("[data-live]")); });
    view.help.addEventListener("click", e => { if (e.detail === 0) liveBtn(e.target.closest("[data-live]")); }); // teclado (Enter/Espaço)
    // O ouvinte único no documento usa a ação da tela montada no momento.
    onKey = e => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.target.isContentEditable || view.help.hidden) return;
      const k = ["KeyG", "KeyE", "KeyR", "KeyC", "KeyM"].includes(e.code) ? e.code.slice(-1).toLowerCase() : (e.key || "").toLowerCase();
      if (geraAim && k === "escape") { e.preventDefault(); cancelGeraAim(); return; }
      if (routeAim && k === "escape") { e.preventDefault(); cancelRouteAim(); return; }
      if (k === "m") { const rb = view.help.querySelector('[data-live="reroute"]:not([disabled])'); if (rb) { e.preventDefault(); liveBtn(rb); } return; }
      if (geraAim && k === "e") { e.preventDefault(); return; }
      const action = k === "g" ? "gera" : k === "e" ? "geraUse" : k === "r" ? "radio" : k === "c" ? "barr" : null;
      const b = action && view.help.querySelector(`[data-live="${action}"]:not([disabled])`);
      if (b) { e.preventDefault(); liveBusy = 0; liveBtn(b); }
    };
    if (!keyBound) { keyBound = true; document.addEventListener("keydown", e => onKey?.(e)); document.addEventListener("pointermove", e => { lastMouse = { x: e.clientX, y: e.clientY }; }, { passive: true }); }
    view.help.addEventListener("click", e => {
      const b = e.target.closest("[data-pick]"); if (!b || b.disabled) return;
      const s = state(); if (!canPick(s) || planOrder) return;
      if (b.dataset.pick === "undo") {
        sendPlan(s, { kind: "rotUndo" });
      } else if (b.dataset.pick === "radio") {
        sendPlan(s, { kind: "radio", enabled: !s.ch.preRadio });
      } else if (b.dataset.pick === "ready") {
        if (s.ch.pick) sendPlan(s, { kind: "ready" });
      }
    });
  }

  let curGroundList = [], curWeaponStats = {};
  function showBagTip(idx) {
    if (!view?.bagTip) return;
    const bag = curGroundList?.[idx];
    const items = Array.isArray(bag?.[2]) ? bag[2] : [];
    if (!items.length) { view.bagTip.hidden = true; return; }
    view.bagTip.innerHTML = `<div class="bt-hd">🎒 ${esc(t_("Mochila (armas aleatórias)"))}</div>` +
      items.map(w => {
        const st = curWeaponStats?.[w];
        const info = st ? `${SLOT_LABEL[st.s] || st.s} · ${st.dmg} dmg · ${st.wr}% WR` : "";
        return `<div class="bt-row"><b>${esc(w)}</b><small>${esc(info)}</small></div>`;
      }).join("");
    view.bagTip.hidden = false;
  }

  const setHTML = (el, key, html) => { if (el && drawn[key] !== html) { drawn[key] = html; el.innerHTML = html; } };
  const setPos = (el, sx, sy) => { el.style.transform = `translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0) translate(-50%,-50%)`; };

  // ---------- escolha de queda ----------
  function canPick(s) {
    const c = s?.ch;
    return !!(s?.st === "champ" && c?.mode === "br" && c.nextMap && !c.live &&
      c.pick && pickRemaining(c) > 0 && !s.spectator && s.me >= 0 && (!c.ids || c.ids.includes(s.me)));
  }
  let pickMode = "drop", pickLeft = null, pickT0 = 0, geraAim = false, geraSending = false, routeAim = false, routeSending = false, lastMouse = null, aimNow = () => {}, onKey = null, keyBound = false;
  let geraBuyRequest = null;
  const sameGeraRound = (s, request) => !!s?.ch?.live && s.code === request.room && s.ch.si === request.round;
  let planOrder = null, planWarning = null;
  const samePlan = (s, order) => s?.code === order.room && s?.ch?.si === order.round;
  function sendPlan(s, payload) {
    const order = { room: s.code, round: s.ch.si };
    planWarning = null;
    planOrder = order;
    renderPlan(s, true);
    socket.timeout(5000).emit("drop", { ...payload, ...order }, (error, result) => {
      if (planOrder !== order) return;
      planOrder = null;
      const current = state();
      if (!canPick(current) || !samePlan(current, order)) return;
      if (!error && result?.ok && payload.kind === "radio") {
        current.ch.preRadio = result.enabled;
        current.ch.radioSafe = result.radioSafe;
      }
      // Mostra o "Pronto" na hora: aplica a queda localmente assim que o servidor confirma,
      // sem esperar o próximo broadcast de estado (era isso que às vezes atrasava o botão).
      if (!error && result?.ok && payload.kind === "drop" && current.me >= 0 && Number.isFinite(payload.x) && Number.isFinite(payload.y)) {
        current.ch.drops = { ...(current.ch.drops || {}), [current.me]: { x: payload.x, y: payload.y } };
      }
      if (error || !result?.ok) planWarning = { ...order, until: Date.now() + 4000 };
      renderPlan(current, true);
    });
  }
  function pickRemaining(c) {
    if (!c.pick) { pickLeft = null; return 0; }
    if (c.pick.left !== pickLeft) { pickLeft = c.pick.left; pickT0 = Date.now(); }
    return Math.max(0, pickLeft - (Date.now() - pickT0));
  }
  const mapPoint = event => {
    const box = view.map.getBoundingClientRect();
    const pct = (pos, edge, size) => +clamp((pos - edge) / size * 100, 5, 95).toFixed(2);
    return { x: pct(event.clientX, box.left, box.width), y: pct(event.clientY, box.top, box.height) };
  };
  function deadWarn(p) {
    const el = document.createElement("div");
    el.style.cssText = `position:absolute;left:${p.x}%;top:${p.y}%;transform:translate(-50%,-120%);z-index:40;pointer-events:none;background:rgba(127,29,29,.92);color:#fff;border:1px solid #f87171;border-radius:6px;padding:3px 8px;font-size:11px;font-weight:800;white-space:nowrap`;
    el.textContent = "🚫 " + t_("Zona morta: escolha um lugar no chão");
    view.map.appendChild(el); el.animate([{ opacity: 1 }, { opacity: 1, offset: .7 }, { opacity: 0 }], { duration: 1500, fill: "forwards" }).onfinish = () => el.remove();
  }
  function cancelGeraAim() {
    geraAim = false;
    view.map.classList.remove("pick");
    view.map.style.cursor = "";
    liveMsg = null;
  }

  function cancelRouteAim() {
    routeAim = false;
    view.map.classList.remove("pick");
    view.map.style.cursor = "";
    liveMsg = null;
  }
  function fireRouteAt(point) {
    const s = state(), round = s?.ch?.live?.n;
    if (!routeAim || !point || !round || routeSending) return;
    const z = view.camZ || { zs: 1, zx: 0, zy: 0 };
    const x = clamp((point.sx - z.zx) / z.zs, 0, 100), y = clamp((point.sy - z.zy) / z.zs, 0, 100);
    if (isDead(s.ch.live.map, { x, y })) return deadWarn({ x, y });
    cancelRouteAim();
    routeSending = true;
    socket.timeout(8000).emit("liveAct", { kind: "reroute", x: +x.toFixed(1), y: +y.toFixed(1) }, (error, ok) => {
      routeSending = false;
      if (state()?.ch?.live?.n !== round || state()?.code !== s.code) return;
      liveMsg = { text: error ? "O servidor não confirmou a nova rota. Confira o mapa." : ok ? "Nova rota a caminho!" : "Não deu para mudar a rota agora: sem usos, time fora ou queda no fim.", until: Date.now() + 3500 };
    });
  }
  function fireGeraAt(point) {
    const s = state();
    const round = s?.ch?.live?.n;
    if (!geraAim || !point || !round || geraSending) return;
    const z = view.camZ || { zs: 1, zx: 0, zy: 0 };
    const x = clamp((point.sx - z.zx) / z.zs, 0, 100);
    const y = clamp((point.sy - z.zy) / z.zs, 0, 100);
    cancelGeraAim();
    geraSending = true;
    socket.timeout(8000).emit("liveAct", { kind: "geraUse", x: +x.toFixed(1), y: +y.toFixed(1) }, (error, result) => {
      geraSending = false;
      if (state()?.ch?.live?.n !== round || state()?.code !== s.code) return;
      const text = error ? "O servidor não confirmou o raio. Confira o mapa."
        : result ? "Raio lançado!" : "O raio não pôde sair neste lance. Confira se o mapa está livre.";
      liveMsg = { text, until: Date.now() + 3500 };
    });
  }

  function onMapClick(event) {
    const s = state();
    if (routeAim) {
      const box = view.map.getBoundingClientRect();
      fireRouteAt({ sx: (event.clientX - box.left) / box.width * 100, sy: (event.clientY - box.top) / box.height * 100 });
      return;
    }
    if (geraAim) {
      const box = view.map.getBoundingClientRect();
      fireGeraAt({ sx: (event.clientX - box.left) / box.width * 100, sy: (event.clientY - box.top) / box.height * 100 });
      return;
    }
    if (!mode?.startsWith("plan") || !canPick(s) || planOrder) return;
    const point = mapPoint(event);
    if (isDead(s.ch.nextMap, point)) return deadWarn(point);
    const hasDrop = !!s.ch.drops?.[s.me];
    if (hasDrop && (s.ch.rots?.[s.me]?.length || 0) >= MAX_ROT) return;
    sendPlan(s, { ...point, kind: hasDrop ? "rot" : "drop" });
  }
  function clashes(teams, drops) {
    const out = [];
    teams.forEach((a, i) => teams.forEach((b, j) => {
      if (j <= i || !drops[a.id] || !drops[b.id]) return;
      if (Math.hypot(drops[a.id].x - drops[b.id].x, drops[a.id].y - drops[b.id].y) < CALL_RADIUS) out.push([a, b]);
    }));
    return out;
  }
  function drawSpeed(s) {
    const v = speedOf(s), html = s.host ? `<span>⏩</span>${SPEEDS.map(x => `<button type="button" data-speed="${x}" aria-pressed="${x === v}" title="${esc(t_("Velocidade do mapa"))}">${x}x</button>`).join("")}` : `<b>⏩ ${v}x</b>`;
    setHTML(view.speed, "speed", html);
  }
  document.addEventListener("click", e => { const b = e.target.closest?.(".ms-speed [data-speed]"); if (b) socket.emit("speed", +b.dataset.speed); });

  // ---------- Canvas FX (tempestade, safe, moedas, rotas, tiros) a 60 FPS sem box-shadow 9999px ----------
  function worldToScreen(wx, wy, zx, zy, zs) {
    return [(wx * zs + zx) / 100 * mapW, (wy * zs + zy) / 100 * mapH];
  }
  function drawFxPlan(c, teams, drops, rots) {
    const ctx = view.ctx; if (!ctx) return;
    const dpr = view.dpr || 1, W = mapW, H = mapH;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // Moedas no chão
    const coins = c.nextCoins || [];
    if (coins.length) {
      ctx.fillStyle = "#facc15";
      ctx.beginPath();
      for (let i = 0; i < coins.length; i++) {
        const cx = coins[i][0] / 100 * W, cy = coins[i][1] / 100 * H;
        ctx.moveTo(cx + 2.8, cy);
        ctx.arc(cx, cy, 2.8, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    // Safe 1 tracejada
    if (c.nextZone) {
      const zcx = (c.nextZone.sx ?? c.nextZone.x) / 100 * W;
      const zcy = (c.nextZone.sy ?? c.nextZone.y) / 100 * H;
      const zr = zoneDiameter(.1, c.nextZone.d) / 200 * W;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      ctx.arc(zcx, zcy, zr, 0, Math.PI * 2, true);
      ctx.fillStyle = "rgba(3,7,18,0.34)";
      ctx.fill("evenodd");
      ctx.beginPath();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2;
      ctx.arc(zcx, zcy, zr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    if (c.radioSafe) {
      const { x, y, d } = c.radioSafe;
      ctx.save();
      ctx.setLineDash([7, 4]);
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(x / 100 * W, y / 100 * H, d / 200 * W, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    const mapFont = document.documentElement.dataset.theme === "ewc" ? "EWCGear" : "GFF";
    // Rotas escolhidas
    for (const t of teams) {
      if (!drops[t.id] || !rots[t.id]?.length) continue;
      const path = [drops[t.id], ...rots[t.id]];
      ctx.save();
      ctx.strokeStyle = color(t.id);
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      path.forEach((p, idx) => {
        const px = p.x / 100 * W, py = p.y / 100 * H;
        if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.setLineDash([]);
      rots[t.id].forEach((p, idx) => {
        const px = p.x / 100 * W, py = p.y / 100 * H;
        ctx.fillStyle = "rgba(0,0,0,0.72)";
        ctx.beginPath(); ctx.arc(px, py, 7, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = color(t.id); ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = "#fff"; ctx.font = "800 9px " + mapFont + ", sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(String(idx + 1), px, py + 0.5);
      });
      ctx.restore();
    }
  }

  function showRadioStatus(label, state = "order") {
    const status = view.radioStatus;
    status.hidden = !label;
    if (!label) return;
    const text = "📻 " + t_(label);
    if (status.textContent !== text) status.textContent = text;
    if (status.dataset.state !== state) status.dataset.state = state;
  }

  function renderPlan(s, force = false) {
    const now = performance.now();
    if (!force && now - lastDomPaint < 220) return;
    lastDomPaint = now;
    drawSpeed(s);
    const c = s.ch, teams = inQueda(s), drops = c.drops || {}, rots = c.rots || {};
    const pairs = clashes(teams, drops), hot = new Set(pairs.flat().map(t => t.id));
    const picking = canPick(s), left = pickRemaining(c), myDrop = drops[s.me];
    showRadioStatus(picking && c.radioSafe ? "Segunda safe revelada" : "", "active");
    pickMode = myDrop ? "rot" : "drop";
    view.map.classList.toggle("pick", picking);
    view.map.classList.toggle("rot", picking && pickMode === "rot");
    view.ticker.innerHTML = "";
    view.world.style.transform = "translate3d(0,0,0) scale(1)";

    curGroundList = c.nextLoot || [];
    curWeaponStats = c.lootWeaponStats || {};
    drawFxPlan(c, teams, drops, rots);
    drawStores(c.nextStores, 0, 0, 1);
    drawGround(c.nextLoot, null, 0, 0, 1);
    drawMarks(c.nextBarr, c.nextHearts, null, null, null, false, 0, 0, 1);

    setHTML(view.layer, "plan", teams.filter(t => drops[t.id]).map(t => {
      const d = drops[t.id], [sx, sy] = worldToScreen(d.x, d.y, 0, 0, 1);
      return `<div class="ms-drop${t.id === s.me ? " me" : ""}${hot.has(t.id) ? " clash" : ""}" style="transform:translate3d(${sx.toFixed(1)}px,${sy.toFixed(1)}px,0) translate(-50%,-50%);--c:${color(t.id)}"><span class="ring" style="width:${CALL_RADIUS * 2}cqw;height:${CALL_RADIUS * 2}cqw"></span><span class="ball">${logo(t)}</span><span class="nick">${esc(t.name)}</span></div>`;
    }).join(""));

    const chosen = teams.filter(t => drops[t.id]).length;
    const rc = t => (c.rotCount || {})[t.id] ?? rots[t.id]?.length ?? 0, rotated = teams.filter(t => rc(t)).length, ready = c.ready || {}, myRot = rots[s.me] || [];
    setHTML(view.side, "side", `<div class="ms-side-top"><span class="k">${esc(t_("PRÓXIMA QUEDA"))}</span>${c.pick ? `<span class="v pick-clock">${Math.ceil(left / 1000)}s</span>` : ""}</div><span class="v">${esc(MAP_LABEL[c.nextMap] || c.nextMap)}</span><div class="meta-pills"><span class="meta-pill">📍 ${chosen}/${teams.length}</span><span class="meta-pill">🧭 ${rotated}/${teams.length}</span>${myDrop ? `<span class="meta-pill">💰 ${esc(t_(LOOT_NAMES[lootLevel(c.nextStores, myDrop)]))}</span>` : ""}</div><small>🔫 ${esc(t_("Armas: nas calls (cidades com loja) e achadas pelo caminho no mapa."))}</small><small>💰 ${esc(t_("Cidades (perto de 🛒) dão loot melhor. 🪙 +2 por jogador no time."))}</small>`);
    setHTML(view.teams, "teams", `<div class="hd"><span>${esc(t_("Equipes"))}</span><span>${teams.length}</span></div>` + teams.map(t =>
      `<div class="ms-team" style="--c:${color(t.id)}"><div class="top"><span class="lg">${logo(t)}</span><span class="nm">${esc(t.name)}</span>${lootTag(lootLevel(c.nextStores, drops[t.id]))}<span class="ct">${drops[t.id] ? (hot.has(t.id) ? "⚔️" : "📍") : "—"}${rc(t) ? "🧭" + rc(t) : ""}${ready[t.id] ? " ✅" : ""}</span></div></div>`).join(""));

    view.help.hidden = false;
    const me = byId(s, s.me);
    if (planOrder && (!picking || !samePlan(s, planOrder))) planOrder = null;
    const pending = planOrder ? "disabled" : "";
    const radioEnabled = !!myDrop && !!(c.radioEligible || c.preRadio);
    const radioLabel = !myDrop ? "Marque a queda para encomendar o rádio"
      : radioEnabled ? "Revela a segunda safe e desconta 2 moedas no pouso" : "A call precisa ter 2 moedas";
    const radioButton = `<button type="button" data-pick="radio" aria-pressed="${!!c.preRadio}" ${radioEnabled ? pending : "disabled"} title="${esc(t_(radioLabel))}">📻 ${esc(t_(c.preRadio ? "Rádio encomendado" : "Encomendar rádio"))}</button>${radioEnabled ? "" : `<small>${esc(t_(radioLabel))}</small>`}`;
    const tabs = picking ? `<span class="ms-tabs"><button type="button" data-pick="drop" aria-pressed="${pickMode === "drop"}" ${myDrop || planOrder ? "disabled" : ""}>📍 ${esc(t_("Queda"))}${myDrop ? " ✓" : ""}</button><button type="button" data-pick="rot" aria-pressed="${pickMode === "rot"}" ${myDrop ? pending : "disabled"}>🧭 ${esc(t_("Rotação"))} ${myRot.length}/${MAX_ROT}</button>${myRot.length ? `<button type="button" data-pick="undo" ${pending}>↩ ${esc(t_("Desfazer"))}</button>` : ""}${radioButton}${myDrop && c.pick ? `<button type="button" data-pick="ready" class="ready" aria-keyshortcuts="Q" ${ready[s.me] || planOrder ? "disabled" : ""}>✓ ${esc(t_(ready[s.me] ? "Pronto!" : "Pronto"))}${ready[s.me] ? "" : " <kbd>Q</kbd>"}</button>` : ""}</span> ` : "";
    setHTML(view.help, "help", tabs + `<span>` + (picking
      ? (pickMode === "drop"
        ? esc(t_("Clique no mapa para escolher onde {0} cai.", me?.name || ""))
        : esc(t_("Marque a rotação de {0} (até {1}) e clique em Pronto. Os pontos que sobrarem viram trocas de rota durante a queda.", me?.name || "", MAX_ROT)))
      : c.pick ? esc(t_("Os técnicos estão escolhendo a queda e a rotação."))
      : esc(t_("Aguardando o início da queda."))) + `</span>` +
      (planWarning && samePlan(s, planWarning) && Date.now() < planWarning.until ? `<span class="warn" role="status">${esc(t_("A alteração da rota não foi confirmada. Tente novamente."))}</span>` : "") +
      (pairs.length ? ` <span class="warn">⚔️ ${esc(t_("Quebra de call"))}: ${pairs.map(([a, b]) => esc(a.name) + " x " + esc(b.name)).join(" · ")}</span>` : ""));
  }

  const LOOT_RINGS = [3, 5, 7, 9.5, 12.5];
  const LOOT_NAMES = ["Nenhum", "Muito baixo", "Baixo", "Médio", "Alto", "Muito alto"];
  const lootLevel = (stores, p) => { if (!p) return 0; const d = Math.min(Infinity, ...(stores || []).map(([x, y]) => Math.hypot(x - p.x, y - p.y))); const i = LOOT_RINGS.findIndex(r => d <= r); return i < 0 ? 0 : LOOT_RINGS.length - i; };
  const lootNow = (live, id, due) => (live.lootUps || []).reduce((lv, [i, t, l]) => t === id && i <= due && l > lv ? l : lv, live.loot?.[id] || 0);
  const lootTag = lv => lv ? `<span class="loot l${Math.min(5, Math.ceil(lv / 2))}${lv >= 9 ? " max" : ""}" title="${esc(t_("Loot"))}: ${esc(t_("nível {0} de {1}", lv, 10))}">💰${lv}</span>` : "";

  function drawStores(list, zx, zy, zs) {
    const arr = list || [];
    const key = String(arr.length);
    if (view.stores.dataset.key !== key) {
      view.stores.dataset.key = key;
      view.stores.innerHTML = arr.map((_, i) => `<span class="ms-store" data-i="${i}" title="${esc(t_("Loja"))}">🛒</span>`).join("");
    }
    const nodes = view.stores.children;
    for (let i = 0; i < arr.length && i < nodes.length; i++) {
      const [sx, sy] = worldToScreen(arr[i][0], arr[i][1], zx, zy, zs);
      setPos(nodes[i], sx, sy);
    }
  }

  function indexLive(live) {
    if (live._indexedEvents === live.ev) return;
    live._indexedEvents = live.ev;
    live._revives = [];
    live._hearts = [];
    live._outs = [];
    live._combat = [];
    for (let i = 0; i < live.ev.length; i++) {
      const e = live.ev[i];
      if (e.t === "out") live._outs.push({ at: i + 1, event: e });
      if (e.t === "k" || e.t === "z" || e.t === "raio" || e.t === "call") live._combat.push(i + 1);
      if (e.t === "revive" && e.store) live._revives.push({ i, e });
      else if (e.t === "hs") {
        let j = -1;
        for (let k = i + 1; k < live.ev.length; k++) if (live.ev[k].team === e.team && (live.ev[k].t === "hr" || live.ev[k].t === "out")) { j = k; break; }
        live._hearts.push({ i, j, team: e.team, h: e.h });
      }
    }
  }
  function storeOverrides(live, t) {
    indexLive(live);
    const out = new Map(), hot = new Set();
    for (let k = 0; k < live._revives.length; k++) {
      const { i, e } = live._revives[k];
      const at = i + 1, dist = t - at;
      if (dist < -1.8 || dist >= 1.8) continue;
      const wHelp = clamp(1 - Math.abs(dist) / 1.8, 0, 1);
      if (wHelp > 0) { out.set(e.team + "|" + e.helper, { ...e.store, w: smooth(wHelp), dx: -1.4 }); hot.add(e.store.x + "," + e.store.y); }
      if (dist >= 0 && dist < 1.8) out.set(e.team + "|" + e.player, { ...e.store, w: smooth(1 - dist / 1.8), dx: 1.4 });
    }
    return { out, hot };
  }
  const smooth = k => k * k * (3 - 2 * k);

  // ---------- simulação incremental (O(1) entre eventos para 60 FPS) ----------
  let simCache = null;
  function simulate(s, live, due, tNow = due) {
    const teams = inQueda(s, live);
    const exp = live.exp || Math.max(1, teams.length * 5);
    const cacheKey = `${s.code}|${live.n}|${live.start}|${live.ev.length}`;
    if (!simCache || simCache.key !== cacheKey || simCache.ev !== live.ev || simCache.due > due) {
      const players = new Map(), callTeams = new Set();
      for (const t of teams) for (const p of starters(t)) players.set(t.id + "|" + p.n, { team: t.id, n: p.n, hp: MAX_HP, st: "alive", hit: -99, healing: false, kills: 0, kits: 0, kit: 0 });
      const healthByTick = Array.isArray(live.healthTicks) ? new Map() : null;
      for (const hit of live.healthTicks || []) {
        if (!healthByTick.has(hit[0])) healthByTick.set(hit[0], []);
        healthByTick.get(hit[0]).push(hit);
      }
      simCache = { key: cacheKey, ev: live.ev, due: 0, players, callTeams, eliminated: new Set(), healthByTick };
    }
    const { players, callTeams, eliminated, healthByTick } = simCache;
    const P = (team, n) => players.get(team + "|" + n);
    const applyHealthTicks = (mapPl, i, frac) => {
      if (frac <= 0) return;
      for (const [, team, name, hp, gas] of healthByTick.get(i) || []) {
        const player = mapPl.get(team + "|" + name);
        if (!player || player.st !== "alive") continue;
        player.healing = hp > player.hp;
        if (hp < player.hp) player.hit = i;
        player.hp += (hp - player.hp) * frac;
        player.gas ||= Boolean(gas);
      }
    };
    const applyHeal = (mapPl, i, rate) => {
      for (const p of mapPl.values()) {
        p.healing = false;
        if (p.st !== "alive" || p.hp >= MAX_HP || i - p.hit < HEAL_WAIT) continue;
        if (!p.kit && p.kits) { p.kits--; p.kit = KIT_HP; }
        if (!p.kit) continue;
        const add = Math.min(p.kit, rate, MAX_HP - p.hp); p.hp += add; p.kit -= add; p.healing = add > 0;
      }
    };
    const applyGas = (mapPl, i, frac) => {
      if (frac <= 0 || !live.zone) return;
      const zp = Math.max(0, i / exp), dmg = GAS_DMG[safePhase(zp) - 1];
      if (!dmg) return;
      const zc = zoneAt(live.zone, zp), r = zoneDiameter(zp, live.zone.d || 86) / 2 + 0.5;
      for (let idx = 0; idx < teams.length; idx++) {
        const t = teams[idx], h = heartHold(live, t.id, i), at = h?.on ? h : teamSpot(t, idx, live, i, exp);
        if (Math.hypot(at.x - zc.x, at.y - zc.y) <= r) continue;
        for (const p of starters(t)) {
          const v = mapPl.get(t.id + "|" + p.n);
          if (v && v.st === "alive") { v.hp = Math.max(5, v.hp - dmg * frac); v.hit = i; v.gas = true; }
        }
      }
    };
    for (let i = simCache.due; i < due; i++) {
      if (healthByTick) {
        for (const p of players.values()) { p.gas = false; p.healing = false; }
        applyHealthTicks(players, i, 1);
      } else {
        for (const p of players.values()) if (p.st === "alive" && p.kits < KIT_MAX && seed(s.code, live.n, i, p.team, p.n, "kit") % 100 < KIT_CHANCE) p.kits++;
        applyGas(players, i, 1);
        applyHeal(players, i, HEAL_RATE);
      }
      const e = live.ev[i], r = seed(s.code, live.n, i);
      if (e.t === "z") { const v = P(e.vt, e.vp); if (v) { v.hp = 0; v.st = "down"; v.hit = i; } }
      else if (e.t === "k") {
        const v = P(e.vt, e.vp); if (v) { v.hp = 0; v.st = "down"; v.hit = i; }
        const k = P(e.kt, e.kp); if (k) k.kills++;
        if (!healthByTick && k && k.st === "alive") { k.hp = Math.max(1, k.hp - (12 + r % 70)); k.hit = i; }
      } else if (e.t === "revive") {
        if (eliminated.has(e.team)) continue;
        const p = P(e.team, e.player); if (p) { p.st = "alive"; p.hp = 200; p.hit = i; } // revivido volta com a vida cheia (igual ao servidor)
      } else if (e.t === "hr") {
        if (eliminated.has(e.team)) continue;
        (e.players || []).forEach((n, j) => { const p = P(e.team, n); if (p) { p.st = "alive"; p.hp = 200; p.hit = i; } });
      } else if (e.t === "out") {
        eliminated.add(e.team);
        for (const p of players.values()) if (p.team === e.team) { p.st = "dead"; p.hp = 0; }
      } else if (e.t === "call") e.teams.forEach(id => callTeams.add(id));
    }
    simCache.due = due;

    // Cópia leve para interpolação fracionária entre due e due+1 (dano real progressivo durante a trocação!)
    const out = new Map();
    for (const [k, v] of players) out.set(k, { ...v, gas: healthByTick ? v.gas : false });
    const frac = clamp(tNow - due, 0, 1);
    if (due < live.ev.length && frac > 0) {
      if (healthByTick) applyHealthTicks(out, due, frac);
      else {
        applyGas(out, due, frac);
        applyHeal(out, due, Math.round(HEAL_RATE * frac));
      }
      // Progresso realista da rajada do evento atual (evita pular 200 -> 0 instantaneamente!)
      const nextEv = live.ev[due];
      if (nextEv?.t === "k" && (!healthByTick || nextEv.weapon !== "Gera Raio")) {
        const v = out.get(nextEv.vt + "|" + nextEv.vp);
        const k = out.get(nextEv.kt + "|" + nextEv.kp);
        const s1 = Math.min(v ? v.hp * 0.72 : 110, nextEv.s1 || 95);
        if (v && v.st === "alive") {
          const drop = frac < 0.22 ? 0
            : frac < 0.55 ? s1 * smooth((frac - 0.22) / 0.33)
            : s1 + (v.hp - s1) * smooth((frac - 0.55) / 0.42);
          v.hp = Math.max(1, v.hp - drop);
          if (frac > 0.22) v.healing = false;
        }
        if (!healthByTick && k && k.st === "alive" && frac > 0.3) {
          const rSeed = seed(s.code, live.n, due);
          const chip = (12 + rSeed % 65) * smooth((frac - 0.3) / 0.55);
          k.hp = Math.max(1, k.hp - chip);
          k.healing = false;
        }
      } else if (nextEv?.t === "z") {
        const v = out.get(nextEv.vt + "|" + nextEv.vp);
        if (v && v.st === "alive") {
          v.hp = Math.max(1, v.hp * (1 - smooth(frac) * 0.92));
          v.gas = true; v.healing = false;
        }
      }
    }
    for (const p of out.values()) p.hp = Math.round(p.hp);
    return { players: out, callTeams };
  }

  // ---------- terreno ----------
  let TERRAIN = null; fetch("/maps/terrain.json?v=1").then(r => r.json()).then(j => { TERRAIN = j; for (const k in terrainNear) delete terrainNear[k]; }).catch(() => {});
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
  function onLand(map, p) {
    const g = terrainGrid(map); if (!g || !p) return p;
    const i = terrainCell(p.y) * TERRAIN_N + terrainCell(p.x), j = g.near[i];
    if (j === i || j < 0) return p;
    const lx = j % TERRAIN_N, ly = (j / TERRAIN_N) | 0;
    return { ...p, x: Math.min(lx + .95, Math.max(lx + .05, p.x)), y: Math.min(ly + .95, Math.max(ly + .05, p.y)) };
  }
  const isDead = (map, p) => { const g = terrainGrid(map); return !!g && g.rows[terrainCell(p.y)][terrainCell(p.x)] === "~"; };
  function houseNear(map, p, r) {
    const g = terrainGrid(map); if (!g || !p) return null;
    const cx = terrainCell(p.x), cy = terrainCell(p.y); let best = null, bd = Infinity;
    for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) if (g.rows[y] && g.rows[y][x] === "h") { const d = Math.hypot(x + .5 - p.x, y + .5 - p.y); if (d < bd) { bd = d; best = { x: x + .5, y: y + .5, d }; } }
    return best;
  }

  const LOOT_PHASE = .08, TRAVEL_END = .60, BARR_COST = 8, BARR_OPEN_PROGRESS = .2, BARR_REACH = 9;
  const SAFE_SPOT = { misto: .62, adiantado: .50, atrasado: .78, agressivo: .54 };
  const teamSectorAng = tid => (((+tid || 0) * 137.508) % 360) * Math.PI / 180;
  function safeSpot(z, p, from, sty, tid = null, map = null) {
    const c = zoneAt(z, p), r = zoneDiameter(p, z.d || 86) / 2;
    const baseM = r * (SAFE_SPOT[sty] ?? .68) * (p > .75 ? Math.max(.65, 1 - (p - .75) / .2 * .35) : 1);
    const m = Math.min(r * .85, Math.max(Math.min(1.8, r * .65), baseM));
    const vx = from.x - c.x, vy = from.y - c.y, d = Math.hypot(vx, vy);
    let sx = d <= m ? from.x : c.x + vx / d * m;
    let sy = d <= m ? from.y : c.y + vy / d * m;
    if (tid != null && p > .5) {
      const spread = Math.min(1.5, r * .42) * Math.min(1, (p - .5) / .35);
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
  // Curva suave Catmull-Rom sincronizada com server.js (sem quinas secas nem linha reta mecânica)
  function evalPath(path, u) {
    const n = path.length;
    if (n <= 1) return path[0] || { x: 50, y: 50 };
    const p = clamp(u * (n - 1), 0, n - 1);
    const i = Math.min(n - 2, Math.floor(p)), t = p - i;
    if (n === 2) return { x: path[0].x + (path[1].x - path[0].x) * t, y: path[0].y + (path[1].y - path[0].y) * t };
    const p0 = path[Math.max(0, i - 1)], p1 = path[i], p2 = path[i + 1], p3 = path[Math.min(n - 1, i + 2)];
    const t2 = t * t, t3 = t2 * t, k = 0.42;
    const m1x = (p2.x - p0.x) * k, m1y = (p2.y - p0.y) * k;
    const m2x = (p3.x - p1.x) * k, m2y = (p3.y - p1.y) * k;
    const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
    return {
      x: clamp(h00 * p1.x + h10 * m1x + h01 * p2.x + h11 * m2x, 3, 97),
      y: clamp(h00 * p1.y + h10 * m1y + h01 * p2.y + h11 * m2y, 3, 97)
    };
  }
  const STYLE_GO = { misto: [.08, .60], adiantado: [.04, .48], atrasado: [.14, .70], agressivo: [.06, .52] };
  const holdAt = (live, team, tNow) => (live.holds || []).reduce((n, h) => h[2] === team ? n + clamp(tNow - h[0], 0, h[1] - h[0]) : n, 0);
  function teamSpot(t, idx, live, tNow, exp) {
    const tClamped = Math.max(0, tNow);
    const d = live.drops?.[t.id] || { x: 50, y: 50 }, z = live.zone || { x: 50, y: 50 }, o = live.rots?.[t.id], mapId = live.map || "bermuda";
    const [ga, gb] = STYLE_GO[t.sty] || [LOOT_PHASE, TRAVEL_END];
    const go = clamp(((tClamped - holdAt(live, t.id, tClamped)) / exp - ga) / (gb - ga), 0, 1);
    const rs = Array.isArray(o) ? o : o ? [o] : [], zp = Math.max(0, tClamped / exp);
    const cut = (live.rotCuts || []).findLast(u => u[1] === t.id && u[0] <= tClamped); // vale a última troca de rota (gás ou pedido do técnico)
    let pt;
    if (cut) {
      const cutHeld = (live.holds || []).reduce((n, h) => h[2] === t.id && h[0] >= cut[0] ? n + clamp(tClamped - h[0], 0, h[1] - h[0]) : n, 0);
      const effZp = Math.max(cut[4], (tClamped - cutHeld) / exp);
      const u = clamp((effZp - cut[4]) / 0.16, 0, 1);
      const sPt = safeSpot(z, zp, { x: cut[2], y: cut[3] }, t.sty, t.id, mapId);
      const path = cut[5] != null ? [{ x: cut[2], y: cut[3] }, { x: cut[5], y: cut[6] }, sPt] : [{ x: cut[2], y: cut[3] }, sPt];
      pt = evalPath(path, u);
    } else {
      const path = [d, ...rs, safeSpot(z, zp, rs.length ? rs[rs.length - 1] : d, t.sty, t.id, mapId)];
      pt = evalPath(path, go);
    }
    let x = pt.x, y = pt.y;
    const dt = (live.detours || []).findLast(u => u[2] === t.id && u[0] <= tClamped && tClamped <= u[1] + 2);
    if (dt) {
      const w = smooth(clamp((tClamped - dt[0]) / 2.2, 0, 1)) * (tClamped > dt[1] ? smooth(clamp(1 - (tClamped - dt[1]) / 2, 0, 1)) : 1);
      x += (dt[3] - x) * w; y += (dt[4] - y) * w;
    }
    return { x, y };
  }
  function heartHold(live, team, tNow) {
    indexLive(live);
    let best = null;
    for (let k = 0; k < live._hearts.length; k++) {
      const x = live._hearts[k];
      if (x.team !== team || x.i + 1 > tNow + 1.5) continue;
      if (x.j >= 0 && tNow > x.j + 2.5) continue;
      const w = smooth(clamp((tNow - x.i) / 1.5, 0, 1)) * (x.j < 0 ? 1 : smooth(clamp(1 - (tNow - (x.j + 1)) / 1.5, 0, 1)));
      const h = live.hearts?.[x.h];
      if (h && w > 0) best = { x: h[0], y: h[1], w, on: x.j < 0 || tNow < x.j + 1 };
    }
    return best;
  }
  const zoneDiameter = (p, d1 = 86) => p < .2 ? d1 : p < 1 ? d1 - (d1 - 12) * (p - .2) / .8 : p < 1.2 ? 12 - 6 * (p - 1) / .2 : 6;
  const safePhase = p => p < 1 ? Math.floor(Math.max(0, p) * 5) + 1 : p < 1.2 ? 6 : 7;
  const phaseEnd = ph => ph <= 5 ? ph / 5 : ph === 6 ? 1.2 : 1.6;
  const zoneAt = (z, p) => {
    if (p > 1.2) { const m = Math.min(1, (p - 1.2) / .4), mx = z.mx ?? z.x, my = z.my ?? z.y; return { x: z.x + (mx - z.x) * m, y: z.y + (my - z.y) * m }; }
    const k = clamp((p - .2) / .8, 0, 1), sx = z.sx ?? z.x, sy = z.sy ?? z.y; return { x: sx + (z.x - sx) * k, y: sy + (z.y - sy) * k };
  };

  const mapRole = p => { const r = String(p.role || "").toUpperCase(); return r === "BOMBER" ? "B" : r === "SNIPER" || r === "SUPPORT" ? "S" : "R"; };
  function teamDir(spot, zc, s, live, t, elapsed, idx, tNow, exp, enemySpot, frameDt) {
    const p0 = teamSpot(t, idx, live, tNow, exp), p1 = teamSpot(t, idx, live, tNow + 1.1, exp);
    let fx = p1.x - p0.x, fy = p1.y - p0.y;
    const md = Math.hypot(fx, fy);
    let tx, ty;
    if (enemySpot) {
      const dx = enemySpot.x - spot.x, dy = enemySpot.y - spot.y, d = Math.hypot(dx, dy) || 1;
      tx = dx / d; ty = dy / d;
    } else if (md > 0.25) {
      tx = fx / md; ty = fy / md;
    } else {
      const prev = teamHeading.get(t.id);
      if (prev) { tx = prev.x; ty = prev.y; }
      else { const dx = zc.x - spot.x, dy = zc.y - spot.y, d = Math.hypot(dx, dy) || 1; tx = dx / d; ty = dy / d; }
    }
    const prev = teamHeading.get(t.id);
    if (!prev) {
      teamHeading.set(t.id, { x: tx, y: ty, speed: md });
      return { x: tx, y: ty, speed: md };
    }
    const turnK = 1 - Math.exp(-4.5 * (frameDt || 0.016));
    let nx = prev.x + (tx - prev.x) * turnK, ny = prev.y + (ty - prev.y) * turnK;
    const nl = Math.hypot(nx, ny) || 1;
    nx /= nl; ny /= nl;
    prev.x = nx; prev.y = ny; prev.speed = md;
    return { x: nx, y: ny, speed: md };
  }
  let formScale = 1;
  function playerSpot(spot, dir, live, s, t, idx, p, list, elapsed, tNow, exp, zp = 0) {
    const g = mapRole(p), same = list.filter(q => mapRole(q) === g), k = same.indexOf(p), n = same.length;
    const h = seed(s.code, live.n, t.id, p.n);
    const moving = clamp(((dir.speed || 0) - 0.18) / 0.85, 0, 1);
    // Quando rotacionando, cada jogador segue a curva real da equipe no seu ritmo (Rusher puxa frente, Sniper fecha retaguarda)
    let anchor = spot;
    if (moving > 0.05) {
      const lead = (g === "R" ? (0.24 + (k === 0 ? 0.14 : -0.05)) : g === "B" ? -0.04 : (-0.34 - k * 0.14)) * moving;
      anchor = teamSpot(t, idx, live, tNow + lead, exp);
    }
    const holdDepth = (g === "R" ? 1.15 : g === "B" ? 0.05 : -1.25) * formScale * (1 - moving * 0.55);
    const laneSpread = ((k - (n - 1) / 2) * (1.35 - moving * 0.35) + (g === "B" && n === 1 ? .35 : 0)) * formScale;
    // Movimento orgânico suave (olhando ângulos / looteando casas / strafe leve) sem parecer bolha nem bloco travado
    const ph1 = elapsed / (2900 + h % 1400) + (h % 97), ph2 = elapsed / (4300 + (h * 7) % 1900) + (h % 53);
    const wobAmp = (0.42 - moving * 0.14) * formScale * (1 - clamp((zp - 0.85) / 0.35, 0, 0.55));
    const wx = (Math.sin(ph1) * 0.65 + Math.cos(ph2) * 0.35) * wobAmp;
    const wy = (Math.cos(ph1 * 0.85) * 0.65 + Math.sin(ph2 * 1.1) * 0.35) * wobAmp;
    return {
      x: anchor.x + dir.x * holdDepth - dir.y * laneSpread + wx,
      y: anchor.y + (dir.y * holdDepth + dir.x * laneSpread) * .95 + wy
    };
  }

  function keepApart(list, fight, dia, zc, zp, eng) {
    // Separação suave (sem "efeito bolha" / ricochete!): só evita dois times ficarem literalmente em cima do mesmo pixel
    const teamOf = k => k.slice(0, k.indexOf("|")), groups = new Map();
    for (const w of list) if (w.live) { const t = teamOf(w.key); if (!groups.has(t)) groups.set(t, []); groups.get(t).push(w); }
    const ids = [...groups.keys()];
    const minTeamSep = clamp(dia * 0.14, 1.35, 2.4);
    const r = dia / 2;
    const inside = new Map(list.map(w => [w, Math.hypot(w.x - zc.x, w.y - zc.y) < r]));
    const ctr = t => { const g = groups.get(t); return { x: g.reduce((n, w) => n + w.x, 0) / g.length, y: g.reduce((n, w) => n + w.y, 0) / g.length }; };
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const A = ctr(ids[i]), B = ctr(ids[j]);
      let dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy);
      if (d >= minTeamSep) continue;
      if (d < 0.5) {
        // Direção determinística estável para nunca inverter de lado e "pular"
        const ang = teamSectorAng(+ids[j]) - teamSectorAng(+ids[i]);
        dx = Math.cos(ang); dy = Math.sin(ang); d = 1;
      } else { dx /= d; dy /= d; }
      const push = (minTeamSep - d) * 0.35;
      groups.get(ids[i]).forEach(w => { w.x -= dx * push; w.y -= dy * push; });
      groups.get(ids[j]).forEach(w => { w.x += dx * push; w.y += dy * push; });
    }
    const teamInside = new Map(ids.map(t => [t, groups.get(t).some(w => inside.get(w))]));
    for (const t of ids) {
      if (!teamInside.get(t)) continue;
      const g = groups.get(t), c = ctr(t), ox = c.x - zc.x, oy = c.y - zc.y, d = Math.hypot(ox, oy), m = Math.max(.4, r - .75);
      if (d > m) { const sx = zc.x + ox / d * m - c.x, sy = zc.y + oy / d * m - c.y; g.forEach(w => { w.x += sx; w.y += sy; }); }
    }
  }

  let focus = null, follow = null;
  document.addEventListener("click", e => {
    if (e.target.closest?.("[data-unfollow]")) { follow = null; lastDomPaint = 0; return; }
    const row = e.target.closest?.("[data-follow]"); if (!row) return;
    const id = +row.dataset.follow; follow = follow === id ? null : id; lastDomPaint = 0;
  });
  const focusEvent = (i, ms) => { focus = { i: +i, until: Date.now() + ms }; };
  document.addEventListener("mouseover", e => { const p = e.target.closest?.("#fd [data-ev]"); if (p) focusEvent(p.dataset.ev, 2500); });
  document.addEventListener("click", e => {
    const p = e.target.closest?.("#fd [data-ev]"); if (!p) return;
    focusEvent(p.dataset.ev, 5000);
  });

  const evClock = (live, el) => { const w = live.w, u = el / live.ms; if (!w) return u; let a = 0; for (let i = 0; i < w.length; i++) { if (u < a + w[i]) return i + (u - a) / w[i]; a += w[i]; } return w.length + (u - a); };
  const evReal = (live, t) => { const w = live.w; if (!w) return t * live.ms; let a = 0, i = 0; for (; i < w.length && i + 1 <= t; i++) a += w[i]; return (a + (t - i) * (w[i] || 1)) * live.ms; };
  const activeGera = (live, tick) => live.geraAreas?.find(([start, end]) => start <= tick && tick < end);
  window.ffwsEvClock = evClock;

  let lastDomPaint = 0, lastDomDue = -1, dueCache = null;
  function getDueSets(live, due, coinTeam) {
    const k = `${live.start}|${due}|${coinTeam}`;
    if (dueCache && dueCache.k === k) return dueCache;
    const goneLoot = new Set((live.lootPicks || []).filter(([i, , id]) => i <= due && id >= 0).map(([, , id]) => id));
    const goneCoins = new Set((live.pickups || []).filter(([i, t]) => i <= due && t === coinTeam).map(([, , id]) => id));
    const usedB = new Set((live.barrPicks || []).filter(([i]) => i <= due).map(([, , id]) => id));
    const usedH = new Set();
    let myOut = false, lastK = null;
    for (let i = 0; i < due; i++) {
      const e = live.ev[i];
      if (e.t === "hs") usedH.add(e.h);
      if (e.t === "k" && i >= due - 2) lastK = e;
    }
    dueCache = { k, goneLoot, goneCoins, usedB, usedH, lastK };
    return dueCache;
  }
  function renderLive(s, live, nowMs) {
    if (geraBuyRequest && !sameGeraRound(s, geraBuyRequest)) geraBuyRequest = null;
    const teams = inQueda(s, live), z = live.zone || { x: 50, y: 50 };
    const exp = live.exp || Math.max(1, teams.length * 5);
    const total = evReal(live, live.ev.length), elapsed = clamp(Date.now() - live.start, 0, total), tN = evClock(live, elapsed);
    const due = Math.min(live.ev.length, Math.floor(tN));
    const ended = due >= live.ev.length;
    const { players, callTeams } = simulate(s, live, due, tN);
    const zp = Math.max(0, tN / exp), dia = zoneDiameter(zp, z.d), zc = zoneAt(z, zp);
    const myOut = live.ev.slice(0, due).some(e => e.t === "out" && e.team === s.me);
    const meOn = s.me >= 0 && !s.spectator && !ended && !myOut && teams.some(t => t.id === s.me);
    const orders = meOn ? (live.radioPicks || []).filter(([tick, team]) => team === s.me && tick <= due) : [];
    const nextRadioSafe = ([tick]) => phaseEnd(Math.min(7, safePhase(tick / exp) + 1));
    const radio = orders.findLast(order => zp < nextRadioSafe(order));
    formScale = clamp(dia / 30, .4, 1) * .8;

    const { out: atStore, hot } = storeOverrides(live, tN);
    const coinTeam = follow ?? (s.me >= 0 && !s.spectator ? s.me : null);
    const ds = getDueSets(live, due, coinTeam);

    // posições 60 FPS
    const geraEnabled = s.cfg.geraEnabled !== false;
    const tNow = tN, geraArea = geraEnabled ? activeGera(live, tNow) : null, pos = new Map(), holds = new Map(), spots = new Map(teams.map((t, idx) => {
      const sp = teamSpot(t, idx, live, tNow, exp), h = heartHold(live, t.id, tNow);
      if (!h) return [t.id, sp];
      if (h.on) holds.set(t.id, h);
      return [t.id, { x: sp.x + (h.x - sp.x) * h.w, y: sp.y + (h.y - sp.y) * h.w }];
    }));
    const geraSecsLeft = geraArea ? Math.max(0, Math.ceil((evReal(live, geraArea[1]) - elapsed) / 1000)) : 0;

    const fight = new Map();
    for (let i = Math.max(0, Math.floor(tNow) - 2); i < Math.min(live.ev.length, Math.floor(tNow) + 3); i++) {
      const e = live.ev[i]; if (e.t !== "k") continue;
      const w = clamp(1 - Math.abs(tNow - (i + 1)) / 1.6, 0, 1), k = e.kt + "|" + e.kp;
      if (w > 0 && !(fight.get(k)?.w > w)) fight.set(k, { v: e.vt + "|" + e.vp, w: smooth(w) });
    }
    const frameDt = clamp(((nowMs || performance.now()) - (view._lastT || (nowMs || performance.now()))) / 1000, 0.004, 0.05);
    view._lastT = nowMs || performance.now();
    const activeEng = (live.engPairs || []).filter(e => e[0] <= tNow && tNow <= e[1] + 0.8);
    const enemyOf = new Map();
    for (const e of activeEng) {
      if (!enemyOf.has(e[2])) enemyOf.set(e[2], spots.get(e[3]));
      if (!enemyOf.has(e[3])) enemyOf.set(e[3], spots.get(e[2]));
    }
    const want0 = [], w0spot = new Map();
    const mapId = live.map || "bermuda";
    for (let idx = 0; idx < teams.length; idx++) {
      const t = teams[idx], spot = spots.get(t.id), list = starters(t), dir = teamDir(spot, zc, s, live, t, elapsed, idx, tNow, exp, enemyOf.get(t.id), frameDt);
      for (let pi = 0; pi < list.length; pi++) {
        const p = list[pi], key = t.id + "|" + p.n;
        let own = playerSpot(spot, dir, live, s, t, idx, p, list, elapsed, tNow, exp, zp);
        if (!isDead(mapId, spot)) own = onLand(mapId, own);
        w0spot.set(key, spot);
        const go = atStore.get(key);
        if (go) own = { x: own.x + (go.x + go.dx - own.x) * go.w, y: own.y + (go.y - own.y) * go.w };
        want0.push({ key, x: own.x, y: own.y, live: players.get(key)?.st !== "dead" });
      }
    }
    const base = new Map(want0.map(w => [w.key, { x: w.x, y: w.y }]));
    const lateF = clamp((zp - .6) / .2, 0, 1);
    for (const w of want0) {
      // Avanço sutil durante trocação (máx. 1.6% do mapa — sem teleportar/pular em cima do inimigo!)
      const hit = fight.get(w.key), v = hit && base.get(hit.v); if (!v) continue;
      const dx = v.x - w.x, dy = v.y - w.y, d = Math.hypot(dx, dy) || 1;
      if (d > 1.8) {
        const step = Math.min(1.5, (d - 1.8) * 0.22) * hit.w * (1 - lateF * 0.65);
        w.x += dx / d * step; w.y += dy / d * step;
      }
    }
    keepApart(want0, fight, dia, zc, zp, (live.engPairs || []).filter(e => e[0] <= tNow && tNow <= e[1] + .5).flatMap(e => [e[2] + ">" + e[3], e[3] + ">" + e[2]]));
    const placed = new Map(want0.map(w => [w.key, w]));

    for (const t of teams) {
      for (const p of starters(t)) {
        const key = t.id + "|" + p.n, own = placed.get(key), sp0 = w0spot.get(key);
        const pt = sp0 && isDead(mapId, sp0) ? { x: clamp(own.x, 2, 98), y: clamp(own.y, 2, 98) } : onLand(mapId, { x: clamp(own.x, 2, 98), y: clamp(own.y, 2, 98) });
        pos.set(key, pt);
      }
    }

    // câmera suave 60 FPS (GPU transform apenas!)
    let x0 = zc.x - dia / 2, x1 = zc.x + dia / 2, y0 = zc.y - dia / 2, y1 = zc.y + dia / 2;
    const mg = 5 - 2.5 * clamp((zp - .7) / .2, 0, 1);
    for (const [key, p] of pos) if (players.get(key)?.st !== "dead") { x0 = Math.min(x0, p.x - mg); x1 = Math.max(x1, p.x + mg); y0 = Math.min(y0, p.y - mg); y1 = Math.max(y1, p.y + mg); }
    const zoomCap = 5.5 + 2.5 * clamp((zp - .8) / .2, 0, 1); // última safe (zp alto): deixa aproximar mais
    let want = clamp(Math.min(86 / dia, 94 / Math.max(x1 - x0, y1 - y0)), 1, zoomCap), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const fol = follow == null || ended ? [] : [...pos].filter(([k]) => k.startsWith(follow + "|") && players.get(k)?.st !== "dead").map(([, p]) => p);
    if (fol.length) {
      const xs = fol.map(p => p.x), ys = fol.map(p => p.y);
      // enquadra o time seguido JUNTO com a safe atual: a safe não some e o zoom acompanha o fechamento
      // (antes usava só a caixa do time e ignorava a safe, o que às vezes deixava a câmera travada/pulando)
      const bx0 = Math.min(Math.min(...xs), zc.x - dia / 2), bx1 = Math.max(Math.max(...xs), zc.x + dia / 2);
      const by0 = Math.min(Math.min(...ys), zc.y - dia / 2), by1 = Math.max(Math.max(...ys), zc.y + dia / 2);
      want = clamp(86 / Math.max(28, bx1 - bx0 + 8, by1 - by0 + 8), 1, 2.6); // cabe time + safe, sem aproximar a ponto de borrar
      cx = (bx0 + bx1) / 2; cy = (by0 + by1) / 2;
    }
    const cam = view.cam ||= { zs: want, cx, cy };
    // A mira fica estável. Do primeiro raio em diante, a câmera pode aproximar,
    // mas a mudança de posição dos sobreviventes não pode afastar o mapa.
    if (geraArea) cam.noZoomOut = true;
    if (!geraAim && !geraSending && !ended) {
      const ease = .12;
      const targetZoom = cam.noZoomOut ? Math.max(want, cam.zs) : want;
      cam.zs += (targetZoom - cam.zs) * ease;
      cam.cx += (cx - cam.cx) * ease;
      cam.cy += (cy - cam.cy) * ease;
    }
    const zs = cam.zs, zx = clamp(50 - cam.cx * zs, 100 - 100 * zs, 0), zy = clamp(50 - cam.cy * zs, 100 - 100 * zs, 0); view.camZ = { zs, zx, zy };
    view.world.style.transform = `translate3d(${(zx / 100 * mapW).toFixed(2)}px,${(zy / 100 * mapH).toFixed(2)}px,0) scale(${zs.toFixed(4)})`;
    const lastCombat = live._combat.findLast(at => at <= due);
    const calm = ended || (!activeEng.length && !geraArea && (lastCombat == null || elapsed - evReal(live, lastCombat) >= 1100));
    const recentOut = calm && live._outs.findLast(({ at }) => at <= due && elapsed - evReal(live, at) < 6000);
    const elim = recentOut ? recentOut.event : null;
    view.elimPin.hidden = !elim;
    if (elim) {
      const team = byId(s, elim.team);
      const spot = Number.isFinite(elim.x) && Number.isFinite(elim.y) ? elim
        : team && (heartHold(live, team.id, recentOut.at) || teamSpot(team, teams.indexOf(team), live, recentOut.at, exp));
      view.elimPin.hidden = !spot;
      if (spot) {
        setHTML(view.elimPin, "elimPin", `💀<b>${esc(team?.name || "")}</b>`);
        setPos(view.elimPin, ...worldToScreen(spot.x, spot.y, zx, zy, zs));
      }
    }

    // reposiciona marcadores (GPU transform)
    curGroundList = live.ground || [];
    curWeaponStats = live.lootWeaponStats || {};
    drawStores(live.stores, zx, zy, zs);
    drawGround(live.ground, ds.goneLoot, zx, zy, zs);
    drawMarks(live.barr, live.hearts, ds.usedB, ds.usedH, new Set([...holds.values()].map(h => h.x + "," + h.y)), zp >= .4, zx, zy, zs);
    for (let i = 0; i < (live.stores || []).length && i < view.stores.children.length; i++) {
      const st = live.stores[i];
      view.stores.children[i].classList.toggle("hot", hot.has(st[0] + "," + st[1]));
    }

    // destaca evento escolhido no feed ou último abate
    const fe = focus && focus.until > Date.now() ? live.ev[focus.i] : null;
    const hl = fe || ds.lastK, hlKeys = new Map();
    if (hl?.t === "k") { hlKeys.set(hl.kt + "|" + hl.kp, "killer"); hlKeys.set(hl.vt + "|" + hl.vp, "victim"); }
    else if (hl?.t === "revive") { hlKeys.set(hl.team + "|" + hl.helper, "killer"); hlKeys.set(hl.team + "|" + hl.player, "victim"); }

    // Suavização contínua no mesmo ritmo dinâmico de produção (~0.45s, sem efeito bolha nem pulos!)
    const smoothK = 1 - Math.exp(-6.2 * frameDt);
    const maxStep = 10.5 * frameDt; // acompanha a rotação na mesma velocidade da produção sem teleportar
    for (const t of teams) {
      for (const p of starters(t)) {
        const key = t.id + "|" + p.n, st = players.get(key), pt = pos.get(key);
        let el = dots.get(key);
        if (!el) {
          el = document.createElement("div");
          el.className = "ms-p";
          el.style.setProperty("--c", color(t.id));
          el.innerHTML = `<span class="ball">${logo(t)}</span><span class="nick">${esc(p.n)}</span><span class="hp"><i></i></span>`;
          el._bar = el.lastChild.firstChild;
          el._wx = pt.x; el._wy = pt.y;
          view.layer.append(el); dots.set(key, el);
        }
        const wasHidden = el._st === "down" || el._st === "dead";
        const isAlive = st?.st === "alive";
        if (el._wx == null || (wasHidden && isAlive) || ended) {
          el._wx = pt.x; el._wy = pt.y;
        } else {
          let dx = (pt.x - el._wx) * smoothK, dy = (pt.y - el._wy) * smoothK;
          const step = Math.hypot(dx, dy);
          if (step > maxStep) { dx = dx / step * maxStep; dy = dy / step * maxStep; }
          el._wx += dx; el._wy += dy;
        }
        el._st = st?.st;
        pt.x = el._wx; pt.y = el._wy;
        const [sx, sy] = worldToScreen(pt.x, pt.y, zx, zy, zs);
        setPos(el, sx, sy);
        el.dataset.x = pt.x.toFixed(1);
        el.dataset.y = pt.y.toFixed(1);
        const hk = hlKeys.get(key) || "";
        const clsKey = `${st?.st || ""}|${st?.healing ? 1 : 0}|${follow === t.id ? 1 : 0}|${hk}|${fe && hk ? 1 : 0}`;
        if (el._cls !== clsKey) {
          el._cls = clsKey;
          el.classList.toggle("down", st?.st === "down");
          el.classList.toggle("dead", st?.st === "dead");
          el.classList.toggle("heal", !!st?.healing);
          el.classList.toggle("fol", follow === t.id);
          el.classList.toggle("fk", hk === "killer");
          el.classList.toggle("fv", hk === "victim");
          el.classList.toggle("picked", !!fe && !!hk);
        }
        const hpVal = st?.hp ?? 0;
        if (el._hp !== hpVal) {
          el._hp = hpVal;
          el._bar.style.transform = `scaleX(${clamp(hpVal / MAX_HP, 0, 1).toFixed(3)})`;
          const bg = hpColor(hpVal);
          if (el._bg !== bg) { el._bg = bg; el._bar.style.background = bg; }
        }
      }
    }

    // Canvas FX: moedas + tempestade/safe + próxima safe + rádio + linhas de tiro (zero DOM churn!)
    const ctx = view.ctx;
    if (ctx) {
      const dpr = view.dpr || 1, W = mapW, H = mapH;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      // Moedas
      const goneCoins = ds.goneCoins;
      const coins = live.coins || [];
      if (coins.length) {
        ctx.fillStyle = "#facc15";
        ctx.beginPath();
        for (let i = 0; i < coins.length; i++) {
          if (goneCoins.has(i)) continue;
          const [sx, sy] = worldToScreen(coins[i][0], coins[i][1], zx, zy, zs);
          if (sx < -6 || sx > W + 6 || sy < -6 || sy > H + 6) continue;
          ctx.moveTo(sx + 2.8, sy);
          ctx.arc(sx, sy, 2.8, 0, Math.PI * 2);
        }
        ctx.fill();
      }
      // Tempestade (evenodd) + anel da safe atual
      const [zSx, zSy] = worldToScreen(zc.x, zc.y, zx, zy, zs);
      const zSr = (dia / 200) * zs * W;
      ctx.save();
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
      // Próxima safe (anel branco)
      if (!ended && zp >= .2 && zp < 1.6) {
        const np = phaseEnd(safePhase(zp)), nc = zoneAt(z, np), nd = zoneDiameter(np, z.d);
        const [nSx, nSy] = worldToScreen(nc.x, nc.y, zx, zy, zs);
        ctx.beginPath();
        ctx.strokeStyle = "rgba(255,255,255,0.88)";
        ctx.lineWidth = 1.5;
        ctx.arc(nSx, nSy, Math.max(1, (nd / 200) * zs * W), 0, Math.PI * 2);
        ctx.stroke();
      }
      // Gera Raio: círculo vermelho onde o raio dá dano (só um por vez no mapa) + etiqueta "RAIO DE <time>" por cima de tudo (DOM)
      let geraTag = null;
      if (geraArea) {
        const [, , gx, gy, gr, gt] = geraArea;
        const [gSx, gSy] = worldToScreen(gx, gy, zx, zy, zs), rad = Math.max(6, (gr / 100) * zs * W), pulse = .5 + .5 * Math.sin((nowMs || performance.now()) / 110);
        ctx.beginPath(); ctx.arc(gSx, gSy, rad, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(239,68,68,${.28 + .1 * pulse})`; ctx.fill();
        ctx.strokeStyle = "#ef4444"; ctx.lineWidth = 2; ctx.stroke();
        geraTag = { x: gSx, y: gSy - rad - 4, text: "⚡ " + t_("RAIO DE {0}", String(byId(s, gt)?.logo || byId(s, gt)?.name || "").toUpperCase()) + " · " + geraSecsLeft + "s" };
      }
      if (geraAim && view.aimPt && s.me >= 0) {
        let cx = 0, cy = 0, n = 0;
        for (const [key, el] of dots) if (key.startsWith(s.me + "|") && el._st === "alive" && el._wx != null) { cx += el._wx; cy += el._wy; n++; }
        let ax = (view.aimPt.sx - zx) / zs, ay = (view.aimPt.sy - zy) / zs;
        ctx.save();
        if (n) {
          cx /= n; cy /= n;
          const dx = ax - cx, dy = ay - cy, d = Math.hypot(dx, dy);
          if (d > GERA_THROW) { ax = cx + dx * GERA_THROW / d; ay = cy + dy * GERA_THROW / d; } // passou do alcance: cai na borda
          const [rSx, rSy] = worldToScreen(cx, cy, zx, zy, zs);
          ctx.setLineDash([6, 5]); ctx.beginPath(); ctx.arc(rSx, rSy, (GERA_THROW / 100) * zs * W, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(251,146,60,.6)"; ctx.lineWidth = 1.5; ctx.stroke();
        }
        const [aSx, aSy] = worldToScreen(ax, ay, zx, zy, zs), ar = Math.max(6, (GERA_R / 100) * zs * W);
        ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.arc(aSx, aSy, ar, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(239,68,68,.2)"; ctx.fill(); ctx.strokeStyle = "#ef4444"; ctx.lineWidth = 2; ctx.stroke();
        ctx.setLineDash([]); ctx.beginPath();
        ctx.moveTo(aSx - 7, aSy); ctx.lineTo(aSx + 7, aSy); ctx.moveTo(aSx, aSy - 7); ctx.lineTo(aSx, aSy + 7);
        ctx.strokeStyle = "#fecaca"; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.restore();
      }
      if (geraTag && !view.geraTag) {
        view.geraTag = document.createElement("div");
        view.geraTag.style.cssText = "position:absolute;left:0;top:0;z-index:40;pointer-events:none;white-space:nowrap;padding:3px 7px;font:800 10px/1.2 sans-serif;letter-spacing:.03em;color:#fb923c;background:rgba(17,17,17,.85);border:1px solid rgba(239,68,68,.75);border-radius:3px";
        view.map.appendChild(view.geraTag);
      }
      if (view.geraTag) {
        view.geraTag.hidden = !geraTag;
        if (geraTag) { if (view.geraTag.textContent !== geraTag.text) view.geraTag.textContent = geraTag.text; view.geraTag.style.transform = `translate3d(${clamp(geraTag.x, 60, W - 60).toFixed(1)}px,${Math.max(22, geraTag.y).toFixed(1)}px,0) translate(-50%,-100%)`; }
      }
      // Safe do rádio (anel dourado tracejado)
      if (radio) {
        const np = nextRadioSafe(radio), nc = zoneAt(z, np), nd = zoneDiameter(np, z.d);
        const [rSx, rSy] = worldToScreen(nc.x, nc.y, zx, zy, zs);
        ctx.beginPath();
        ctx.setLineDash([7, 5]);
        ctx.arc(rSx, rSy, Math.max(1, (nd / 200) * zs * W), 0, Math.PI * 2);
        ctx.strokeStyle = "#17130a";
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.strokeStyle = "#fde047";
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.setLineDash([]);
      }
      // Linhas de tiro: trocação em andamento (evento atual `due`) + últimos abates
      const curEv = due < live.ev.length ? live.ev[due] : null;
      const fracNow = clamp(tNow - due, 0, 1);
      if (curEv?.t === "k" && fracNow > 0.15) {
        const a = pos.get(curEv.kt + "|" + curEv.kp), b = pos.get(curEv.vt + "|" + curEv.vp);
        if (a && b) {
          const [ax, ay] = worldToScreen(a.x, a.y, zx, zy, zs), [bx, by] = worldToScreen(b.x, b.y, zx, zy, zs);
          ctx.beginPath();
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = "#fde047";
          ctx.globalAlpha = 0.85;
          ctx.lineWidth = 2.2;
          ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
        }
      }
      for (let i = Math.max(0, due - 3); i < due; i++) {
        const e = live.ev[i]; if (e.t !== "k") continue;
        const a = pos.get(e.kt + "|" + e.kp), b = pos.get(e.vt + "|" + e.vp);
        if (!a || !b) continue;
        const [ax, ay] = worldToScreen(a.x, a.y, zx, zy, zs), [bx, by] = worldToScreen(b.x, b.y, zx, zy, zs);
        ctx.beginPath();
        ctx.setLineDash([5, 3]);
        ctx.strokeStyle = color(e.kt);
        ctx.globalAlpha = .38 + .22 * (i - due + 3);
        ctx.lineWidth = 1.8;
        ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      }
      ctx.setLineDash([]); ctx.globalAlpha = 1;
      if (fe?.t === "k") {
        const a = pos.get(fe.kt + "|" + fe.kp), b = pos.get(fe.vt + "|" + fe.vp);
        if (a && b) {
          const [ax, ay] = worldToScreen(a.x, a.y, zx, zy, zs), [bx, by] = worldToScreen(b.x, b.y, zx, zy, zs);
          ctx.beginPath(); ctx.strokeStyle = "#fde047"; ctx.lineWidth = 2.6; ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Atualização dos painéis HTML (~8 Hz para ver a vida drenar suavemente sem pesar o 60 FPS!)
    if (due === lastDomDue && nowMs - lastDomPaint < 120) return;
    lastDomDue = due; lastDomPaint = nowMs;
    paintRoundLeaders(s, live, due, elapsed, ended, calm);

    drawSpeed(s);
    view.map.classList.toggle("pick", geraAim);
    view.map.classList.remove("rot");

    // Rádio
    const radioStatus = radio ? "Rádio ativo · próxima safe em amarelo"
      : !meOn || !s.ch.preRadio ? ""
      : orders.some(order => order[4]) ? "Rádio da encomenda comprado"
      : "Rádio encomendado: aguardando 2 moedas";
    showRadioStatus(radioStatus, radio ? "active" : "order");
    if (meOn) {
      const radioN = orders.length, radioNow = radioN >= RADIO_MAX;
      const wallet = coinsAt(live, s.me, due);
      const coins = wallet.unassigned + [...players.values()].filter(p => p.team === s.me && p.st === "alive").reduce((sum, p) => sum + (wallet.per[p.n] || 0), 0);
      view.help.hidden = false;
      const living = [...pos].filter(([key]) => players.get(key)?.team === s.me && players.get(key)?.st === "alive");
      const center = living.length && living.reduce((sum,[,p]) => ({x:sum.x+p.x/living.length,y:sum.y+p.y/living.length}),{x:0,y:0});
      const nearbyBarr = center ? (live.barr || []).reduce((best,[x,y],index) => {
        const distance = Math.hypot(x-center.x,y-center.y);
        return !ds.usedB.has(index) && distance <= BARR_REACH && (!best || distance < best.distance) ? {index,distance} : best;
      },null) : null;
      const barrReady = zp >= BARR_OPEN_PROGRESS && coins >= BARR_COST && nearbyBarr;
      const barrButton = live.manualBarr ? `<button type="button" data-live="barr" data-i="${nearbyBarr?.index ?? -1}" ${barrReady?"":"disabled"} title="${esc(t_("Disponível perto de um barracão com 8 moedas, a partir do primeiro fechamento da safe."))}">📦 ${esc(t_("Abrir barracão"))} (${BARR_COST}🪙) <kbd>C</kbd></button>` : "";
      const purchases = (live.geraPicks || []).filter(pick => pick[0] <= due);
      const bought = purchases.filter(pick => pick[1] === s.me).length;
      if (geraBuyRequest && bought > geraBuyRequest.owned) {
        geraBuyRequest = null;
        liveMsg = { text: "Gera Raio comprado por 7 moedas.", until: Date.now() + 3500 };
      }
      const geraBuying = !!geraBuyRequest?.waiting && Date.now() < geraBuyRequest.until;
      if (geraBuyRequest) geraBuyRequest.waiting = geraBuying;
      const msg = liveMsg && liveMsg.until > Date.now() ? liveMsg.text : "";
      const used = live.ev.slice(0, due).filter(event => event.t === "raio" && event.team === s.me).length;
      const held = Math.max(0, bought - used);
      const geraMine = held > 0;
      const geraUsed = bought >= GERA_PER_TEAM && !held;
      const geraLeft = Math.max(0, GERA_STOCK - purchases.length);
      const myArea = geraArea?.[5] === s.me ? geraArea : null;
      const canBuyRay = bought < GERA_PER_TEAM && geraLeft > 0 && coins >= GERA_COST;
      const enemyArea = geraArea && !myArea && [...pos].some(([k, p]) => k.startsWith(s.me + "|") && Math.hypot(p.x - geraArea[2], p.y - geraArea[3]) <= geraArea[4] + .6) ? geraArea : null;
      if (geraAim && (!held || geraArea)) { geraAim = false; view.map.classList.remove("pick"); view.map.style.cursor = ""; }
      const gCard = (st, title, sub, attrs = "disabled", bar = null) => `<button type="button" class="ms-gera-card st-${st}" ${attrs}><span class="ic">⚡</span><span class="tx"><b>${esc(title)}</b><small>${esc(sub)}</small></span>${bar != null ? `<span class="bar"><i style="width:${Math.round(bar * 100)}%"></i></span>` : ""}${attrs === "disabled" ? "" : `<kbd>${attrs.includes("geraUse") ? "E" : "G"}</kbd>`}</button>`;
      const buyRay = gCard("buy", t_("Comprar Gera Raio") + " · " + GERA_COST + "🪙", t_("restam {0}", geraLeft) + "/" + GERA_STOCK + " · " + t_("aperte G"), 'data-live="gera" data-gera-bought="' + bought + '"');
      const geraBtn = !geraEnabled ? "" : geraBuying ? gCard("ready", t_("Confirmando compra…"), GERA_COST + "🪙")
        : myArea && canBuyRay ? buyRay
        : myArea ? gCard("live", t_("Seu raio está caindo"), geraSecsLeft + "s", "disabled", clamp((myArea[1] - tNow) / Math.max(1, myArea[1] - myArea[0]), 0, 1))
        : geraUsed ? gCard("used", t_("Raio usado"), t_("Limite do time atingido"))
        : geraSending ? gCard("ready", t_("Enviando alvo…"), t_("Um raio por vez"))
        : geraMine ? (geraArea ? gCard("ready", t_("Raio guardado"), t_("espere o outro raio acabar"))
          : geraAim ? gCard("aim", t_("Mirando…"), t_("Clique no mapa para disparar · Esc cancela"), 'data-live="geraUse"')
          : gCard("ready", t_("USAR GERA RAIO"), t_("aperte E para mirar"), 'data-live="geraUse"'))
        : geraLeft <= 0 ? gCard("out", t_("Gera Raio esgotado"), t_("os 5 já foram vendidos"))
        : coins < GERA_COST ? gCard("poor", t_("Gera Raio") + " · " + GERA_COST + "🪙", t_("faltam {0}🪙", GERA_COST - coins) + " · " + t_("restam {0}", geraLeft) + "/" + GERA_STOCK)
        : buyRay;
      const buySecond = geraEnabled && !geraBuying && !myArea && geraMine && canBuyRay ? buyRay : "";
      // aviso grande no mapa: raio inimigo em cima do seu time > seu raio caindo > mirando > raio guardado
      const enemyName = enemyArea ? String(byId(s, enemyArea[5])?.name || "").toUpperCase() : "";
      const hudTxt = enemyArea ? ""
        : myArea ? "⚡ " + t_("Seu raio está caindo") + " · " + geraSecsLeft + "s"
        : !geraMine || geraUsed ? "" : geraAim ? "🎯 " + t_("Clique no mapa para disparar · Esc cancela")
        : geraArea ? "⚡ " + t_("Raio guardado") + " · " + t_("espere o outro raio acabar")
        : "⚡ " + t_("SEU TIME TEM GERA RAIO") + " · " + t_("aperte E ou clique aqui");
      const hudSt = enemyArea ? "danger" : myArea ? "live" : geraAim ? "aim" : geraArea ? "busy" : "";
      if (!view.geraHud) {
        const h = view.geraHud = document.createElement("div"); h.className = "ms-gera-hud"; h.hidden = true;
        const go = e => { e.stopPropagation(); e.preventDefault(); if (["busy", "danger", "live"].some(k => h.classList.contains(k))) return; view.help.querySelector('[data-live="geraUse"]:not([disabled])')?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); };
        h.addEventListener("pointerdown", go); h.addEventListener("click", e => e.stopPropagation());
        view.map.appendChild(h);
      }
      view.geraHud.hidden = !hudTxt;
      if (hudTxt) { if (view.geraHud.textContent !== hudTxt) view.geraHud.textContent = hudTxt; for (const k of ["busy", "aim", "danger", "live"]) view.geraHud.classList.toggle(k, hudSt === k); }
      setHTML(view.help, "help", `<span class="ms-tabs"><button type="button" data-live="radio" ${radioNow || coins < RADIO_COST ? "disabled" : ""} title="${esc(t_("Mostra a próxima safe só para o seu time e deixa ele 20% mais forte até o fim da queda"))}">📻 ${esc(t_("Rádio"))} (${RADIO_COST}🪙)${radioN ? " " + radioN + "/" + RADIO_MAX : ""} <kbd>R</kbd></button>${barrButton}${geraBtn}${buySecond}${s.reroute ? `<button type="button" data-live="reroute" ${s.reroute.left && !routeSending ? "" : "disabled"} aria-pressed="${routeAim}" title="${esc(t_("Escolha um ponto no mapa: o time larga a rota atual, passa por lá e segue para a safe"))}">🧭 ${esc(t_(routeAim ? "Cancelar nova rota" : "Mudar rota"))} ${s.reroute.left}/${s.reroute.max}${s.reroute.spare ? " · " + esc(t_("{0} da rotação que sobrou", s.reroute.spare)) : ""} <kbd>M</kbd></button>` : ""}${geraEnabled ? `<span class="meta-pill">${esc(t_("Estoque"))} ${geraLeft}/${GERA_STOCK} · ${esc(t_("Comprados pelo time"))} ${bought}/${GERA_PER_TEAM}</span>` : ""}</span>${msg ? `<span>${esc(t_(msg))}</span>` : ""}`);
    } else {
      view.help.hidden = true;
      if (view.geraHud) view.geraHud.hidden = true;
      if (geraAim) { geraAim = false; view.map.classList.remove("pick"); view.map.style.cursor = ""; }
    }

    // Ticker no mapa
    const recent = [], me = s.me >= 0 && !s.spectator ? s.me : null;
    const tl = id => `<span class="lg">${logo(byId(s, id))}</span>`, who = (n, id, v) => `<b class="${me != null && id === me ? "me" : v ? "v" : ""}">${esc(n)}</b>`;
    const kfRow = (html, good, bad, base = "") => recent.push(`<div class="kf${base ? " " + base : ""}${good ? " mine" : bad ? " mine lost" : ""}">${html}</div>`);
    const isMe = id => me != null && id === me;
    for (let i = due - 1; i >= 0 && recent.length < 4; i--) {
      const e = live.ev[i];
      if (e.t === "k") kfRow(`${tl(e.kt)}${who(e.kp, e.kt)}<span class="wp">${e.weapon ? esc(e.weapon) : "🔫"}${e.d != null ? ` · ${Math.round(e.d * 10)}m` : ""}</span>${who(e.vp, e.vt, 1)}${tl(e.vt)}`, isMe(e.kt), isMe(e.vt));
      else if (e.t === "z") kfRow(`<span class="ic">🌀</span>${tl(e.vt)}${who(e.vp, e.vt)}<small>${esc(t_("caiu para a safe"))}</small>`, false, isMe(e.vt));
      else if (e.t === "call") kfRow(`<span class="ic">⚔️</span><small>${esc(t_("Quebra de call"))}</small>${e.teams.map(id => tl(id) + who(byId(s, id)?.name || "", id)).join('<small>x</small>')}`, false, false, "call");
      else if (e.t === "hs") kfRow(`<span class="ic">💚</span>${tl(e.team)}${who(byId(s, e.team)?.name || "", e.team)}<small>${esc(t_("foi para o coração"))}</small>`, isMe(e.team), false, "rev");
      else if (e.t === "hr") kfRow(`<span class="ic">💚</span>${tl(e.team)}${who(byId(s, e.team)?.name || "", e.team)}<small>${esc(t_("levantou todos no coração"))} (${(e.players || []).length})</small>`, isMe(e.team), false, "rev");
      else if (e.t === "revive") kfRow(`<span class="ic">🛒</span>${tl(e.team)}${who(e.helper, e.team)}<small>${esc(t_("reviveu"))}</small>${who(e.player, e.team)}<small>${esc(t_("na loja"))}</small>`, isMe(e.team), false, "rev");
      else if (e.t === "raio") kfRow(e.on == null ? `<span class="ic">⚡</span>${tl(e.team)}${who(e.p, e.team)}<small>${esc(t_("jogou o Gera Raio"))}</small>` : `<span class="ic">⚡</span>${tl(e.team)}${who(e.p, e.team)}<small>${esc(t_("jogou o Gera Raio em"))}</small>${tl(e.on)}${who(byId(s, e.on)?.name || "", e.on, 1)}`, isMe(e.team), e.on != null && isMe(e.on));
      else if (e.t === "shop") kfRow(`<span class="ic">🛒</span>${tl(e.team)}${who(byId(s, e.team)?.name || "", e.team)}<small>${esc(e.item)}</small>`, isMe(e.team), false, "rev");
      else if (e.t === "out") kfRow(`<span class="ic">💀</span>${tl(e.team)}${who(byId(s, e.team)?.name || "", e.team)}<small>#${e.place}</small>`, false, isMe(e.team), "out");
    }
    setHTML(view.ticker, "ticker", recent.join(""));

    view.elim.hidden = !elim || ended;
    if (elim && !ended) {
      const t = byId(s, elim.team);
      setHTML(view.elim, "elim", `<span class="lg">${logo(t)}</span><span><b>${esc(t?.name || "")}</b> ${esc(t_("foi eliminado"))}</span><span class="pl">#${elim.place}${elim.kills != null ? " · 🎯 " + elim.kills : ""}${elim.points != null ? " · +" + ((elim.points || 0) + (elim.kills || 0)) + " pts" : ""}</span>${s.ch?.T?.[elim.team]?.p != null ? `<span class="tot">${esc(t_("Geral"))}: <b>${s.ch.T[elim.team].p + (elim.points || 0) + (elim.kills || 0)} pts</b></span>` : ""}`);
    }
    const winner = live.winner ?? live.ev.find(e => e.t === "b")?.team;
    const win = ended && winner != null ? {team:winner} : null;
    const noBooyah = ended && live.winner === null;
    view.banner.hidden = !win && !noBooyah;
    view.banner.classList.toggle("win", !!win);
    if (win) { const wt = teams.find(t => t.id === win.team) || byId(s, win.team); setHTML(view.banner, "banner", `<span class="lg">${logo(wt)}</span><b>BOOYAH!</b><span class="tn">${esc(wt?.name || "")}</span>`); }
    else if (noBooyah) setHTML(view.banner, "banner", esc(t_("Queda sem Booyah")));

    // HUD da safe (coluna esquerda topo)
    const phase = safePhase(zp), phaseLeft = (evReal(live, phaseEnd(phase) * exp) - elapsed) * speedOf(s);
    const aliveTeams = teams.filter(t => [...players.values()].some(p => p.team === t.id && p.st !== "dead")).length;
    setHTML(view.side, "side", `<div class="ms-side-top"><span class="k">${ended ? esc(t_("PARTIDA ENCERRADA")) : "SAFE " + phase + "/7"}</span><span class="v">${clock(elapsed * speedOf(s))}</span></div><div class="meta-pills"><span class="meta-pill">👥 ${aliveTeams}/${teams.length} ${esc(t_("vivas"))}</span>${!ended ? `<span class="meta-pill gas">🌀 ${GAS_DMG[phase - 1]} HP</span>` : ""}<span class="meta-pill">⏩ ${speedOf(s)}x</span></div>${!ended ? `<small>${esc(phase === 7 ? (phaseLeft > 0 ? t_("Safe andando: para em {0}", clock(phaseLeft)) : t_("Safe final")) : t_("Safe fecha em {0}", clock(Math.max(0, phaseLeft))))}</small>` : ""}`);

    // armas equipadas por jogador (inicial + upgrades das mochilas/barracões até due)
    const wepMap = {};
    for (const [k, v] of Object.entries(live.initWeapons || {})) wepMap[k] = { ...v };
    for (const [i, tid, , given] of live.lootPicks || []) {
      if (i > due || !Array.isArray(given)) continue;
      for (const [pn, up] of given) {
        const key = tid + "|" + pn;
        const cur = wepMap[key] || (wepMap[key] = { a: "", b: "", tier: 1 });
        if (up?.slot && up?.to) cur[up.slot] = up.to;
        if (up?.tier) cur.tier = up.tier;
      }
    }

    // sincroniza kills e armas ao vivo no dock #champMyTeam sem reconstruir o DOM inteiro
    if (typeof window.ffwsSyncLiveSquad === "function") window.ffwsSyncLiveSquad(players, wepMap, s.me);

    // EQUIPES (coluna direita): nome + arma colados sem espaço vazio, stats limpos sem corte
    const rows = teams.map(t => {
      const list = starters(t).map(p => players.get(t.id + "|" + p.n)).filter(Boolean);
      const up = list.filter(p => p.st === "alive").length, out = list.every(p => p.st === "dead");
      return { t, list, up, out, kills: list.reduce((n, p) => n + p.kills, 0), ...(c => ({ coins: c.total, pc: c.per }))(coinsAt(live, t.id, due)) };
    }).sort((a, b) => a.out - b.out);
    const folT = follow != null ? teams.find(t => t.id === follow) : null;
    const geraInventory = new Map();
    for (const [at, team] of live.geraPicks || []) {
      if (at <= due) geraInventory.set(team, (geraInventory.get(team) || 0) + 1);
    }
    for (let i = 0; i < due && i < live.ev.length; i++) {
      const event = live.ev[i];
      if (event.t === "raio") geraInventory.set(event.team, (geraInventory.get(event.team) || 0) - 1);
    }
    setHTML(view.teams, "teams", `<div class="hd"><span>${esc(t_("Equipes"))}</span><span>${aliveTeams} ${esc(t_("vivas"))} · ${teams.length}</span></div>` +
      (folT ? `<div class="ms-follow">👁 ${esc(t_("Seguindo"))}: ${esc(folT.name)} <button type="button" data-unfollow>✕ ${esc(t_("Parar"))}</button></div>` : `<div class="ms-follow" style="opacity:.65">👁 ${esc(t_("Clique num time para seguir"))}</div>`) +
      rows.map(({ t, list, up, out, kills, coins, pc }) =>
        `<div class="ms-team${out ? " out" : ""}${t.id === follow ? " fol" : ""}" data-follow="${t.id}" title="${esc(t_(t.id === follow ? "Parar de seguir" : "Seguir este time"))}" style="--c:${color(t.id)}"><div class="top"><span class="lg">${logo(t)}</span><span class="nm">${esc(t.name)}${callTeams.has(t.id) ? " ⚔️" : ""}${(geraInventory.get(t.id) || 0) > 0 && !out ? ` <span class="gera" title="${esc(t_("Tem Gera Raio guardado"))}">⚡</span>` : ""} <span class="eye">👁</span></span>${lootTag(lootNow(live, t.id, due))}<span class="co" title="${esc(t_("Moedas"))}">🪙${coins}</span><span class="tk" title="${esc(t_("Abates"))}">🎯${kills}</span><span class="ct">${up}/${list.length}</span></div>` +
        list.map(p => {
          const wp = wepMap[t.id + "|" + p.n];
          const wLabel = wp?.a || "—";
          const wTip = wp ? `${wp.a || ""}${wp.b ? " / " + wp.b : ""}${wp.th ? " / " + wp.th : ""} (Nv.${wp.tier || 1})` : "";
          const hpPct = clamp(p.hp / MAX_HP, 0, 1);
          return `<div class="ms-pl ${p.st}"><div class="pl-id"><span class="pl-nm">${esc(p.n)}</span><span class="wep" title="${esc(wTip)}">${esc(wLabel)}</span></div><span class="pk" title="${esc(t_("Abates"))}: ${p.kills} · ${esc(t_("Kits"))}: ${p.kits}"><span class="st-k${p.kills ? "" : " z"}">🎯${p.kills}</span>${p.kits && p.st !== "dead" ? `<span class="st-m">🩹${p.kits}</span>` : ""}${pc[p.n] && p.st !== "dead" ? `<span class="st-c">🪙${pc[p.n]}</span>` : ""}</span><span class="bar"><i style="transform:scaleX(${hpPct.toFixed(3)});background:${hpColor(p.hp)}"></i></span><b>${p.st === "down" ? "↓" : p.hp}</b></div>`;
        }).join("") + `</div>`).join(""));
  }

  function paintRoundLeaders(s, live, due, elapsed, ended, calm) {
    if (!view.leaders) {
      view.leaders = document.createElement("div");
      view.leaders.className = "ms-leaders";
      view.leaders.setAttribute("aria-live", "polite");
      view.leaders.addEventListener("error", ({ target }) => {
        if (target instanceof HTMLImageElement && target.getAttribute("src") !== "/laff/silhueta.png") target.src = "/laff/silhueta.png";
      }, true);
      view.map.append(view.leaders);
    }
    const recent = {};
    for (const change of (ended ? [] : live.leaderChanges || [])) {
      if (change.at > due) break;
      recent[change.stat] = change;
    }
    const labels = { kills: t_("Mais abates da queda"), damage: t_("Mais dano da queda"), mvp: t_("MVP da queda") };
    const shown = view.shownLeaders ||= {};
    const cards = ended ? live.roundLeaders || [] : calm ? Object.values(recent).filter(change => {
      if (elapsed - evReal(live, change.at) >= 12000) return false;
      const key = `${change.at}|${change.team}|${change.n}|${change.value}`;
      if (shown[change.stat]?.key !== key) shown[change.stat] = { key, at: elapsed };
      return elapsed - shown[change.stat].at < 4300;
    }) : [];
    setHTML(view.leaders, "leaders", cards.map(change => {
      const card = starters(byId(s, change.team)).find(p => p.n === change.n) || { k: "p", n: change.n };
      const src = typeof portraitPath === "function" ? portraitPath(card, s.cfg.theme) : "/laff/silhueta.png";
      const name = typeof playerName === "function" ? playerName(change) : change.n;
      const unit = change.stat === "damage" ? t_("Dano causado") : t_("Abates");
      return `<div class="ms-leader ${esc(change.stat)}"><img class="ms-leader-portrait" src="${esc(src)}" alt=""><span class="ms-leader-copy"><small>${esc(labels[change.stat])}</small><b>${esc(name)}</b></span><span class="ms-leader-value"><b>${esc(Number(change.value).toLocaleString(typeof lang === "string" ? lang : "pt-BR"))}</b>${esc(unit)}</span></div>`;
    }).join(""));
  }

  const REVIVE_COST = 4, KILL_COINS = 2;
  function coinsAt(live, team, due) {
    const per = {}, add = (k, v) => { if (k) per[k] = (per[k] || 0) + v; }, half = k => { if (per[k]) per[k] = Math.floor(per[k] / 2); };
    let n = 0;
    const items = [];
    for (const [i, t, , who] of live.pickups || []) if (t === team && i <= due) items.push([i, 0, () => { if (who) who.forEach(k => add(k, 2)); else n++; }]);
    for (const [i, t, , paid] of live.barrPicks || []) if (t === team && i <= due) items.push([i, 0, () => { if (paid) paid.forEach(([k, v]) => add(k, -v)); else n -= BARR_COST; }]);
    for (const [i, t, , paid] of live.radioPicks || []) if (t === team && i <= due) items.push([i, 0, () => paid.forEach(([k, v]) => add(k, -v))]);
    for (const [i, t, , paid] of live.geraPicks || []) if (t === team && i <= due) items.push([i, 0, () => (paid || []).forEach(([k, v]) => add(k, -v))]);
    for (let i = 0; i < due && i < live.ev.length; i++) {
      const e = live.ev[i];
      if (e.t === "revive" && e.team === team) items.push([i, 1, () => { if (e.paid) { e.paid.forEach(([k, v]) => add(k, -v)); half(e.player); } else n -= e.cost ?? REVIVE_COST; }]);
      if (e.t === "hr" && e.team === team && live.pickups?.[0]?.[3]) items.push([i, 1, () => (e.players || []).forEach(half)]);
      if (e.t === "k" && e.kt === team) items.push([i, 1, () => add(e.kp, e.coinGain ?? KILL_COINS)]);
    }
    items.sort((a, b) => a[0] - b[0] || a[1] - b[1]).forEach(x => x[2]());
    for (const k in per) per[k] = Math.max(0, per[k]);
    return { total: Math.max(0, n + Object.values(per).reduce((a, b) => a + b, 0)), per, unassigned: Math.max(0, n) };
  }

  const ARSENAL = '<svg class="ars" viewBox="0 0 24 24" aria-hidden="true">' + [6.5, 12, 17.5].map(x => `<path d="M${x - 2.1} 20V11Q${x - 2.1} 7 ${x} 4Q${x + 2.1} 7 ${x + 2.1} 11V20Z" fill="#fbbf24" stroke="#78350f" stroke-width=".7"/><rect x="${x - 2.1}" y="16.5" width="4.2" height="3.5" fill="#b45309"/>`).join("") + '</svg>';
  function drawMarks(barr, hearts, usedB, usedH, hot, heartsOff, zx, zy, zs) {
    const bArr = barr || [], hArr = hearts || [];
    const key = `${bArr.length}|${hArr.length}|${[...(usedB || [])].join(",")}|${[...(usedH || [])].join(",")}|${[...(hot || [])].join(",")}|${!!heartsOff}`;
    if (view.marks.dataset.key !== key) {
      view.marks.dataset.key = key;
      view.marks.innerHTML = bArr.map((_, i) => `<span class="ms-mark b${usedB?.has(i) ? " used" : ""}" title="${esc(t_("Barracão"))}">${ARSENAL}</span>`).join("")
        + hArr.map(([x, y], i) => `<span class="ms-mark h${hot?.has(x + "," + y) ? " hot" : usedH?.has(i) || heartsOff ? " used" : ""}" title="${esc(t_("Coração"))}">💚</span>`).join("");
    }
    const nodes = view.marks.children;
    for (let i = 0; i < bArr.length && i < nodes.length; i++) {
      const [sx, sy] = worldToScreen(bArr[i][0], bArr[i][1], zx, zy, zs);
      setPos(nodes[i], sx, sy);
    }
    for (let i = 0; i < hArr.length && bArr.length + i < nodes.length; i++) {
      const [sx, sy] = worldToScreen(hArr[i][0], hArr[i][1], zx, zy, zs);
      setPos(nodes[bArr.length + i], sx, sy);
    }
  }

  function drawGround(list, gone, zx, zy, zs) {
    const arr = list || [];
    const key = `${arr.length}|${[...(gone || [])].join(",")}`;
    if (view.ground.dataset.key !== key) {
      view.ground.dataset.key = key;
      view.ground.innerHTML = arr.map((item, i) => {
        if (gone?.has(i)) return "";
        return `<span class="ms-loot" data-bag="${i}">🎒</span>`;
      }).join("");
    }
    const nodes = view.ground.children;
    let ni = 0;
    for (let i = 0; i < arr.length && ni < nodes.length; i++) {
      if (gone?.has(i)) continue;
      const [sx, sy] = worldToScreen(arr[i][0], arr[i][1], zx, zy, zs);
      setPos(nodes[ni++], sx, sy);
    }
  }

  const hpColor = hp => hp > 120 ? "#4ade80" : hp > 60 ? "#facc15" : "#f87171";

  // ---------- laço 60 FPS (requestAnimationFrame) ----------
  let lastKey = "", lastRoundKey = "", perfSamples = [];
  window.__msPerf = { avgJsMs: 0, maxJsMs: 0, frames: 0 };
  function frame(nowMs) {
    requestAnimationFrame(frame);
    if (document.hidden) return;
    const t0 = performance.now();
    const s = state(), c = s?.ch;
    const isBR = s?.st === "champ" && c?.mode === "br" && inQueda(s, c?.live).length <= MAX_TEAMS && c.si < c.S.length;
    const live = isBR ? c.live : null, planning = isBR && !live && c.nextMap;
    if (!live && !planning) {
      if (section) section.hidden = true;
      lastKey = "";
      lastRoundKey = "";
      return;
    }
    if (!live) geraBuyRequest = null;
    const slots = getSlots();
    const wantsSlots = !!slots;
    // O relógio pode ser sincronizado várias vezes durante a mesma queda.
    const stage = s.code + "|" + c.si;
    const roundKey = live ? "live|" + stage + "|" + live.map + "|" + live.n : "plan|" + stage + "|" + c.nextMap;
    const key = roundKey + "|" + (wantsSlots ? "slots" : "solo");
    const detached = !view?.map || !view.map.isConnected;
    if (lastKey !== key || detached || mountedInSlots !== wantsSlots) {
      const id = live ? live.map || "bermuda" : c.nextMap;
      const changed = lastMap && lastMap !== id;
      const camera = live && lastRoundKey === roundKey ? view?.cam : null;
      build(live ? "live" : "plan", id);
      if (camera) view.cam = camera;
      lastKey = key;
      lastRoundKey = roundKey;
      if (changed) cityFade(id);
    }
    if (live) renderLive(s, live, nowMs);
    else renderPlan(s);
    const dt = performance.now() - t0;
    perfSamples.push(dt);
    if (perfSamples.length > 60) perfSamples.shift();
    window.__msPerf.frames++;
    window.__msPerf.avgJsMs = +(perfSamples.reduce((a, b) => a + b, 0) / perfSamples.length).toFixed(2);
    window.__msPerf.maxJsMs = +Math.max(...perfSamples).toFixed(2);
  }
  requestAnimationFrame(frame);
})();
