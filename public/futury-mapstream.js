/*
 * MapStream 2D do Leilão FFWS (Battle Royale) — mapa próprio, no visual do MapStream da FUTURY.
 *
 * Dois modos:
 * - Antes da queda: cada técnico clica no mapa para escolher onde o time cai (socket "drop").
 *   Times que caem a menos de CALL_RADIUS % um do outro têm quebra de call: o servidor faz
 *   eles trocarem tiro antes do resto da queda (evento "call").
 * - Durante a queda: segue o mesmo relógio do killfeed (S.ch.live.ms por evento) e mostra
 *   cada jogador com a logo do time e o nick, a vida de 0 a 200 e a safe fechando.
 *   O relógio da partida corre em 4x. Na escolha de queda a fase 1 da safe já aparece (tracejada).
 *
 * A vida é ilustrativa, mas sai sempre igual para todos na sala: é calculada a partir dos
 * eventos da queda (derrubado = 0, revivido volta com parte da vida, quem atira perde um pouco).
 */
(function () {
  "use strict";

  const speedOf = s => s?.ch?.speed === 6 ? 6 : 4; // relógio da partida em 4x ou 6x (o anfitrião escolhe)
  const MAX_HP = 200;
  const CALL_RADIUS = 9;    // igual ao servidor
  const COIN_REACH = 5;     // igual ao servidor: o time só pega a moeda a até 5% dele
  const MAX_TEAMS = 12;
  const HEAL_WAIT = 2;      // eventos sem tomar dano antes de começar a curar
  const HEAL_RATE = 25;     // HP curado por evento enquanto usa um kit
  const GAS_DMG = [1, 2, 4, 8, 30, 40, 50]; // gás: HP por evento de quem está fora da safe, da 1ª à 7ª safe (quem derruba de vez é o servidor)
  const KIT_HP = 75;        // cada kit cura até 75 de vida
  const KIT_CHANCE = 12;    // % de chance, a cada evento, de um jogador vivo achar um kit no chão
  const KIT_MAX = 3;        // kits que cada jogador consegue carregar
  const MAX_ROT = 10;       // igual ao servidor: pontos de rotação por time
  const RADIO_COST = 2, RADIO_MAX = 2; // rádio: 2 moedas, a qualquer momento, até 2 por queda (barracão abre sozinho quando o time passa por cima)
  let liveMsg = null; // aviso curto dos botões da queda
  // Imagens enviadas pelo usuário (com as lojas 🛒). As coordenadas das lojas vêm do servidor, em % da imagem.
  const MAP_IMAGES = { bermuda: "/maps/bermuda.webp?v=2", kalahari: "/maps/kalahari.webp?v=2", purgatorio: "/maps/purgatorio.webp?v=2", nexterra: "/maps/nexterra.webp?v=2", solara: "/maps/solara.webp?v=2" };
  const MAP_LABEL = { bermuda: "Bermuda", kalahari: "Kalahari", purgatorio: "Purgatório", nexterra: "Nexterra", solara: "Solara" };
  const COLORS = ["#ff4d4d", "#4da6ff", "#ffd24d", "#4dff88", "#c44dff", "#ff8c1a", "#1affd5", "#ff4da6", "#a6ff4d", "#8080ff", "#f0f0f0", "#d4a017"];

  const state = () => (typeof S !== "undefined" ? S : null);
  const t_ = (text, ...args) => (typeof ui === "function" ? ui(text, ...args) : text);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const logo = t => (typeof lg === "function" ? lg(t?.logo || t?.name || "") : "");
  const color = id => COLORS[id % COLORS.length];
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const pad = n => String(n).padStart(2, "0");
  const clock = ms => pad(Math.floor(ms / 60000)) + ":" + pad(Math.floor(ms / 1000) % 60);
  const seed = (...parts) => { let h = 2166136261; for (const ch of parts.join("|")) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };
  const starters = t => (t?.p || []).filter(Boolean).slice(0, 4);

  // ---------- estilos ----------
  const style = document.createElement("style");
  style.textContent = `
#ftMapstream{padding:0;overflow:hidden;background:#0a0c14;border-color:rgba(255,255,255,.1)}
.ms-head{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid rgba(255,255,255,.08);font-size:11px;font-weight:800;color:rgba(255,255,255,.8);letter-spacing:.04em}
.ms-head .live{color:#34d399}.ms-speed{display:inline-flex;gap:3px;margin-left:auto;align-items:center}.ms-speed button{padding:2px 8px;font-size:11px;font-weight:800;border-radius:6px;background:#1a2233;color:#cbd5e1;border:1px solid #334155;cursor:pointer}.ms-speed button[aria-pressed="true"]{background:#34d399;color:#04130c;border-color:#34d399}.ms-speed b{color:#34d399}.ms-head .plan{color:#fbbf24}
.ms-row{display:flex;flex-wrap:wrap}
.ms-side{flex:1 1 110px;min-width:100px;padding:10px;border-right:1px solid rgba(255,255,255,.08);color:#fff;display:flex;flex-direction:column;gap:6px}
.ms-side .k{font-size:10px;font-weight:800;color:#38bdf8}.ms-side .v{font-size:22px;font-weight:900;font-variant-numeric:tabular-nums}.ms-side small{color:rgba(255,255,255,.5);font-size:10px}
.ms-map{flex:3 1 300px;min-width:260px;align-self:flex-start;position:relative;container-type:inline-size;aspect-ratio:1/1;overflow:hidden;background:#05060a;user-select:none}
.ms-world{position:absolute;left:0;top:0;width:100%;height:100%;transition:left 1s linear,top 1s linear,width 1s linear,height 1s linear}.ms-world .ms-p,.ms-world .ms-store,.ms-world .ms-drop{scale:var(--inv,1);transform-origin:0 0}.ms-world .ms-coin{scale:var(--inv,1);transform-origin:3.5px 3.5px}.ms-world .ms-mark{scale:var(--inv,1);transform-origin:0 0}
.ms-world>img.bg,.ms-map>img.bg{position:absolute;inset:0;width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;object-fit:fill;opacity:.88;pointer-events:none}
.ms-map.pick{cursor:crosshair}
.ms-stores{position:absolute;inset:0;pointer-events:none;z-index:1}
.ms-store{position:absolute;transform:translate(-50%,-50%);font-size:11px;line-height:1;width:17px;height:17px;display:grid;place-items:center;border-radius:50%;background:rgba(10,14,24,.72);border:1px solid rgba(255,255,255,.35);opacity:.8;transition:transform .3s,box-shadow .3s,opacity .3s}
.ms-store.hot{opacity:1;transform:translate(-50%,-50%) scale(1.45);border-color:#4ade80;box-shadow:0 0 0 4px rgba(74,222,128,.35),0 0 14px #4ade80}
.ms-zone.plan{border-style:dashed;transition:none}.ms-zone{position:absolute;border-radius:50%;border:2px solid #38bdf8;box-shadow:0 0 0 9999px rgba(3,7,18,.45);transform:translate(-50%,-50%);pointer-events:none;transition:width .6s linear,height .6s linear}
.ms-svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.ms-p{position:absolute;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;gap:1px;transition:left .45s linear,top .45s linear,opacity .5s;pointer-events:none;z-index:2}
.ms-p .ball{width:22px;height:22px;border-radius:50%;border:2px solid var(--c);background:#111;box-shadow:0 0 7px var(--c);display:grid;place-items:center;overflow:hidden}
.ms-p .ball img{width:100%;height:100%;object-fit:contain}.ms-p .ball .bd{font-size:7px}
.ms-p .nick{font-size:8.5px;line-height:1.15;color:#fff;background:rgba(0,0,0,.66);padding:0 4px;border-radius:3px;white-space:nowrap;max-width:70px;overflow:hidden;text-overflow:ellipsis}
.ms-p .hp{width:24px;height:3px;border-radius:2px;background:rgba(255,255,255,.18);overflow:hidden}.ms-p .hp i{display:block;height:100%;background:#4ade80}
.ms-p.down .ball{filter:grayscale(1);opacity:.55;border-style:dashed}.ms-p.down .nick{color:#fca5a5}
.ms-p.dead,.ms-p.down{opacity:0;visibility:hidden;transition:opacity .25s,visibility 0s .25s} /* derrubado ou morto sai do mapa; revivido volta */
/* logo da K9 é escura: no mapa fica branca */
#ftMapstream img[src$="/laff/logos/K9.png"]{filter:brightness(0) invert(1)}
.ms-p.heal .hp{box-shadow:0 0 0 1px #4ade80,0 0 6px #4ade80}.ms-p.heal .ball::after{content:"+";position:absolute;top:-7px;right:-7px;font:900 11px/1 sans-serif;color:#4ade80;text-shadow:0 0 3px #000}
.ms-elim{position:absolute;left:50%;top:14%;transform:translateX(-50%);z-index:6;display:flex;align-items:center;gap:10px;padding:9px 16px;border-radius:12px;background:linear-gradient(90deg,#7f1d1d,#450a0a);border:1px solid #f87171;box-shadow:0 8px 30px #000a,0 0 18px #ef444466;color:#fff;font-size:14px;white-space:nowrap;flex-wrap:wrap;justify-content:center;row-gap:5px;max-width:94%;width:max-content;box-sizing:border-box;animation:msElim .35s ease-out;pointer-events:none}
.ms-elim[hidden]{display:none}.ms-elim .lg{width:30px;height:30px;display:grid;place-items:center;border-radius:50%;background:#111;overflow:hidden}.ms-elim .lg img{width:100%;height:100%;object-fit:contain}.ms-elim .tot{padding:3px 9px;border-radius:8px;background:rgba(0,0,0,.35);color:#fde68a;font-size:12px;white-space:nowrap}.ms-elim .tot b{color:#fff}.ms-elim .pl{font-weight:900;color:#fca5a5}.ms-elim b::before{content:"💀 "}
@keyframes msElim{from{opacity:0;transform:translate(-50%,-12px) scale(.92)}to{opacity:1;transform:translate(-50%,0) scale(1)}}
.ms-p.fk .ball{box-shadow:0 0 0 2px #fde047,0 0 10px #fde047}.ms-p.fv .ball{box-shadow:0 0 0 2px #f87171,0 0 10px #f87171}.ms-p.fk,.ms-p.fv{z-index:5}.ms-p.picked .nick{background:#fde047;color:#111}
#fd [data-ev]{cursor:pointer;border-radius:6px}#fd [data-ev]:hover{background:#ffffff14}
.ms-team .loot{font-size:10px;font-weight:900;margin-left:auto;margin-right:6px;white-space:nowrap;opacity:.75}.ms-team .loot.l2{opacity:.9}.ms-team .loot.l3{opacity:.9;color:#fef08a}.ms-team .loot.l4{opacity:1;color:#fde047}.ms-team .loot.max{color:#fb923c;text-shadow:0 0 8px rgba(251,146,60,.9)}.ms-team .loot.l5{opacity:1;color:#f59e0b;text-shadow:0 0 6px rgba(245,158,11,.6)}.ms-team .loot+.tk{margin-left:0}
.ms-team .co{font-size:11px;font-weight:900;color:#facc15;margin-right:6px;white-space:nowrap}#ftMapstream .ms-team .top .nm{flex:1;min-width:0}#ftMapstream .ms-team .top .loot,#ftMapstream .ms-team .top .tk{margin-left:0}
.ms-marks{position:absolute;inset:0;pointer-events:none;z-index:1}.ms-mark{position:absolute;transform:translate(-50%,-50%);width:16px;height:16px;display:grid;place-items:center;font-size:10px;line-height:1;border-radius:5px;transition:opacity .4s,box-shadow .4s}.ms-mark.h{background:rgba(15,118,110,.9);border:1px solid #5eead4}.ms-mark.b{background:rgba(28,25,23,.92);border:1px solid #fbbf24}.ars{width:12px;height:12px;display:inline-block;vertical-align:-2px}.ms-mark.used{opacity:.28;filter:grayscale(1)}.ms-mark.hot{opacity:1;box-shadow:0 0 0 4px rgba(45,212,191,.4),0 0 14px #2dd4bf}
.ms-coins,.ms-ground{position:absolute;inset:0;pointer-events:none}
.ms-coin.got{animation:msCoinGot .9s ease-out}
@keyframes msCoinGot{0%{box-shadow:0 0 0 0 #fde047,0 0 4px #facc15aa}50%{box-shadow:0 0 0 6px #fde04766,0 0 14px #facc15}100%{box-shadow:0 0 0 10px #fde04700,0 0 4px #facc15aa}}.ms-loot{position:absolute;transform:translate(-50%,-50%);font-size:11px;line-height:1;filter:drop-shadow(0 0 3px rgba(250,204,21,.9));scale:var(--inv,1)}.ms-coin{position:absolute;width:7px;height:7px;margin:-3.5px 0 0 -3.5px;border-radius:50%;background:radial-gradient(circle at 35% 35%,#fff7c2,#facc15 55%,#a16207);box-shadow:0 0 4px #facc15aa}
.ms-tabs{display:inline-flex;gap:4px;margin-right:6px;vertical-align:middle}.ms-tabs button{padding:3px 9px;font-size:11px;font-weight:800;border-radius:6px;background:#1a2233;color:#cbd5e1;border:1px solid #334155;cursor:pointer}.ms-tabs button[aria-pressed=true]{background:#0ea5e9;color:#04121f;border-color:#38bdf8}.ms-tabs button:disabled{opacity:.6;cursor:default}.ms-tabs button.ready{background:#16a34a;color:#fff;border-color:#4ade80}.ms-map.rot{cursor:alias}.pick-clock{color:#facc15}
.ms-drop{position:absolute;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;gap:2px;pointer-events:none;z-index:2}
.ms-drop .ring{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);border-radius:50%;border:1px dashed var(--c);background:color-mix(in srgb,var(--c) 14%,transparent)}
.ms-drop .ball{width:28px;height:28px;border-radius:50%;border:2px solid var(--c);background:#111;overflow:hidden;display:grid;place-items:center;position:relative;z-index:1}
.ms-drop .ball img{width:100%;height:100%;object-fit:contain}
.ms-drop .nick{font-size:10px;font-weight:800;color:#fff;background:rgba(0,0,0,.7);padding:1px 5px;border-radius:4px;white-space:nowrap;position:relative;z-index:1}
.ms-drop.me .ball{box-shadow:0 0 0 3px #fbbf24,0 0 14px #fbbf24}
.ms-drop.clash .ring{border:2px solid #f87171;background:rgba(248,113,113,.18)}
.ms-ticker{position:absolute;top:8px;right:8px;display:flex;flex-direction:column;gap:4px;align-items:flex-end;max-width:72%;z-index:3;pointer-events:none}
.ms-ticker .kf{display:flex;align-items:center;gap:5px;font-size:11px;font-weight:800;color:#fff;background:linear-gradient(90deg,rgba(6,8,16,.55),rgba(6,8,16,.85));padding:3px 9px 3px 7px;border-radius:7px;border:1px solid rgba(255,255,255,.12);border-left:3px solid rgba(255,255,255,.25);white-space:nowrap;max-width:100%;overflow:hidden}
.ms-ticker .kf:first-child{animation:msKf .35s ease-out both}.ms-ticker .kf:nth-child(2){opacity:.9}.ms-ticker .kf:nth-child(3){opacity:.78}.ms-ticker .kf:nth-child(4){opacity:.66}
@keyframes msKf{from{opacity:0;transform:translateX(14px)}to{opacity:1;transform:none}}
.ms-ticker .kf b{color:var(--tc,#fff);text-shadow:0 1px 2px #000;overflow:hidden;text-overflow:ellipsis;max-width:110px}.ms-ticker .kf small{font-size:10px;font-weight:600;color:rgba(255,255,255,.72)}
.ms-ticker .kf .lg{width:15px;height:15px;flex:none;display:inline-grid;place-items:center}.ms-ticker .kf .lg img{width:100%;height:100%;object-fit:contain}.ms-ticker .kf .ic{font-size:12px;line-height:1}
.ms-ticker .kf .wp{font-size:9px;font-weight:800;letter-spacing:.03em;color:#e2e8f0;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.18);border-radius:4px;padding:1px 5px}
.ms-ticker .kf.call{border-left-color:#f87171}.ms-ticker .kf.rev{border-left-color:#4ade80}.ms-ticker .kf.out{border-left-color:#94a3b8}
.ms-ticker .kf .tag{font-style:normal;font-size:8px;font-weight:900;letter-spacing:.06em;padding:1px 4px;border-radius:3px;background:#facc15;color:#1a1300}
.ms-ticker .kf.mine{background:linear-gradient(90deg,rgba(250,204,21,.38),rgba(6,8,16,.88) 70%);border-color:rgba(250,204,21,.7);border-left:4px solid #facc15;box-shadow:0 0 12px rgba(250,204,21,.35)}
.ms-ticker .kf.mine.lost{background:linear-gradient(90deg,rgba(239,68,68,.42),rgba(6,8,16,.88) 70%);border-color:rgba(239,68,68,.7);border-left-color:#ef4444;box-shadow:0 0 12px rgba(239,68,68,.35)}.ms-ticker .kf.mine.lost .tag{background:#ef4444;color:#fff}
.ms-p.revived .ball{animation:msRev 1.2s ease}@keyframes msRev{0%{box-shadow:0 0 0 0 #4ade80}60%{box-shadow:0 0 0 10px rgba(74,222,128,0)}}
.ms-banner{position:absolute;left:8px;right:8px;bottom:8px;z-index:3;font-size:12px;font-weight:700;color:#fff;background:rgba(0,0,0,.7);padding:6px 10px;border-radius:8px;border:1px solid rgba(255,255,255,.15);pointer-events:none}
.ms-banner.win{left:50%;top:50%;right:auto;bottom:auto;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;gap:4px;padding:16px 30px 14px;border-radius:16px;background:radial-gradient(circle at 50% 30%,rgba(60,40,0,.92),rgba(0,0,0,.88));border:2px solid #fbbf24;box-shadow:0 0 30px rgba(251,191,36,.55);text-align:center;animation:msBooyah .6s cubic-bezier(.2,1.6,.4,1) both}
.ms-banner.win .lg{width:84px;height:84px;display:grid;place-items:center;filter:drop-shadow(0 0 12px rgba(251,191,36,.7))}
.ms-banner.win .lg img{max-width:100%;max-height:100%;object-fit:contain}
.ms-banner.win b{font-size:40px;line-height:1;letter-spacing:2px;font-style:italic;background:linear-gradient(180deg,#fff7c2,#fbbf24 55%,#b45309);-webkit-background-clip:text;background-clip:text;color:transparent;text-shadow:0 2px 14px rgba(251,191,36,.35)}
.ms-banner.win .tn{font-size:22px;font-weight:900;letter-spacing:1px;text-transform:uppercase;color:#fff}
@keyframes msBooyah{from{opacity:0;transform:translate(-50%,-50%) scale(.4)}to{opacity:1;transform:translate(-50%,-50%) scale(1)}}
.ms-teams{flex:2 1 220px;min-width:200px;padding:10px;border-left:1px solid rgba(255,255,255,.08);max-height:min(70vh,640px);overflow:auto;color:#fff;display:flex;flex-direction:column;gap:8px}
.ms-teams .hd{display:flex;justify-content:space-between;font-size:10px;color:rgba(255,255,255,.5);text-transform:uppercase;letter-spacing:.04em}

.ms-team{cursor:pointer}.ms-team:hover{background:rgba(255,255,255,.05)}.ms-team.fol{box-shadow:0 0 0 2px var(--c);background:rgba(255,255,255,.06)}.ms-team .eye{font-size:11px;opacity:0}.ms-team:hover .eye{opacity:.6}.ms-team.fol .eye{opacity:1}
.ms-p.fol .ball{box-shadow:0 0 0 2px #fff,0 0 10px #fff}.ms-follow{display:flex;align-items:center;gap:6px;font-size:11px;font-weight:800}.ms-follow button{padding:1px 6px;font-size:11px;border-radius:5px;background:#1a2233;color:#cbd5e1;border:1px solid #334155;cursor:pointer}
.ms-team{border:1px solid rgba(255,255,255,.08);border-left:3px solid var(--c);border-radius:6px;padding:6px 8px;background:rgba(255,255,255,.02)}
.ms-team.out{opacity:.38}
.ms-team .top{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:800}
.ms-team .top .lg{width:18px;height:18px;display:grid;place-items:center;flex:none}.ms-team .top .lg img{width:100%;height:100%;object-fit:contain}
.ms-team .top .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ms-team .top .ct{font-size:11px;color:rgba(255,255,255,.6);font-variant-numeric:tabular-nums}
.ms-team .tk{font-size:11px;font-weight:900;color:#fde68a;margin-left:auto;margin-right:8px;white-space:nowrap}.ms-pl .pk{font-size:10px;font-weight:800;color:#fde68a;text-align:right;white-space:nowrap}
.ms-pl{display:grid;grid-template-columns:minmax(0,1fr) 54px 56px 36px;align-items:center;gap:6px;font-size:10.5px;margin-top:3px}
.ms-pl span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ms-pl .bar{height:5px;border-radius:3px;background:rgba(255,255,255,.12);overflow:hidden}.ms-pl .bar i{display:block;height:100%;transition:width .4s}
.ms-pl b{text-align:right;font-variant-numeric:tabular-nums;font-weight:700;white-space:nowrap}
.ms-pl.down span{color:#fca5a5}.ms-pl.dead{opacity:.45;text-decoration:line-through}
.ms-help{padding:8px 12px;border-top:1px solid rgba(255,255,255,.08);color:rgba(255,255,255,.7);font-size:12px}
.ms-help .warn{color:#fca5a5;font-weight:700}
`;
  document.head.append(style);

  // ---------- estrutura ----------
  let section = null, view = null, mode = null, dots = new Map(), drawn = {};

  function ensureSection() {
    if (section && section.isConnected) return;
    section = document.createElement("section");
    section.id = "ftMapstream";
    section.className = "panel";
    section.hidden = true;
    document.getElementById("v").insertAdjacentElement("afterend", section);
    mode = null;
  }

  let lastMap = null;
  // Troca de cidade: tela preta com o nome da próxima cidade e o mapa novo aparece aos poucos.
  function cityFade(mapId) {
    const box = section.querySelector(".ms-map"); if (!box) return;
    const el = document.createElement("div");
    el.style.cssText = "position:absolute;inset:0;z-index:50;background:#000;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:6px;color:#fff;font-weight:900;letter-spacing:.08em;text-transform:uppercase;pointer-events:none";
    el.innerHTML = `<small style="opacity:.6;font-size:.75rem">${esc(t_("Próxima cidade"))}</small><span style="font-size:1.6rem">${esc(MAP_LABEL[mapId] || mapId)}</span>`;
    if (getComputedStyle(box).position === "static") box.style.position = "relative";
    box.appendChild(el);
    el.animate([{ opacity: 1 }, { opacity: 1, offset: .65 }, { opacity: 0 }], { duration: 2200, easing: "ease-in", fill: "forwards" }).onfinish = () => el.remove();
  }
  function build(newMode, mapId) {
    lastMap = mapId;
    mode = newMode + "|" + mapId;
    dots = new Map(); drawn = {};
    section.innerHTML = `
      <div class="ms-head"><span>MAPSTREAM 2D · Leilão FFWS · ${esc(MAP_LABEL[mapId] || mapId)}</span><span class="ms-speed"></span><span class="${newMode === "live" ? "live" : "plan"}">${newMode === "live" ? "● " + esc(t_("PARTIDA SIMULADA")) : "● " + esc(t_("ESCOLHA DE QUEDA"))}</span></div>
      <div class="ms-row">
        <div class="ms-side"></div>
        <div class="ms-map"><div class="ms-world"><img class="bg" alt="" src="${MAP_IMAGES[mapId] || MAP_IMAGES.bermuda}"><div class="ms-coins"></div><div class="ms-ground"></div><div class="ms-marks"></div><div class="ms-stores"></div><div class="ms-zone" hidden></div><svg class="ms-svg" viewBox="0 0 100 100" preserveAspectRatio="none"></svg><div class="ms-layer"></div></div><div class="ms-ticker"></div><div class="ms-banner" hidden></div><div class="ms-elim" hidden></div></div>
        <div class="ms-teams"></div>
      </div>
      <div class="ms-help" hidden></div>`;
    view = {
      side: section.querySelector(".ms-side"), map: section.querySelector(".ms-map"), world: section.querySelector(".ms-world"), zone: section.querySelector(".ms-zone"),
      svg: section.querySelector(".ms-svg"), layer: section.querySelector(".ms-layer"), ticker: section.querySelector(".ms-ticker"),
      banner: section.querySelector(".ms-banner"), stores: section.querySelector(".ms-stores"), speed: section.querySelector(".ms-speed"), marks: section.querySelector(".ms-marks"), coins: section.querySelector(".ms-coins"), ground: section.querySelector(".ms-ground"), elim: section.querySelector(".ms-elim"), teams: section.querySelector(".ms-teams"), help: section.querySelector(".ms-help")
    };
    // lista de times do lado do mapa: mesma altura do mapa (senão sobra uma faixa escura embaixo dele)
    view.fitTeams = () => { const { map, teams } = view, h = Math.abs(teams.offsetTop - map.offsetTop) < 4 ? map.offsetHeight + "px" : ""; if (teams.style.maxHeight !== h) teams.style.maxHeight = h; };
    view.map.addEventListener("click", onMapClick);
    view.map.addEventListener("mousemove", e => { const s = state(); const p = mapPoint(e); view.map.style.cursor = mode?.startsWith("plan") && canPick(s) && isDead(s.ch.nextMap, p) ? "not-allowed" : ""; });
    view.help.addEventListener("click", e => { // no meio da queda: rádio, barracão
      const b = e.target.closest("[data-live]"); if (!b || b.disabled) return;
      const k = b.dataset.live;
      socket.emit("liveAct", k === "barr" ? { kind: "barr", i: +b.dataset.i } : { kind: "radio" }, ok => {
        liveMsg = { text: ok ? (k === "barr" ? "Barracão aberto!" : "Rádio comprado: a próxima safe aparece em amarelo.") : (k === "barr" ? "Não deu para abrir: longe, sem moedas ou outro time chegou antes." : "Não deu para comprar o rádio."), until: Date.now() + 3500 };
      });
    });
    view.help.addEventListener("click", e => {
      const b = e.target.closest("[data-pick]"); if (!b || b.disabled) return;
      const s = state(); if (!s) return;
      if (b.dataset.pick === "undo") {
        const list = [...(s.ch.rots?.[s.me] || [])]; list.pop();
        s.ch.rots = { ...(s.ch.rots || {}), [s.me]: list };
        socket.emit("drop", { kind: "rotUndo" });
      } else if (b.dataset.pick === "ready") {
        s.ch.ready = { ...(s.ch.ready || {}), [s.me]: true };
        socket.emit("drop", { kind: "ready" });
      } else pickMode = b.dataset.pick;
      renderPlan(s);
    });
  }

  const setHTML = (el, key, html) => { if (drawn[key] !== html) { drawn[key] = html; el.innerHTML = html; } };

  // ---------- escolha de queda ----------
  function canPick(s) {
    return !!(s && s.st === "champ" && s.ch?.mode === "br" && s.ch.pick && !s.ch.live && !s.spectator && s.me >= 0);
  }
  let pickMode = "drop", pickLeft = null, pickT0 = 0;
  function pickRemaining(c) {
    if (!c.pick) { pickLeft = null; return 0; }
    if (c.pick.left !== pickLeft) { pickLeft = c.pick.left; pickT0 = Date.now(); }
    return Math.max(0, pickLeft - (Date.now() - pickT0));
  }
  const mapPoint = event => { const box = view.map.getBoundingClientRect(); return { x: clamp((event.clientX - box.left) / box.width * 100, 5, 95), y: clamp((event.clientY - box.top) / box.height * 100, 5, 95) }; };
  // zona morta (água, lago, fora do mapa): não dá para cair nem marcar rotação lá
  function deadWarn(p) {
    const el = document.createElement("div");
    el.style.cssText = `position:absolute;left:${p.x}%;top:${p.y}%;transform:translate(-50%,-120%);z-index:40;pointer-events:none;background:rgba(127,29,29,.92);color:#fff;border:1px solid #f87171;border-radius:6px;padding:3px 8px;font-size:11px;font-weight:800;white-space:nowrap`;
    el.textContent = "🚫 " + t_("Zona morta: escolha um lugar no chão");
    view.map.appendChild(el); el.animate([{ opacity: 1 }, { opacity: 1, offset: .7 }, { opacity: 0 }], { duration: 1600, fill: "forwards" }).onfinish = () => el.remove();
  }
  function onMapClick(event) {
    const s = state();
    if (!mode?.startsWith("plan") || !canPick(s)) return;
    const { x, y } = mapPoint(event);
    if (isDead(s.ch.nextMap, { x, y })) return deadWarn({ x, y });
    const mine = s.ch.drops?.[s.me];
    if (pickMode === "drop" && mine) pickMode = "rot"; // a queda só pode ser escolhida uma vez
    if (pickMode === "drop") {
      s.ch.drops = { ...(s.ch.drops || {}), [s.me]: { x, y } }; // resposta imediata; o servidor confirma
      socket.emit("drop", { x: +x.toFixed(1), y: +y.toFixed(1) });
      pickMode = "rot";
    } else {
      const list = s.ch.rots?.[s.me] || [];
      if (list.length >= MAX_ROT) return;
      s.ch.rots = { ...(s.ch.rots || {}), [s.me]: [...list, { x, y }] };
      socket.emit("drop", { x: +x.toFixed(1), y: +y.toFixed(1), kind: "rot" });
    }
    renderPlan(s);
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
    const v = speedOf(s), html = s.host ? `<span>⏩</span>${[4, 6].map(x => `<button type="button" data-speed="${x}" aria-pressed="${x === v}" title="${esc(t_("Velocidade do mapa"))}">${x}x</button>`).join("")}` : `<b>⏩ ${v}x</b>`;
    setHTML(view.speed, "speed", html);
  }
  document.addEventListener("click", e => { const b = e.target.closest?.(".ms-speed [data-speed]"); if (b) socket.emit("speed", +b.dataset.speed); });
  function renderPlan(s) {
    drawSpeed(s);
    const c = s.ch, teams = s.teams || [], drops = c.drops || {}, rots = c.rots || {};
    const pairs = clashes(teams, drops), hot = new Set(pairs.flat().map(t => t.id));
    const picking = canPick(s), left = pickRemaining(c), myDrop = drops[s.me];
    if (!c.pick) pickMode = "drop"; else if (myDrop && pickMode === "drop") pickMode = "rot";
    view.map.classList.toggle("pick", picking);
    view.map.classList.toggle("rot", picking && pickMode === "rot");
    view.ticker.innerHTML = ""; Object.assign(view.world.style, { left: "0%", top: "0%", width: "100%", height: "100%" });
    // fase 1 da safe já aparece na escolha de queda (tracejada)
    view.zone.hidden = !c.nextZone; view.zone.classList.toggle("plan", !!c.nextZone);
    if (c.nextZone) { const dia = zoneDiameter(.1, c.nextZone.d); Object.assign(view.zone.style, { left: (c.nextZone.sx ?? c.nextZone.x) + "%", top: (c.nextZone.sy ?? c.nextZone.y) + "%", width: dia + "%", height: dia + "%" }); }
    drawStores(c.nextStores);
    drawCoins(c.nextCoins, null); drawGround(c.nextLoot, null);
    drawMarks(c.nextBarr, c.nextHearts, null, null, null);
    view.svg.innerHTML = `<defs>${teams.map(t => `<marker id="msArr${t.id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="${color(t.id)}"/></marker>`).join("")}</defs>` +
      teams.filter(t => drops[t.id] && rots[t.id]?.length).map(t => { const path = [drops[t.id], ...rots[t.id]];
        return path.slice(1).map((b, i) => `<line x1="${path[i].x}" y1="${path[i].y}" x2="${b.x}" y2="${b.y}" stroke="${color(t.id)}" stroke-width=".55" stroke-dasharray="1.6 1" marker-end="url(#msArr${t.id})"/>`).join(""); }).join("") +
      teams.filter(t => rots[t.id]?.length).map(t => rots[t.id].map((p, i) => `<circle cx="${p.x}" cy="${p.y}" r="1.6" fill="rgba(0,0,0,.55)" stroke="${color(t.id)}" stroke-width=".5"/><text x="${p.x}" y="${p.y + .75}" font-size="2.1" font-weight="700" text-anchor="middle" fill="#fff">${i + 1}</text>`).join("")).join("");
    setHTML(view.layer, "plan", teams.filter(t => drops[t.id]).map(t => {
      const d = drops[t.id];
      return `<div class="ms-drop${t.id === s.me ? " me" : ""}${hot.has(t.id) ? " clash" : ""}" style="left:${d.x}%;top:${d.y}%;--c:${color(t.id)}"><span class="ring" style="width:${CALL_RADIUS * 2}cqw;height:${CALL_RADIUS * 2}cqw"></span><span class="ball">${logo(t)}</span><span class="nick">${esc(t.name)}</span></div>`;
    }).join(""));
    const chosen = teams.filter(t => drops[t.id]).length;
    const rc = t => (c.rotCount || {})[t.id] ?? rots[t.id]?.length ?? 0, rotated = teams.filter(t => rc(t)).length, ready = c.ready || {}, myRot = rots[s.me] || [];
    setHTML(view.side, "side", `<span class="k">${esc(t_("PRÓXIMA QUEDA"))}</span><span class="v">${esc(MAP_LABEL[c.nextMap] || c.nextMap)}</span>${c.pick ? `<span class="k">${esc(t_("ESCOLHA"))}</span><span class="v pick-clock">${Math.ceil(left / 1000)}s</span>` : ""}<small>📍 ${esc(t_("{0} de {1} times escolheram", chosen, teams.length))}</small><small>🧭 ${esc(t_("{0} de {1} rotações", rotated, teams.length))}</small><small>${esc(t_("Quem não escolher cai em um lugar aleatório."))}</small><small>💰 ${esc(t_("Cair dentro de uma cidade (perto da loja) dá loot melhor e deixa o time mais forte."))}</small><small>🪙 ${esc(t_("Quem pega moeda pega para o time: +2 para cada jogador. Cada abate dá 2 moedas para quem derrubou. Cada um gasta as suas; se ninguém sozinho tem o bastante, o time junta. Reviver custa 4 moedas (6 a partir da 2ª safe) e só dá perto de uma loja (na última safe, só dentro dela)."))}</small><small>${ARSENAL} ${esc(t_("Barracão: abrir custa 8 moedas; o loot deixa o time mais forte."))} 💚 ${esc(t_("Coração: o time fica parado um tempo e levanta todos os derrubados de graça (só até a fase 3)."))}</small>${myDrop ? `<small>${esc(t_("Seu loot"))}: <b>${esc(t_(LOOT_NAMES[lootLevel(c.nextStores, myDrop)]))}</b> · 🪙 ${esc(t_("{0} moedas a até 5% da queda", (c.nextCoins || []).filter(([x, y]) => Math.hypot(x - myDrop.x, y - myDrop.y) <= COIN_REACH).length))}</small>` : ""}`);
    setHTML(view.teams, "teams", `<div class="hd"><span>${esc(t_("Equipes"))}</span><span>${teams.length}</span></div>` + teams.map(t =>
      `<div class="ms-team" style="--c:${color(t.id)}"><div class="top"><span class="lg">${logo(t)}</span><span class="nm">${esc(t.name)}</span>${lootTag(lootLevel(c.nextStores, drops[t.id]))}<span class="ct">${drops[t.id] ? (hot.has(t.id) ? "⚔️" : "📍") : "—"}${rc(t) ? "🧭" + rc(t) : ""}${ready[t.id] ? " ✅" : ""}</span></div></div>`).join(""));
    view.help.hidden = false;
    const me = teams[s.me];
    const tabs = picking ? `<span class="ms-tabs"><button type="button" data-pick="drop" aria-pressed="${pickMode === "drop"}" ${myDrop ? "disabled" : ""}>📍 ${esc(t_("Queda"))}${myDrop ? " ✓" : ""}</button><button type="button" data-pick="rot" aria-pressed="${pickMode === "rot"}">🧭 ${esc(t_("Rotação"))} ${myRot.length}/${MAX_ROT}</button>${myRot.length ? `<button type="button" data-pick="undo">↩ ${esc(t_("Desfazer"))}</button>` : ""}${myDrop ? `<button type="button" data-pick="ready" class="ready" ${ready[s.me] ? "disabled" : ""}>✓ ${esc(t_(ready[s.me] ? "Pronto!" : "Pronto"))}</button>` : ""}</span> ` : "";
    setHTML(view.help, "help", tabs + (picking
      ? (pickMode === "drop"
        ? esc(t_("Clique no mapa para escolher onde {0} cai. Só dá para escolher uma vez.", me?.name || ""))
        : esc(t_("Clique no mapa para marcar os pontos da rotação de {0}, em ordem (até {1}). Depois clique em Pronto.", me?.name || "", MAX_ROT)))
      : c.pick ? esc(t_("Os técnicos estão escolhendo a queda e a rotação."))
      : esc(t_("Quando o líder iniciar a queda, todos têm 30s para escolher onde cair e por onde rotar."))) +
      (pairs.length ? ` <span class="warn">⚔️ ${esc(t_("Quebra de call"))}: ${pairs.map(([a, b]) => esc(a.name) + " x " + esc(b.name)).join(" · ")}</span>` : ""));
  }

  // mesmo cálculo do servidor: quanto mais perto da loja da cidade, melhor o loot
  const LOOT_RINGS = [3, 5, 7, 9.5, 12.5]; // mesma conta do servidor
  const LOOT_NAMES = ["Nenhum", "Muito baixo", "Baixo", "Médio", "Alto", "Muito alto"];
  const lootLevel = (stores, p) => { if (!p) return 0; const d = Math.min(Infinity, ...(stores || []).map(([x, y]) => Math.hypot(x - p.x, y - p.y))); const i = LOOT_RINGS.findIndex(r => d <= r); return i < 0 ? 0 : LOOT_RINGS.length - i; };
  // nível de loot do time agora: o da queda e o que ele foi pegando no caminho (live.lootUps = [lance, time, nível])
  const lootNow = (live, id, due) => (live.lootUps || []).reduce((lv, [i, t, l]) => t === id && i <= due && l > lv ? l : lv, live.loot?.[id] || 0);
  // etiqueta do nível de loot (1 a 10); a cor esquenta a cada 2 níveis
  const lootTag = lv => lv ? `<span class="loot l${Math.min(5, Math.ceil(lv / 2))}${lv >= 9 ? " max" : ""}" title="${esc(t_("Loot"))}: ${esc(t_("nível {0} de {1}", lv, 10))}">💰${lv}</span>` : "";
  function drawStores(list) {
    const key = JSON.stringify(list || []);
    if (view.stores.dataset.key === key) return;
    view.stores.dataset.key = key;
    view.stores.innerHTML = (list || []).map(([x, y], i) => `<span class="ms-store" data-i="${i}" style="left:${x}%;top:${y}%" title="${esc(t_("Loja"))}">🛒</span>`).join("");
  }

  // Durante um revive o ajudante vai até a loja, e quem foi revivido nasce lá e volta pro time.
  function storeOverrides(live, t) {
    const out = new Map(), hot = new Set();
    live.ev.forEach((e, i) => {
      if (e.t !== "revive" || !e.store) return;
      const at = i + 1, dist = t - at;
      const wHelp = clamp(1 - Math.abs(dist) / 1.8, 0, 1);
      if (wHelp > 0) { out.set(e.team + "|" + e.helper, { ...e.store, w: smooth(wHelp), dx: -1.4 }); hot.add(e.store.x + "," + e.store.y); }
      if (dist >= 0 && dist < 1.8) out.set(e.team + "|" + e.player, { ...e.store, w: smooth(1 - dist / 1.8), dx: 1.4 });
    });
    return { out, hot };
  }
  const smooth = k => k * k * (3 - 2 * k);

  // ---------- partida ao vivo ----------
  function simulate(s, live, due, tNow = due) {
    const teams = s.teams || [], players = new Map(), callTeams = new Set();
    for (const t of teams) for (const p of starters(t)) players.set(t.id + "|" + p.n, { team: t.id, n: p.n, hp: MAX_HP, st: "alive", hit: -99, healing: false, kills: 0, kits: 0, kit: 0 });
    const P = (team, n) => players.get(team + "|" + n);
    // cura só com kit achado no chão: depois de HEAL_WAIT eventos sem dano, quem tem kit usa e recupera a vida aos poucos
    const heal = (i, rate) => { for (const p of players.values()) {
      p.healing = false;
      if (p.st !== "alive" || p.hp >= MAX_HP || i - p.hit < HEAL_WAIT) continue;
      if (!p.kit && p.kits) { p.kits--; p.kit = KIT_HP; }
      if (!p.kit) continue;
      const add = Math.min(p.kit, rate, MAX_HP - p.hp); p.hp += add; p.kit -= add; p.healing = add > 0;
    } };
    // gás: quem está fora da safe vai perdendo vida aos poucos (mesma posição e mesma safe do servidor) e não cura enquanto isso
    const gas = (i, frac) => {
      if (frac <= 0) return;
      const zp = Math.max(0, i / Math.max(1, teams.length * 5)), dmg = GAS_DMG[safePhase(zp) - 1];
      if (!dmg || !live.zone) return;
      const zc = zoneAt(live.zone, zp), r = zoneDiameter(zp, live.zone.d || 86) / 2 + 1;
      teams.forEach((t, idx) => {
        const h = heartHold(live, t.id, i), at = h?.on ? h : teamSpot(t, idx, live, i, teams.length);
        if (Math.hypot(at.x - zc.x, at.y - zc.y) <= r) return;
        for (const p of starters(t)) { const v = P(t.id, p.n); if (v && v.st === "alive") { v.hp = Math.max(10, v.hp - dmg * frac); v.hit = i; v.gas = true; } }
      });
    };
    const findKits = i => { for (const p of players.values()) if (p.st === "alive" && p.kits < KIT_MAX && seed(s.code, live.n, i, p.team, p.n, "kit") % 100 < KIT_CHANCE) p.kits++; };
    for (let i = 0; i < due; i++) {
      findKits(i);
      gas(i, 1);
      heal(i, HEAL_RATE);
      const e = live.ev[i], r = seed(s.code, live.n, i);
      if (e.t === "z") { const v = P(e.vt, e.vp); if (v) { v.hp = 0; v.st = "down"; v.hit = i; } }
      if (e.t === "k") {
        const v = P(e.vt, e.vp); if (v) { v.hp = 0; v.st = "down"; v.hit = i; }
        const k = P(e.kt, e.kp); if (k) k.kills++; // toda derrubada por tiro é abate de quem atirou (revivido depois não tira, como no FF)
        if (k && k.st === "alive") { k.hp = Math.max(1, k.hp - (12 + r % 70)); k.hit = i; }
      } else if (e.t === "revive") {
        const p = P(e.team, e.player); if (p) { p.st = "alive"; p.hp = 50 + r % 60; p.hit = i; }
      } else if (e.t === "hr") {
        (e.players || []).forEach((n, j) => { const p = P(e.team, n); if (p) { p.st = "alive"; p.hp = 60 + (r + j * 37) % 60; p.hit = i; } });
      } else if (e.t === "out") {
        for (const p of players.values()) if (p.team === e.team) { p.st = "dead"; p.hp = 0; }
      } else if (e.t === "call") e.teams.forEach(id => callTeams.add(id));
    }
    for (const p of players.values()) p.gas = false;
    if (due < live.ev.length) gas(due, clamp(tNow - due, 0, 1)); // o gás vai tirando vida entre um evento e outro
    if (due < live.ev.length) heal(due, Math.round(HEAL_RATE * clamp(tNow - due, 0, 1))); // cura contínua entre um evento e outro (só com kit)
    for (const p of players.values()) p.hp = Math.round(p.hp);
    return { players, callTeams };
  }

  // Mesma conta do servidor (posAt): o time anda pelo caminho conforme os eventos da queda,
  // assim quem briga no servidor está perto no mapa também.
  let TERRAIN = null; fetch("/maps/terrain.json?v=1").then(r => r.json()).then(j => { TERRAIN = j; for (const k in terrainNear) delete terrainNear[k]; }).catch(() => {});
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
  const LOOT_PHASE = .08, TRAVEL_END = .55, BARR_COST = 8;
  // igual ao servidor: depois da rotação o time fica do lado dele, só entra o bastante para ficar dentro da safe
  const SAFE_SPOT = { misto: .55, adiantado: .45, atrasado: .8, agressivo: .35 };
  function safeSpot(z, p, from, sty) {
    const c = zoneAt(z, p), m = zoneDiameter(p, z.d || 86) / 2 * (SAFE_SPOT[sty] ?? .55) * (p > .75 ? Math.max(.5, 1 - (p - .75) / .2 * .5) : 1), vx = from.x - c.x, vy = from.y - c.y, d = Math.hypot(vx, vy);
    return d <= m ? { x: from.x, y: from.y } : { x: c.x + vx / d * m, y: c.y + vy / d * m };
  }
  const STYLE_GO = { misto: [.08, .55], adiantado: [.04, .42], atrasado: [.15, .65], agressivo: [.05, .48] };
  // lances em que o time ficou parado trocando tiro até agora (o servidor manda os intervalos)
  const holdAt = (live, team, tNow) => (live.holds || []).reduce((n, h) => h[2] === team ? n + clamp(tNow - h[0], 0, h[1] - h[0]) : n, 0);
  function teamSpot(t, idx, live, tNow, total) {
    const d = live.drops?.[t.id] || { x: 50, y: 50 }, z = live.zone || { x: 50, y: 50 }, o = live.rots?.[t.id];
    const [ga, gb] = STYLE_GO[t.sty] || [LOOT_PHASE, TRAVEL_END]; // estilo de jogo: quando sai e quando chega (igual ao servidor)
    const go = clamp(((tNow - holdAt(live, t.id, tNow)) / Math.max(1, total * 5) - ga) / (gb - ga), 0, 1); // parado enquanto troca tiro (igual ao servidor)
    const rs = Array.isArray(o) ? o : o ? [o] : [], zp = Math.max(0, tNow / Math.max(1, total * 5));
    const cut = (live.rotCuts || []).find(u => u[1] === t.id && u[0] <= tNow); // a safe foi para o outro lado: largou a rotação ali e vai direto (igual ao servidor)
    const path = cut ? [{ x: cut[2], y: cut[3] }, safeSpot(z, zp, { x: cut[2], y: cut[3] }, t.sty)] : [d, ...rs, safeSpot(z, zp, rs.length ? rs[rs.length - 1] : d, t.sty)]; // queda -> pontos da rotação -> lugar na safe (igual ao servidor)
    const p = cut ? (cut[4] >= 1 ? 1 : clamp((go - cut[4]) / (1 - cut[4]), 0, 1)) : go * (path.length - 1), i = Math.min(path.length - 2, Math.floor(p)), k = p - i;
    const ang = (idx / Math.max(1, total)) * Math.PI * 2, off = (t.sty === "atrasado" ? 1.5 : t.sty === "agressivo" ? .5 : 1) * go; // atrasado fica mais na borda // na safe cada time fica num cantinho
    return { x: path[i].x + (path[i + 1].x - path[i].x) * k + Math.cos(ang) * off, y: path[i].y + (path[i + 1].y - path[i].y) * k + Math.sin(ang) * off };
  }
  // Coração: do "hs" até o "hr" (ou até o time cair) o time fica parado nele, igual ao servidor.
  function heartHold(live, team, tNow) {
    let best = null;
    live.ev.forEach((e, i) => {
      if (e.t !== "hs" || e.team !== team || i + 1 > tNow + 1.5) return;
      const j = live.ev.findIndex((x, k) => k > i && x.team === team && (x.t === "hr" || x.t === "out"));
      const w = smooth(clamp((tNow - i) / 1.5, 0, 1)) * (j < 0 ? 1 : smooth(clamp(1 - (tNow - (j + 1)) / 1.5, 0, 1)));
      const h = live.hearts?.[e.h];
      if (h && w > 0) best = { x: h[0], y: h[1], w, on: j < 0 || tNow < j + 1 };
    });
    return best;
  }
  // igual ao SAFE_DIA do servidor: 7 safes. 1 parada (d1), 2 a 5 fecham até 12, a 6 fecha até 6 e a 7 anda (móvel) com 6
  const zoneDiameter = (p, d1 = 86) => p < .2 ? d1 : p < 1 ? d1 - (d1 - 12) * (p - .2) / .8 : p < 1.2 ? 12 - 6 * (p - 1) / .2 : 6;
  const safePhase = p => p < 1 ? Math.floor(Math.max(0, p) * 5) + 1 : p < 1.2 ? 6 : 7;
  const phaseEnd = ph => ph <= 5 ? ph / 5 : ph === 6 ? 1.2 : 1.6; // p em que a fase acaba (a 7 para de andar em 1,6)
  // centro da safe agora: ela anda de (sx, sy) até (x, y) enquanto fecha (igual ao zoneAt do servidor)
  const zoneAt = (z, p) => {
    if (p > 1.2) { const m = Math.min(1, (p - 1.2) / .4), mx = z.mx ?? z.x, my = z.my ?? z.y; return { x: z.x + (mx - z.x) * m, y: z.y + (my - z.y) * m }; } // safe 7 andando
    const k = clamp((p - .2) / .8, 0, 1), sx = z.sx ?? z.x, sy = z.sy ?? z.y; return { x: sx + (z.x - sx) * k, y: sy + (z.y - sy) * k };
  };
  // Formação no mapa: o time anda virado para a safe; rushs na frente, bomba no meio e sniper atrás.
  // Cada um balança um pouco no lugar, mas o time fica junto.
  const mapRole = p => { const r = String(p.role || "").toUpperCase(); return r === "BOMBER" ? "B" : r === "SNIPER" || r === "SUPPORT" ? "S" : "R"; };
  function teamDir(spot, zc, s, live, t, elapsed, idx, tNow, total) {
    const h = seed(s.code, live.n, t.id), a = (h % 360) * Math.PI / 180 + Math.sin(elapsed / 15000 + h) * .5;
    let fx = Math.cos(a), fy = Math.sin(a);
    const dx = zc.x - spot.x, dy = zc.y - spot.y, d = Math.hypot(dx, dy), k = clamp((d - 1) / 4, 0, 1);
    if (d > 0) { fx += (dx / d - fx) * k; fy += (dy / d - fy) * k; }
    // andando (rotação para outra cidade): vira para onde o time está indo, rush abrindo caminho
    const p0 = teamSpot(t, idx, live, tNow, total), p1 = teamSpot(t, idx, live, tNow + .8, total), mx = p1.x - p0.x, my = p1.y - p0.y, md = Math.hypot(mx, my), km = clamp((md - .2) / .8, 0, 1);
    if (md > 0) { fx += (mx / md - fx) * km; fy += (my / md - fy) * km; }
    const n = Math.hypot(fx, fy) || 1; return { x: fx / n, y: fy / n };
  }
  let formScale = 1; // a formação do time encolhe quando a safe fica pequena (o time fica junto)
  function playerSpot(spot, dir, live, s, t, p, list, elapsed) {
    const g = mapRole(p), same = list.filter(q => mapRole(q) === g), k = same.indexOf(p), n = same.length;
    const depth = (g === "R" ? 1.5 : g === "B" ? 0 : -1.6) * formScale, side = ((k - (n - 1) / 2) * 1.5 + (g === "B" && n === 1 ? .4 : 0)) * formScale;
    const h = seed(s.code, live.n, t.id, p.n), wob = .3;
    const wx = Math.sin(elapsed / (2600 + h % 1500) + h) * wob, wy = Math.cos(elapsed / (3100 + h % 1700) + h) * wob;
    return { x: spot.x + dir.x * depth - dir.y * side + wx, y: spot.y + (dir.y * depth + dir.x * side) * .9 + wy };
  }

  // End game: com a safe pequena todo mundo vai pro mesmo lugar e os bonecos ficam um em cima do outro.
  // Empurra quem está perto demais (o boneco tem tamanho fixo na tela, então a distância mínima
  // no mapa depende do zoom) e segura dentro da safe quem já estava dentro.
  // Times inimigos não passam um por cima do outro: se dois times chegam perto sem estar trocando tiro,
  // os dois se afastam juntos (o time inteiro anda, a formação não quebra). Quem está brigando pode chegar perto.
  function keepApart(list, fight, dia, zc, zp, eng) {
    const teamOf = k => k.slice(0, k.indexOf("|")), groups = new Map(), fighting = new Set();
    for (const w of list) if (w.live) { const t = teamOf(w.key); if (!groups.has(t)) groups.set(t, []); groups.get(t).push(w); }
    for (const [k, h] of fight) if (h?.v && h.w > .05) { const a = teamOf(k), b = teamOf(h.v); fighting.add(a + ">" + b); fighting.add(b + ">" + a); }
    for (const p of eng || []) fighting.add(p); // trocando tiro agora: podem ficar perto
    // no fim (safe fechando) os times têm que ficar juntos na safe pequena: a distância mínima vai diminuindo
    const late = clamp((zp - .7) / .2, 0, 1), ids = [...groups.keys()], room = clamp(.75 * Math.sqrt(Math.PI * (dia / 2) ** 2 / Math.max(1, ids.length)), 2.4, 5), MIN = Math.max(3.2, Math.min(5, dia * .3)) * (1 - late) + room * late; // no fim: a safe pequena dividida entre os times vivos (cada um com seu pedaço) // no fim: cada time no seu cantinho, mas todos dentro da safe pequena
    const r = dia / 2, inside = new Map(list.map(w => [w, Math.hypot(w.x - zc.x, w.y - zc.y) < r]));
    const ctr = t => { const g = groups.get(t); return { x: g.reduce((n, w) => n + w.x, 0) / g.length, y: g.reduce((n, w) => n + w.y, 0) / g.length }; };
    for (let it = 0; it < 6; it++) {
      let moved = false;
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
        const m = fighting.has(ids[i] + ">" + ids[j]) ? MIN * .75 : MIN; // trocando tiro: podem ficar mais perto, mas um não entra no outro
        const A = ctr(ids[i]), B = ctr(ids[j]); let dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy);
        if (d >= m) continue;
        if (d < 1e-3) { const g = (i * 7 + j * 13) % 360 * Math.PI / 180; dx = Math.cos(g); dy = Math.sin(g); d = 1; } else { dx /= d; dy /= d; }
        const push = (m - d) / 2;
        groups.get(ids[i]).forEach(w => { w.x -= dx * push; w.y -= dy * push; });
        groups.get(ids[j]).forEach(w => { w.x += dx * push; w.y += dy * push; });
        moved = true;
      }
      if (!moved) break;
    }
    // e jogador por jogador: de times diferentes (sem estar brigando) ninguém fica em cima do outro
    const live = list.filter(w => w.live), P = 1.8 * (1 - late) + .6 * late;
    for (let it = 0; it < 4; it++) for (let a = 0; a < live.length; a++) for (let b = a + 1; b < live.length; b++) {
      const A = live[a], B = live[b], ta = teamOf(A.key), tb = teamOf(B.key);
      if (ta === tb) continue;
      let dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy); if (d >= P) continue;
      if (d < 1e-3) { dx = 1; dy = 0; d = 1; } else { dx /= d; dy /= d; }
      const push = (P - d) / 2; groups.get(ta).forEach(w => { w.x -= dx * push; w.y -= dy * push; }); groups.get(tb).forEach(w => { w.x += dx * push; w.y += dy * push; }); // o time anda junto
    }
    // quem estava dentro da safe continua dentro (o afastamento não joga ninguém para o gás)
    for (const w of live) { if (!inside.get(w)) continue; const ox = w.x - zc.x, oy = w.y - zc.y, d = Math.hypot(ox, oy), m = Math.max(.5, r - .8); if (d > m) { w.x = zc.x + ox / d * m; w.y = zc.y + oy / d * m; } }
  }
  function spreadOut(list, zc, dia, zp, worldPx) {
    const alive = list.filter(w => w.live);
    // só no fim (safe 60% fechada em diante), e vai ligando aos poucos para ninguém dar pulo
    const ramp = clamp((zp - .6) / .25, 0, 1);
    if (alive.length < 2 || !worldPx || !ramp) return;
    const fit = Math.min(1, dia * .16 / (40 / worldPx * 100)); // na safe pequena o espaço entre os nomes encolhe junto (senão todo mundo vai parar na borda)
    const nx = 40 / worldPx * 100 * ramp * fit, ny = 34 / worldPx * 100 * ramp * fit, r = dia / 2;
    const inside = alive.map(w => zp >= .4 && Math.hypot(w.x - zc.x, w.y - zc.y) < r), team = new Map();
    for (const w of alive) { const k = w.key.slice(0, w.key.indexOf("|")); if (!team.has(k)) team.set(k, []); team.get(k).push(w); }
    for (let it = 0; it < 10; it++) {
      let moved = false;
      for (let a = 0; a < alive.length; a++) for (let b = a + 1; b < alive.length; b++) {
        const A = alive[a], B = alive[b], ta = A.key.slice(0, A.key.indexOf("|")), tb = B.key.slice(0, B.key.indexOf("|"));
        if (ta === tb) continue; // do mesmo time quem cuida é a formação
        let dx = (B.x - A.x) / nx, dy = (B.y - A.y) / ny, d = Math.hypot(dx, dy);
        if (d >= 1) continue;
        let ux = dx / d, uy = dy / d;
        if (d < 1e-4) { const g = (a * 7 + b * 13) % 360 * Math.PI / 180; ux = Math.cos(g); uy = Math.sin(g); } // mesmo ponto: sai por um lado fixo
        const push = (1 - d) / 2;
        team.get(ta).forEach(w => { w.x -= ux * push * nx; w.y -= uy * push * ny; }); team.get(tb).forEach(w => { w.x += ux * push * nx; w.y += uy * push * ny; }); moved = true; // o time anda junto
      }
      alive.forEach((w, i) => {
        if (!inside[i]) return;
        const ox = w.x - zc.x, oy = w.y - zc.y, d = Math.hypot(ox, oy), m = Math.max(.5, r - 1);
        if (d > m) { w.x = zc.x + ox / d * m; w.y = zc.y + oy / d * m; }
      });
      if (!moved) break;
    }
  }

  // Kill feed ligado ao mapa: passar o mouse ou clicar numa linha do feed destaca os jogadores no mapa.
  let focus = null;
  // Seguir um time: clique no time da lista; a câmera acompanha os vivos dele (clique de novo para parar).
  let follow = null;
  document.addEventListener("click", e => {
    if (e.target.closest?.("[data-unfollow]")) { follow = null; return; }
    const row = e.target.closest?.(".ms-team[data-follow]"); if (!row) return;
    const id = +row.dataset.follow; follow = follow === id ? null : id;
  });
  const focusEvent = (i, ms) => { focus = { i: +i, until: Date.now() + ms }; };
  document.addEventListener("mouseover", e => { const p = e.target.closest?.("#fd [data-ev]"); if (p) focusEvent(p.dataset.ev, 2500); });
  document.addEventListener("click", e => {
    const p = e.target.closest?.("#fd [data-ev]"); if (!p) return;
    focusEvent(p.dataset.ev, 5000);
    if (section && !section.hidden) section.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });

  // Relógio dos lances: live.w dá o peso de cada lance (end game mais lento). Converte ms reais <-> lances.
  const evClock = (live, el) => { const w = live.w, u = el / live.ms; if (!w) return u; let a = 0; for (let i = 0; i < w.length; i++) { if (u < a + w[i]) return i + (u - a) / w[i]; a += w[i]; } return w.length + (u - a); };
  const evReal = (live, t) => { const w = live.w; if (!w) return t * live.ms; let a = 0, i = 0; for (; i < w.length && i + 1 <= t; i++) a += w[i]; return (a + (t - i) * (w[i] || 1)) * live.ms; };
  window.ffwsEvClock = evClock;
  function renderLive(s, live) {
    drawSpeed(s);
    const total = evReal(live, live.ev.length), elapsed = clamp(Date.now() - live.start, 0, total), tN = evClock(live, elapsed);
    const due = Math.min(live.ev.length, Math.floor(tN));
    const progress = live.ev.length ? tN / live.ev.length : 1, ended = due >= live.ev.length;
    const { players, callTeams } = simulate(s, live, due, tN);
    const teams = s.teams || [], z = live.zone || { x: 50, y: 50 };
    view.map.classList.remove("pick");
    view.help.hidden = true;

    // safe
    view.zone.hidden = false; view.zone.classList.remove("plan");
    const zp = Math.max(0, tN / Math.max(1, teams.length * 5)), dia = zoneDiameter(zp, z.d); // mesma conta do servidor
    const zc = zoneAt(z, zp);
    formScale = clamp(dia / 30, .4, 1) * .8;
    Object.assign(view.zone.style, { left: zc.x + "%", top: zc.y + "%", width: dia + "%", height: dia + "%" }); // % do mundo (quadrado)

    // lojas e revive na loja
    drawStores(live.stores);
    drawGround(live.ground, new Set((live.lootPicks || []).filter(([i]) => i <= due).map(([, , k]) => k)));
    const coinTeam = follow ?? (s.me >= 0 && !s.spectator ? s.me : null); // cada moeda serve para todos os times: some só para quem já pegou
    drawCoins(live.coins, new Set((live.pickups || []).filter(([i, t]) => i <= due && t === coinTeam).map(([, , k]) => k)), new Set((live.pickups || []).filter(([i]) => i <= due && i > tN - 1.2).map(([, , k]) => k)));
    const { out: atStore, hot } = storeOverrides(live, tN);
    view.stores.querySelectorAll(".ms-store").forEach((el, i) => { const st = live.stores[i]; el.classList.toggle("hot", hot.has(st[0] + "," + st[1])); });

    // jogadores no mapa
    const tNow = tN, pos = new Map(), holds = new Map(), spots = new Map(teams.map((t, idx) => {
      const sp = teamSpot(t, idx, live, tNow, teams.length), h = heartHold(live, t.id, tNow);
      if (!h) return [t.id, sp];
      if (h.on) holds.set(t.id, h);
      return [t.id, { x: sp.x + (h.x - sp.x) * h.w, y: sp.y + (h.y - sp.y) * h.w }];
    }));
    drawMarks(live.barr, live.hearts, new Set((live.barrPicks || []).filter(([i]) => i <= due).map(([, , k]) => k)),
      new Set(live.ev.slice(0, due).filter(e => e.t === "hs").map(e => e.h)), new Set([...holds.values()].map(h => h.x + "," + h.y)), zp >= .4);
    // Na hora do tiro, quem atira vai até perto da vítima (o jogador, não o centro do time) e a vítima vira um pouco para ele:
    // assim a linha do tiro fica curta e ninguém morre "do outro lado do mapa".
    const fight = new Map();
    for (let i = Math.max(0, Math.floor(tNow) - 2); i < Math.min(live.ev.length, Math.floor(tNow) + 3); i++) {
      const e = live.ev[i]; if (e.t !== "k") continue;
      const w = clamp(1 - Math.abs(tNow - (i + 1)) / 1.6, 0, 1), k = e.kt + "|" + e.kp;
      if (w > 0 && !(fight.get(k)?.w > w)) fight.set(k, { v: e.vt + "|" + e.vp, w: smooth(w) });
    }
    const want0 = [], w0spot = new Map();
    teams.forEach(t => {
      const spot = spots.get(t.id), list = starters(t), dir = teamDir(spot, zc, s, live, t, elapsed, teams.indexOf(t), tNow, teams.length);
      list.forEach(p => {
        const key = t.id + "|" + p.n;
        let own = playerSpot(spot, dir, live, s, t, p, list, elapsed);
        const hs = houseNear(live.map || "bermuda", own, 2); if (hs) { const k = .55 * clamp(1 - hs.d / 2.5, 0, 1); own = { x: own.x + (hs.x - own.x) * k, y: own.y + (hs.y - own.y) * k }; }
        if (!isDead(live.map || "bermuda", spot)) own = onLand(live.map || "bermuda", own); // time no chão: ninguém fica parado na água (atravessando, pode)
        w0spot.set(key, spot);
        const go = atStore.get(key);
        if (go) own = { x: own.x + (go.x + go.dx - own.x) * go.w, y: own.y + (go.y - own.y) * go.w };
        want0.push({ key, x: own.x, y: own.y, live: players.get(key)?.st !== "dead" });
      });
    });
    const base = new Map(want0.map(w => [w.key, { x: w.x, y: w.y }]));
    const lateF = clamp((zp - .6) / .2, 0, 1); // no fim ninguém se joga em cima: cada time atira de onde está
    for (const w of want0) {
      const hit = fight.get(w.key), v = hit && base.get(hit.v); if (!v) continue;
      const dx = w.x - v.x, dy = w.y - v.y, d = Math.hypot(dx, dy) || 1, near = Math.min(d, 2.2 + 2.8 * lateF); // começo: para a ~2% da vítima; fim: a ~5%
      const tx = v.x + dx / d * near, ty = v.y + dy / d * near, k = hit.w * (.85 - .6 * lateF);
      w.x += (tx - w.x) * k; w.y += (ty - w.y) * k;
      const vw = want0.find(o => o.key === hit.v); if (vw) { vw.x += (w.x - vw.x) * hit.w * .15 * (1 - lateF); vw.y += (w.y - vw.y) * hit.w * .15 * (1 - lateF); }
    }
    keepApart(want0, fight, dia, zc, zp, (live.engPairs || []).filter(e => e[0] <= tNow && tNow <= e[1] + .5).flatMap(e => [e[2] + ">" + e[3], e[3] + ">" + e[2]]));
    spreadOut(want0, zc, dia, zp, view.map.clientWidth * (view.cam?.zs || 1));
    const placed = new Map(want0.map(w => [w.key, w]));
    teams.forEach(t => {
      starters(t).forEach(p => {
        const key = t.id + "|" + p.n, st = players.get(key), own = placed.get(key);
        const sp0 = w0spot.get(key), { x, y } = sp0 && isDead(live.map || "bermuda", sp0) ? { x: clamp(own.x, 2, 98), y: clamp(own.y, 2, 98) } : onLand(live.map || "bermuda", { x: clamp(own.x, 2, 98), y: clamp(own.y, 2, 98) }); // depois de afastar/brigar: no chão, a não ser que o time esteja atravessando
        pos.set(key, { x, y });
        let el = dots.get(key);
        if (!el) {
          el = document.createElement("div");
          el.className = "ms-p";
          el.style.setProperty("--c", color(t.id));
          el.innerHTML = `<span class="ball">${logo(t)}</span><span class="nick">${esc(p.n)}</span><span class="hp"><i></i></span>`;
          el.style.left = x + "%"; el.style.top = y + "%";
          view.layer.append(el); dots.set(key, el);
        }
        el.style.left = x + "%"; el.style.top = y + "%";
        el.classList.toggle("down", st?.st === "down");
        el.classList.toggle("dead", st?.st === "dead");
        el.classList.toggle("heal", !!st?.healing);
        const bar = el.querySelector(".hp i");
        bar.style.width = (st ? st.hp / MAX_HP * 100 : 0) + "%";
        bar.style.background = hpColor(st?.hp ?? 0);
      });
    });

    // zoom na safe quando ela fecha, mas sem cortar quem ainda está vivo fora da safe; sem mostrar borda fora do mapa.
    // O zoom muda o tamanho do mundo (não usa transform: scale), assim o mapa usa a imagem original e fica nítido.
    let x0 = zc.x - dia / 2, x1 = zc.x + dia / 2, y0 = zc.y - dia / 2, y1 = zc.y + dia / 2;
    const mg = 5 - 2.5 * clamp((zp - .7) / .2, 0, 1); // margem em volta de quem está vivo: menor no fim (mais zoom)
    for (const [key, p] of pos) if (players.get(key)?.st !== "dead") { x0 = Math.min(x0, p.x - mg); x1 = Math.max(x1, p.x + mg); y0 = Math.min(y0, p.y - mg); y1 = Math.max(y1, p.y + mg); }
    let want = clamp(Math.min(86 / dia, 94 / Math.max(x1 - x0, y1 - y0)), 1, 5.5), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2; // na última safe chega mais perto (com muito time vivo fica mais legível)
    const fol = follow == null || ended ? [] : [...pos].filter(([k]) => k.startsWith(follow + "|") && players.get(k)?.st !== "dead").map(([, p]) => p);
    if (fol.length) { // seguindo um time: centraliza nele, com zoom
      const xs = fol.map(p => p.x), ys = fol.map(p => p.y);
      want = clamp(70 / Math.max(26, Math.max(...xs) - Math.min(...xs) + 10, Math.max(...ys) - Math.min(...ys) + 10), 1, 2.4);
      cx = (Math.min(...xs) + Math.max(...xs)) / 2; cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    }
    const cam = view.cam = view.cam && !ended ? view.cam : { zs: want, cx, cy }, ease = .12;
    cam.zs += (want - cam.zs) * ease; cam.cx += (cx - cam.cx) * ease; cam.cy += (cy - cam.cy) * ease;
    const zs = cam.zs, zx = clamp(50 - cam.cx * zs, 100 - 100 * zs, 0), zy = clamp(50 - cam.cy * zs, 100 - 100 * zs, 0);
    Object.assign(view.world.style, { left: zx + "%", top: zy + "%", width: zs * 100 + "%", height: zs * 100 + "%" });

    // destaque: evento escolhido no feed ou, sem escolha, o último abate
    const fe = focus && focus.until > Date.now() ? live.ev[focus.i] : null;
    let lastK = null; for (let i = due - 1; i >= 0 && i >= due - 2; i--) if (live.ev[i].t === "k") { lastK = live.ev[i]; break; }
    const hl = fe || lastK, hlKeys = new Map();
    if (hl?.t === "k") { hlKeys.set(hl.kt + "|" + hl.kp, "killer"); hlKeys.set(hl.vt + "|" + hl.vp, "victim"); }
    else if (hl?.t === "revive") { hlKeys.set(hl.team + "|" + hl.helper, "killer"); hlKeys.set(hl.team + "|" + hl.player, "victim"); }
    for (const [key, el] of dots) { el.classList.toggle("fol", follow != null && key.startsWith(follow + "|")); const k = hlKeys.get(key); el.classList.toggle("fk", k === "killer"); el.classList.toggle("fv", k === "victim"); el.classList.toggle("picked", !!fe && !!k); }
    // tiros recentes
    const shots = [];
    // borda da próxima safe (para todo mundo) enquanto a safe fecha: onde ela vai estar no fim desta fase
    if (!ended && zp >= .2 && zp < 1.6) { const np = phaseEnd(safePhase(zp)), nc = zoneAt(z, np), nd = zoneDiameter(np, z.d); shots.push(`<circle cx="${nc.x}" cy="${nc.y}" r="${nd / 2}" fill="none" stroke="#fff" stroke-width=".4" opacity=".9"/>`); }
    if (fe?.t === "k") { const a = pos.get(fe.kt + "|" + fe.kp), b = pos.get(fe.vt + "|" + fe.vp); if (a && b) shots.push(`<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#fde047" stroke-width=".9"/>`); }
    for (let i = Math.max(0, due - 3); i < due; i++) {
      const e = live.ev[i];
      if (e.t !== "k") continue;
      const a = pos.get(e.kt + "|" + e.kp), b = pos.get(e.vt + "|" + e.vp);
      if (a && b) shots.push(`<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${color(e.kt)}" stroke-width=".45" stroke-dasharray="1.2 .8" opacity="${.35 + .25 * (i - due + 3)}"/>`);
    }
    // meu time: pontos da rotação do meio da queda, safe do rádio e botões
    const ph = Math.min(4, Math.floor(zp * 5)), myOut = live.ev.slice(0, due).some(e => e.t === "out" && e.team === s.me);
    const meOn = s.me >= 0 && !s.spectator && !ended && !myOut && teams.some(t => t.id === s.me);
    if (meOn) {
      const sp = spots.get(s.me);
      const radioN = (live.radioPicks || []).filter(r => r[1] === s.me).length, radioNow = radioN >= RADIO_MAX, radioP = r => phaseEnd(Math.min(7, safePhase(r[0] / Math.max(1, teams.length * 5)) + 1)), radio = ended ? null : (live.radioPicks || []).filter(r => r[1] === s.me && r[0] <= due && zp < radioP(r)).pop(); // o rádio mostra onde a safe vai estar no fim da fase seguinte; some quando ela chega lá
      if (radio) { const np = radioP(radio), nc = zoneAt(z, np), nd = zoneDiameter(np, z.d); shots.push(`<circle cx="${nc.x}" cy="${nc.y}" r="${nd / 2}" fill="none" stroke="#fde047" stroke-width=".5" stroke-dasharray="1.6 1"/>`); }
      const coins = coinsAt(live, s.me, due).total;
      const msg = liveMsg && liveMsg.until > Date.now() ? liveMsg.text : "";
      view.help.hidden = false;
      setHTML(view.help, "help", `<span class="ms-tabs">` +
        `<button type="button" data-live="radio" ${radioNow || coins < RADIO_COST ? "disabled" : ""} title="${esc(t_("Mostra a safe seguinte só para o seu time e deixa ele 20% mais forte até o fim da queda (até 2 por queda, soma)"))}">📻 ${esc(t_("Rádio"))} (${RADIO_COST}🪙)${radioN ? " " + radioN + "/" + RADIO_MAX : ""}</button>` +
        `</span> ${msg ? esc(t_(msg)) : ""}`);
    }
    view.svg.innerHTML = shots.join("");

    // ticker no mapa
    const recent = [], me = s.me >= 0 && !s.spectator ? s.me : null;
    // killfeed: logo + nome na cor do time, arma no meio; seu time em destaque (dourado quando é bom, vermelho quando você perde alguém)
    const tl = id => `<span class="lg">${logo(teams[id])}</span>`, who = (n, id) => `<b style="--tc:${color(id)}">${esc(n)}</b>`;
    const row = (html, good, bad, base = "") => recent.push(`<div class="kf${base ? " " + base : ""}${good ? " mine" : bad ? " mine lost" : ""}">${good ? '<i class="tag">' + esc(t_("SEU TIME")) + "</i>" : bad ? '<i class="tag">' + esc(t_("SEU TIME")) + "</i>" : ""}${html}</div>`);
    const isMe = id => me != null && id === me;
    for (let i = due - 1; i >= 0 && recent.length < 4; i--) {
      const e = live.ev[i];
      if (e.t === "k") row(`${tl(e.kt)}${who(e.kp, e.kt)}<span class="wp">${e.weapon ? esc(e.weapon) : "🔫"}</span>${who(e.vp, e.vt)}${tl(e.vt)}`, isMe(e.kt), isMe(e.vt));
      else if (e.t === "z") row(`<span class="ic">🌀</span>${tl(e.vt)}${who(e.vp, e.vt)}<small>${esc(t_("caiu para a safe"))}</small>`, false, isMe(e.vt));
      else if (e.t === "call") row(`<span class="ic">⚔️</span><small>${esc(t_("Quebra de call"))}</small>${e.teams.map(id => tl(id) + who(teams[id]?.name || "", id)).join('<small>x</small>')}`, false, false, "call");
      else if (e.t === "hs") row(`<span class="ic">💚</span>${tl(e.team)}${who(teams[e.team]?.name || "", e.team)}<small>${esc(t_("foi para o coração"))}</small>`, isMe(e.team), false, "rev");
      else if (e.t === "hr") row(`<span class="ic">💚</span>${tl(e.team)}${who(teams[e.team]?.name || "", e.team)}<small>${esc(t_("levantou todos no coração"))} (${(e.players || []).length})</small>`, isMe(e.team), false, "rev");
      else if (e.t === "revive") row(`<span class="ic">🛒</span>${tl(e.team)}${who(e.helper, e.team)}<small>${esc(t_("reviveu"))}</small>${who(e.player, e.team)}<small>${esc(t_("na loja"))}</small>`, isMe(e.team), false, "rev");
      else if (e.t === "out") row(`<span class="ic">💀</span>${tl(e.team)}${who(teams[e.team]?.name || "", e.team)}<small>#${e.place}</small>`, false, isMe(e.team), "out");
    }
    setHTML(view.ticker, "ticker", recent.join(""));
    // aviso de eliminação: fica uns 2s na tela depois que o time cai
    let elim = null;
    for (let i = due - 1; i >= 0 && i >= due - 4; i--) {
      const e = live.ev[i];
      if (e.t === "out" && tN - (i + 1) < 3) { elim = e; break; }
    }
    view.elim.hidden = !elim || ended;
    if (elim && !ended) {
      const t = teams[elim.team];
      setHTML(view.elim, "elim", `<span class="lg">${logo(t)}</span><span><b>${esc(t?.name || "")}</b> ${esc(t_("foi eliminado"))}</span><span class="pl">#${elim.place}${elim.kills != null ? " · 🎯 " + elim.kills : ""}${elim.points != null ? " · +" + ((elim.points || 0) + (elim.kills || 0)) + " pts" : ""}</span>${s.ch?.T?.[elim.team]?.p != null ? `<span class="tot">${esc(t_("Geral"))}: <b>${s.ch.T[elim.team].p + (elim.points || 0) + (elim.kills || 0)} pts</b></span>` : ""}`); // geral: durante o mapa a tabela ainda é a de antes; soma o que o time fez nesta queda (a de quem caiu já está fechada)
    }
    const win = ended ? live.ev.find(e => e.t === "b") : null;
    view.banner.hidden = !win;
    view.banner.classList.toggle("win", !!win);
    if (win) { const wt = teams.find(t => t.id === win.team) || teams[win.team]; setHTML(view.banner, "banner", `<span class="lg">${logo(wt)}</span><b>BOOYAH!</b><span class="tn">${esc(wt?.name || "")}</span>`); }

    // lateral: relógio 6x e safe
    const phase = safePhase(zp), phaseLeft = (evReal(live, phaseEnd(phase) * teams.length * 5) - elapsed) * speedOf(s);
    const aliveTeams = teams.filter(t => [...players.values()].some(p => p.team === t.id && p.st !== "dead")).length;
    setHTML(view.side, "side", `<span class="k">${ended ? esc(t_("PARTIDA ENCERRADA")) : "SAFE " + phase + "/7"}</span><span class="v">${clock(elapsed * speedOf(s))}</span><small>${ended ? "" : esc(phase === 7 ? (phaseLeft > 0 ? t_("Safe andando: para em {0}", clock(phaseLeft)) : t_("Safe final")) : t_("Safe fecha em {0}", clock(Math.max(0, phaseLeft))))}</small>${ended ? "" : `<small>🌀 ${esc(t_("Dano da safe"))}: ${GAS_DMG[phase - 1]} ${esc(t_("de vida"))}</small>`}<small>${speedOf(s)}x · ${aliveTeams} ${esc(t_("equipes vivas"))}</small>`);

    // equipes com a vida de cada jogador
    const rows = teams.map(t => {
      const list = starters(t).map(p => players.get(t.id + "|" + p.n)).filter(Boolean);
      const up = list.filter(p => p.st === "alive").length, out = list.every(p => p.st === "dead");
      return { t, list, up, out, kills: list.reduce((n, p) => n + p.kills, 0), ...(c => ({ coins: c.total, pc: c.per }))(coinsAt(live, t.id, due)) };
    }).sort((a, b) => a.out - b.out);
    const folT = follow != null ? teams.find(t => t.id === follow) : null;
    setHTML(view.teams, "teams", `<div class="hd"><span>${esc(t_("Equipes"))}</span><span>${aliveTeams} ${esc(t_("vivas"))} · ${teams.length}</span></div>` + (folT ? `<div class="ms-follow">👁 ${esc(t_("Seguindo"))}: ${esc(folT.name)} <button type="button" data-unfollow>✕ ${esc(t_("Parar"))}</button></div>` : `<div class="ms-follow" style="opacity:.6">👁 ${esc(t_("Clique num time para seguir no mapa"))}</div>`) + rows.map(({ t, list, up, out, kills, coins, pc }) =>
      `<div class="ms-team${out ? " out" : ""}${t.id === follow ? " fol" : ""}" data-follow="${t.id}" title="${esc(t_(t.id === follow ? "Parar de seguir" : "Seguir este time"))}" style="--c:${color(t.id)}"><div class="top"><span class="lg">${logo(t)}</span><span class="nm">${esc(t.name)}${callTeams.has(t.id) ? " ⚔️" : ""} <span class="eye">👁</span></span>${lootTag(lootNow(live, t.id, due))}<span class="co" title="${esc(t_("Moedas do time (cada um tem as suas; juntam quando falta)"))}">🪙 ${coins}</span><span class="tk" title="${esc(t_("Abates"))}">🎯 ${kills}</span><span class="ct">${up}/${list.length}</span></div>` +
      list.map(p => `<div class="ms-pl ${p.st}"><span>${esc(p.n)}</span><span class="pk" title="${esc(t_("Abates"))} · ${esc(t_("Kits"))}: ${p.kits}">${p.kills ? "🎯" + p.kills : ""}${p.kits && p.st !== "dead" ? " 🩹" + p.kits : ""}${pc[p.n] && p.st !== "dead" ? " 🪙" + pc[p.n] : ""}</span><span class="bar"><i style="width:${p.hp / MAX_HP * 100}%;background:${hpColor(p.hp)}"></i></span><b>${p.st === "down" ? "↓" : p.hp}</b></div>`).join("") + `</div>`).join(""));
  }
  // moedas: começa com o nível do loot, +1 por derrubada, -4 por revive (mesma conta do servidor)
  const REVIVE_COST = 4; const KILL_COINS = 2; // cada abate (derrubada por tiro) dá 2 moedas a quem atirou (igual ao servidor)
  // moedas pegas no chão até agora, menos 4 por revive (mesma conta do servidor)
  // Habilidades: 1 ativa (foto do personagem) e 1 passiva (ícone) por titular; escolha na escolha de queda.
  // moedas de cada jogador (igual ao servidor): moeda do chão dá 2 para cada um do time, abate dá para quem derrubou,
  // e quem gasta é quem pagou (sozinho, ou o time junto quando ninguém tinha o bastante)
  // moedas de cada jogador, na ordem em que aconteceu (igual ao servidor): moeda do chão dá 2 para cada um do time,
  // abate dá para quem derrubou, quem paga é quem pagou (sozinho ou o time junto), rádio custa 2 e quem é revivido volta com metade
  function coinsAt(live, team, due) {
    const per = {}, add = (k, v) => { if (k) per[k] = (per[k] || 0) + v; }, half = k => { if (per[k]) per[k] = Math.floor(per[k] / 2); };
    let n = 0; // partidas antigas (sem o nome de quem pegou): só o total do time
    const items = []; // [lance, ordem, faz]: o que acontece no lance i vem antes do evento i
    for (const [i, t, , who] of live.pickups || []) if (t === team && i <= due) items.push([i, 0, () => { if (who) who.forEach(k => add(k, 2)); else n++; }]);
    for (const [i, t, , paid] of live.barrPicks || []) if (t === team && i <= due) items.push([i, 0, () => { if (paid) paid.forEach(([k, v]) => add(k, -v)); else n -= BARR_COST; }]);
    for (const [i, t, , paid] of live.radioPicks || []) if (t === team && i <= due) items.push([i, 0, () => paid.forEach(([k, v]) => add(k, -v))]);
    for (let i = 0; i < due && i < live.ev.length; i++) {
      const e = live.ev[i];
      if (e.t === "revive" && e.team === team) items.push([i, 1, () => { if (e.paid) { e.paid.forEach(([k, v]) => add(k, -v)); half(e.player); } else n -= e.cost ?? REVIVE_COST; }]);
      if (e.t === "hr" && e.team === team && live.pickups?.[0]?.[3]) items.push([i, 1, () => (e.players || []).forEach(half)]);
      if (e.t === "k" && e.kt === team) items.push([i, 1, () => add(e.kp, KILL_COINS)]);
    }
    items.sort((a, b) => a[0] - b[0] || a[1] - b[1]).forEach(x => x[2]());
    for (const k in per) per[k] = Math.max(0, per[k]);
    return { total: Math.max(0, n + Object.values(per).reduce((a, b) => a + b, 0)), per };
  }
  // barracões (arsenal: 3 munições) e corações (💚); usados ficam apagados, e os corações apagam todos na fase 3
  const ARSENAL = '<svg class="ars" viewBox="0 0 24 24" aria-hidden="true">' + [6.5, 12, 17.5].map(x => `<path d="M${x - 2.1} 20V11Q${x - 2.1} 7 ${x} 4Q${x + 2.1} 7 ${x + 2.1} 11V20Z" fill="#fbbf24" stroke="#78350f" stroke-width=".7"/><rect x="${x - 2.1}" y="16.5" width="4.2" height="3.5" fill="#b45309"/>`).join("") + '</svg>';
  function drawMarks(barr, hearts, usedB, usedH, hot, heartsOff) {
    const key = JSON.stringify([barr, hearts, [...(usedB || [])], [...(usedH || [])], [...(hot || [])], !!heartsOff]);
    if (view.marks.dataset.key === key) return;
    view.marks.dataset.key = key;
    view.marks.innerHTML = (barr || []).map(([x, y], i) => `<span class="ms-mark b${usedB?.has(i) ? " used" : ""}" style="left:${x}%;top:${y}%" title="${esc(t_("Barracão"))}">${ARSENAL}</span>`).join("")
      + (hearts || []).map(([x, y], i) => `<span class="ms-mark h${hot?.has(x + "," + y) ? " hot" : usedH?.has(i) || heartsOff ? " used" : ""}" style="left:${x}%;top:${y}%" title="${esc(t_("Coração"))}">💚</span>`).join("");
  }
  // caixas de loot no chão (🎒): somem quando um time pega
  function drawGround(list, gone) {
    const key = JSON.stringify(list || []) + "|" + [...(gone || [])].join(",");
    if (view.ground.dataset.key === key) return;
    view.ground.dataset.key = key;
    view.ground.innerHTML = (list || []).map(([x, y], i) => gone?.has(i) ? "" : `<span class="ms-loot" style="left:${x}%;top:${y}%" title="${esc(t_("Loot no chão"))}">🎒</span>`).join("");
  }
  function drawCoins(list, gone, got) {
    const key = JSON.stringify(list || []) + "|" + [...(gone || [])].join(",") + "|" + [...(got || [])].join(",");
    if (view.coins.dataset.key === key) return;
    view.coins.dataset.key = key;
    view.coins.innerHTML = (list || []).map(([x, y], i) => gone?.has(i) ? "" : `<span class="ms-coin${got?.has(i) ? " got" : ""}" style="left:${x}%;top:${y}%"></span>`).join("");
  }
  const hpColor = hp => hp > 120 ? "#4ade80" : hp > 60 ? "#facc15" : "#f87171";

  // ---------- laço ----------
  function tick() {
    const s = state(), c = s?.ch;
    const isBR = s?.st === "champ" && c?.mode === "br" && (s.teams || []).length <= MAX_TEAMS;
    const live = isBR ? c.live : null, planning = isBR && !live && c.nextMap;
    if (!live && !planning) { if (section) section.hidden = true; return; }
    ensureSection();
    section.hidden = false;
    const key = live ? "live|" + live.map + "|" + live.n + "|" + live.start : "plan|" + c.nextMap + "|" + c.si;
    if (section.dataset.key !== key) { const id = live ? live.map || "bermuda" : c.nextMap, changed = lastMap && lastMap !== id; build(live ? "live" : "plan", id); section.dataset.key = key; if (changed) cityFade(id); }
    if (live) renderLive(s, live); else renderPlan(s);
    view.fitTeams();
  }
  setInterval(tick, 200);
})();
