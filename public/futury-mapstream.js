/*
 * Integração do widget FUTURY MapStream com a simulação de quedas (Battle Royale).
 *
 * Como funciona:
 * - O servidor simula a queda inteira e manda a lista de eventos (S.ch.live.ev).
 * - O navegador mostra um evento a cada S.ch.live.ms (650 ms) no killfeed.
 * - Este arquivo acompanha o mesmo relógio e chama window.FuturyMapStream.sendEvent
 *   nos três momentos: match_start, kill e match_end.
 *
 * Regras de tradução dos eventos da simulação:
 * - "k" (derrubada) vira "kill", exceto quando aquele jogador é revivido depois
 *   ou quando é do time que deu booyah (nesses casos ele não foi eliminado).
 * - "b" (booyah) vira "match_end".
 * - Só o modo Battle Royale usa o widget. O 4v4 não tem mapa aberto.
 */
(function () {
  "use strict";

  const WIDGET_SRC = "https://futuryesports.com/mapstream-widget.js";
  const WIDGET_KEY = "ffws_cTVY6zrq7U9966Y4Ifc1cg7npz2Udxn66sRbNfgW7SA";
  const TARGET_ID = "futury-mapstream";
  const MAX_TEAMS = 12; // máximo de equipes do jogo (a doc da FUTURY cita até 8)
  const PLAYERS_PER_TEAM = 4;

  // Nome do mapa no servidor -> nome aceito pelo widget
  const MAP_NAMES = {
    bermuda: "Bermuda",
    kalahari: "Kalahari",
    purgatorio: "Purgatory",
    purgatory: "Purgatory",
    nexterra: "Nexterra",
    solara: "Solara",
    alpine: "Alpine",
    "bermuda remastered": "Bermuda Remastered"
  };

  // Cores bem distintas entre si para até 12 equipes
  const COLORS = [
    "#ff4d4d", "#4da6ff", "#ffd24d", "#4dff88", "#c44dff", "#ff8c1a",
    "#1affd5", "#ff4da6", "#a6ff4d", "#8080ff", "#ffffff", "#b38600"
  ];

  let section = null;        // contêiner fixo, fora do #v (que é redesenhado)
  let note = null;
  let loadedMap = null;      // mapa do <script> atual
  let ready = false;         // widget avisou que carregou
  let queue = [];            // eventos esperando o widget ficar pronto
  let round = null;          // { key, plan, sent, ended }

  // A variável S é a global "let S" do script principal do index.html.
  const state = () => (typeof S !== "undefined" ? S : null);

  function ensureSection() {
    if (section && section.isConnected) return;
    section = document.createElement("section");
    section.id = "ftMapstream";
    section.className = "panel";
    section.hidden = true;
    section.innerHTML = `<div id="${TARGET_ID}"></div><p class="small" hidden></p>`;
    note = section.querySelector("p");
    const v = document.getElementById("v");
    v.insertAdjacentElement("afterend", section);
  }

  function loadWidget(mapName) {
    if (loadedMap === mapName) return;
    // Troca de mapa: remove o <script> anterior e recria com o novo data-map.
    document.querySelectorAll("script[data-futury-mapstream]").forEach(el => el.remove());
    const target = document.getElementById(TARGET_ID);
    if (target) target.replaceChildren();
    ready = false;
    loadedMap = mapName;
    const s = document.createElement("script");
    s.src = WIDGET_SRC;
    s.async = true;
    s.dataset.key = WIDGET_KEY;
    s.dataset.map = mapName;
    s.dataset.target = TARGET_ID;
    s.dataset.futuryMapstream = "";
    s.onerror = () => console.warn("[MapStream] não foi possível carregar", WIDGET_SRC);
    section.append(s);
  }

  window.addEventListener("futury-mapstream-ready", () => {
    ready = true;
    const pending = queue;
    queue = [];
    pending.forEach(([type, data]) => send(type, data));
  });

  function send(type, data) {
    const api = window.FuturyMapStream;
    if (!ready || !api || typeof api.sendEvent !== "function") {
      queue.push([type, data]);
      return;
    }
    try {
      api.sendEvent(type, data);
    } catch (error) {
      console.warn("[MapStream] falha ao enviar", type, error);
    }
  }

  const teamId = id => "ffws-team-" + id;
  const teamName = id => state()?.teams?.[id]?.name || "Equipe " + (Number(id) + 1);

  // Lê a lista completa da queda e decide o que vai para o widget em cada índice.
  function buildPlan(events) {
    const revived = new Set();
    const downs = {}; // pilha de derrubadas por equipe (o revive tira a mais recente)
    events.forEach((e, i) => {
      if (e.t === "k") (downs[e.vt] ||= []).push(i);
      if (e.t === "revive") {
        const idx = downs[e.team]?.pop();
        if (idx != null) revived.add(idx);
      }
    });
    // Derrubados do time que deu booyah sobrevivem: só conta abate de quem teve o
    // esquadrão eliminado (mesma regra de pontuação do servidor).
    const wiped = new Set(events.filter(e => e.t === "out").map(e => e.team));
    const plan = new Map();
    events.forEach((e, i) => {
      if (e.t === "k" && !revived.has(i) && wiped.has(e.vt)) {
        plan.set(i, ["kill", {
          killer: { nome: e.kp, teamId: teamId(e.kt) },
          vitima: { teamId: teamId(e.vt), nome: e.vp }
        }]);
      } else if (e.t === "b") {
        plan.set(i, ["match_end", {
          vencedor: { teamId: teamId(e.team), nome: teamName(e.team) }
        }]);
      }
    });
    return plan;
  }

  function startRound(key, live, teams) {
    round = { key, plan: buildPlan(live.ev), sent: -1 };
    queue = []; // descarta sobras da queda anterior
    send("match_start", {
      teams: teams.map((t, i) => ({
        id: teamId(t.id ?? i),
        nome: t.name,
        cor: COLORS[i % COLORS.length],
        jogadores: PLAYERS_PER_TEAM
      }))
    });
  }

  function tick() {
    const s = state();
    const c = s?.ch;
    const isBR = s?.st === "champ" && c?.mode === "br";
    if (!isBR) {
      if (section) section.hidden = true;
      round = null;
      return;
    }
    ensureSection();
    const teams = s.teams || [];
    if (teams.length > MAX_TEAMS) {
      section.hidden = false;
      note.hidden = false;
      note.textContent = `Mapa ao vivo disponível em salas com até ${MAX_TEAMS} equipes.`;
      document.getElementById(TARGET_ID).hidden = true;
      return;
    }
    note.hidden = true;
    document.getElementById(TARGET_ID).hidden = false;

    const live = c.live;
    if (!live) {
      // Entre quedas: mantém o painel da última queda visível, se houver.
      section.hidden = !round && !loadedMap;
      return;
    }
    section.hidden = false;

    const mapName = MAP_NAMES[String(live.map || "").toLowerCase()] || "Bermuda";
    const key = `${s.code}|${live.n}|${live.map}`;
    if (!round || round.key !== key) {
      loadWidget(mapName);
      startRound(key, live, teams);
    }

    const due = Math.min(live.ev.length, Math.max(0, Math.floor((Date.now() - live.start) / live.ms)));
    while (round.sent < due - 1) {
      round.sent++;
      const item = round.plan.get(round.sent);
      if (item) send(item[0], item[1]);
    }
  }

  setInterval(tick, 200);
})();
