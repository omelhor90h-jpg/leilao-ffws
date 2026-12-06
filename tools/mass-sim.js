const assert = require("assert");
const { spawn } = require("child_process");
const path = require("path");
process.env.FFWS_DATA_DIR = process.env.FFWS_DATA_DIR || "./var_test";
const {
  DATA, fill, mkBR, mkChamp, quedaSeeded, series, draftAuto,
  teamPlayersView, evaluateWeaponForPlayer, rollBagWeapons, chooseFromBackpack,
  BR_WEAPONS, str, swapTrade
} = require("../server");

const mkCard = (k, x) => ({ ...x, k, id: k + x.n + x.team, role: k == "p" ? x.role : k == "c" ? "COACH" : "ANALISTA" });

function makeRoom(theme, mode, fmt, total = 12) {
  const D = DATA[theme];
  const nTeams = Math.min(total, D.teams.length);
  const r = {
    code: "SIMX",
    cfg: { theme, mode, fmt, total: nTeams },
    teams: D.teams.slice(0, nTeams).map((t, i) => ({
      id: i, name: t.n, logo: t.n, budget: 100, p: [], c: null, a: null, iglReq: 0
    })),
    left: [...D.players.map(x => mkCard("p", x)), ...D.coaches.map(x => mkCard("c", x)), ...D.analysts.map(x => mkCard("a", x))],
    pool: [],
    offers: [],
    members: [],
  };
  fill(r);
  return r;
}

function runMassSimulation() {
  const t0 = Date.now();
  const themes = Object.keys(DATA);
  let brMatches = 0, csSeries = 0, gasKnocks = 0, bagUpgrades = 0, holdCount = 0;
  let gaps = [];
  const bagWeaponSet = new Set();

  // 1. Mass BR simulation across all themes (pc + cr)
  for (const theme of themes) {
    const D = DATA[theme];
    const N = Math.min(12, D.teams.length);
    for (let run = 0; run < 20; run++) {
      const fmt = run % 2 === 0 ? "pc" : "cr";
      const r = makeRoom(theme, "br", fmt, N);
      const c = mkBR(r, fmt, 6);
      r.st = "champ";
      r.ch = c;
      // Verify rosters
      for (const t of r.teams) {
        if (t.p.length !== 5 || !t.c || !t.a) gaps.push(`Incomplete roster in ${theme}: team ${t.name}`);
        if (!Number.isFinite(str(t)) || str(t) <= 0) gaps.push(`Invalid strength in ${theme}: ${str(t)}`);
      }
      // Swap starter 0 with reserve 4
      [r.teams[0].p[0], r.teams[0].p[4]] = [r.teams[0].p[4], r.teams[0].p[0]];

      const maxQ = fmt === "pc" ? 6 : 20;
      for (let q = 0; q < maxQ && (fmt === "pc" || c.win == null); q++) {
        c.si = q;
        const res = quedaSeeded(r, c, 50000 + run * 997 + q * 131, {});
        brMatches++;
        if (res.stats.length !== N) gaps.push(`Stats count mismatch in ${theme} run ${run} q ${q}`);
        for (const sp of res.ground || []) {
          if (!Array.isArray(sp[2]) || sp[2].length < 2) gaps.push(`Backpack missing random weapons in ${theme}`);
          else for (const w of sp[2]) bagWeaponSet.add(w);
        }
        for (const lp of res.lootPicks || []) if (Array.isArray(lp[3])) bagUpgrades += lp[3].length;
        holdCount += (res.holds || []).length;
        for (const ev of res.ev) if (ev.t === "z") gasKnocks++;

        const myPl = teamPlayersView(r, c, 0);
        if (!Array.isArray(myPl) || myPl.length !== 5 || myPl.some(p => !Number.isFinite(p.kills))) {
          gaps.push(`Invalid teamPlayersView in ${theme}`);
        }
        c.last = { n: `Queda ${q + 1}`, ...res };
      }
    }
  }

  // 2. Mass 4v4 simulation (liga, copa, misto)
  for (const theme of themes) {
    const D = DATA[theme];
    const N = Math.min(8, D.teams.length);
    for (const fmt of ["liga", "copa", "misto"]) {
      if (fmt === "misto" && N < 4) continue;
      for (let run = 0; run < 10; run++) {
        const r = makeRoom(theme, "4v4", fmt, N);
        const c = mkChamp(r, fmt);
        r.st = "champ";
        r.ch = c;
        for (let si = 0; si < c.S.length; si++) {
          c.si = si;
          for (const x of c.S[si].gs) {
            const a = typeof x.a === "number" ? x.a : (x.a.startsWith("W") ? c.W[+x.a.slice(1)] : c.L[+x.a.slice(1)]);
            const b = typeof x.b === "number" ? x.b : (x.b.startsWith("W") ? c.W[+x.b.slice(1)] : c.L[+x.b.slice(1)]);
            if (a == null || b == null) { const w = a ?? b; c.W[x.id] = w; continue; }
            const d = draftAuto();
            const q = series(r, a, b, x.bo, d.picks);
            csSeries++;
            if (q.wa === q.wb) gaps.push(`4v4 tie in ${theme} ${fmt}`);
            const w = q.wa > q.wb ? a : b, l = w === a ? b : a;
            c.W[x.id] = w; c.L[x.id] = l;
            if (x.t) { c.T[w].p += 3; c.T[w].sw++; c.T[l].sl++; }
          }
          if (fmt === "misto" && si === 0) {
            // populate group rank keys A1..B4 if needed
            const rankGrp = ids => ids.slice().sort((x, y) => c.T[y].p - c.T[x].p);
            const gA = rankGrp(c.gr[0]), gB = rankGrp(c.gr[1]);
            c.S.forEach(st => st.gs.forEach(g => {
              if (typeof g.a === "string" && /^[AB]\d$/.test(g.a)) g.a = (g.a[0] === "A" ? gA : gB)[+g.a[1] - 1];
              if (typeof g.b === "string" && /^[AB]\d$/.test(g.b)) g.b = (g.b[0] === "A" ? gA : gB)[+g.b[1] - 1];
            }));
          }
        }
      }
    }
  }

  // 3. Random backpack weapons, statistical non-downgrade selection, trade & 4v4 player kills
  {
    const bags = Array.from({ length: 40 }, () => rollBagWeapons());
    const uniq = new Set(bags.flat());
    assert(uniq.size >= 15, `Random backpacks must produce diverse weapons, got ${uniq.size}`);
    for (const w of uniq) assert(BR_WEAPONS.includes(w), `Bag weapon ${w} must exist in BR_WEAPONS`);

    // Verify statistical weapon choice never downgrades a player's equipped weapon
    const r = makeRoom("globals", "br", "pc", 12);
    const sniper = { id: "s1", n: "YAGO", role: "SNIPER" };
    const rusher = { id: "r1", n: "BUTZIN", role: "RUSHER" };
    const wm = new Map([
      [sniper, { a: "VSS", b: "MiniUZI", th: null, tier: 1 }],
      [rusher, { a: "AWM", b: "M590", th: null, tier: 3 }],
    ]);
    const team = { up: [sniper, rusher], down: [] };
    const picked = chooseFromBackpack(team, ["AWM", "VSS"], wm, "globals");
    assert(picked.some(([pn, up]) => pn === "YAGO" && up.to === "AWM"), "Sniper with VSS must choose AWM from backpack");
    const downgrade = chooseFromBackpack(team, ["VSS", "MiniUZI"], wm, "globals");
    assert.strictEqual(downgrade.length, 0, "Players must NOT downgrade from AWM/M590 to weaker entry weapons");

    // Auction -> Trade -> Squad -> 4v4 Champ + teamPlayersView
    const r4 = makeRoom("br", "4v4", "liga", 4);
    r4.st = "squad";
    const beforeName = r4.teams[0].p[0].n;
    swapTrade(r4, r4.teams[0], 0, r4.teams[1], 0);
    assert.notStrictEqual(r4.teams[0].p[0].n, beforeName, "Trade must swap players across teams");
    const c4 = mkChamp(r4, "liga");
    r4.st = "champ";
    r4.ch = c4;
    const pl4 = teamPlayersView(r4, c4, 0);
    assert.strictEqual(pl4.length, 5, "teamPlayersView must return all 5 team players");
    assert(bagWeaponSet.size >= 20, `Expected diverse backpack weapons across matches, got ${bagWeaponSet.size}`);
    assert(gasKnocks > 0, "Gas must actually knock players caught outside safe");
    assert(holdCount > 0, "Colliding teams must generate engagement holds");
  }

  const dt = Date.now() - t0;
  console.log(`\n=== MASS SIMULATION COMPLETE (${dt} ms) ===`);
  console.log(`BR matches simulated: ${brMatches}`);
  console.log(`4v4 series simulated: ${csSeries}`);
  console.log(`Gas knocks: ${gasKnocks} (${(gasKnocks / Math.max(1, brMatches)).toFixed(2)}/match) | Collision holds: ${holdCount}`);
  console.log(`Bag weapon upgrades: ${bagUpgrades} across ${bagWeaponSet.size} unique weapons`);
  console.log(`Gaps detected: ${gaps.length}`);
  if (gaps.length) {
    console.error("GAPS:", gaps.slice(0, 10));
    process.exit(1);
  }
}

// 4. Live Socket.IO isolation test: verify NO global state broadcast on swap/goal/rot
async function runSocketIsolationTest() {
  const srv = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, PORT: "3003", FFWS_SANDBOX: "1", FFWS_DATA_DIR: "./var_test" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Server timeout")), 8000);
    srv.stdout.on("data", d => { if (String(d).includes("3003")) { clearTimeout(t); resolve(); } });
    srv.stderr.on("data", d => process.stderr.write(d));
  });

  const connectWS = () => new Promise((res, rej) => {
    const ws = new WebSocket("ws://localhost:3003/socket.io/?EIO=4&transport=websocket");
    const msgs = [];
    ws.onmessage = ({ data }) => {
      const s = String(data);
      if (s === "2") { ws.send("3"); return; }
      if (s.startsWith("0")) { ws.send("40"); return; }
      if (s.startsWith("40")) { res({ ws, msgs }); return; }
      if (s.startsWith("42")) {
        const [ev, p] = JSON.parse(s.slice(2));
        msgs.push({ ev, p });
      }
    };
    ws.onerror = rej;
  });

  try {
    const c1 = await connectWS();
    const c2 = await connectWS();

    c1.ws.send('42["sandboxQuickBR",{"name":"Coach1","theme":"globals","q":3}]');
    await new Promise(r => setTimeout(r, 400));
    const code = c1.msgs.find(m => m.ev === "session")?.p?.code;
    assert(code, "Room code must exist");

    // c2 joins as spectator to observe if global state broadcasts happen
    c2.ws.send(`42["join",{"code":"${code}","name":"Spec2","spectator":true}]`);
    await new Promise(r => setTimeout(r, 300));
    c2.msgs.length = 0; // reset observer

    // Coach1 does swap, formation, style, coinPrio, rot (no /boost or /goal mechanics)
    c1.ws.send('42["swap",{"i":0,"j":4}]');
    c1.ws.send('42["formation","4r"]');
    c1.ws.send('42["style","agressivo"]');
    c1.ws.send('42["coinPrio","salvar"]');
    c1.ws.send('42["drop",{"x":50,"y":50,"kind":"rot"}]');
    await new Promise(r => setTimeout(r, 400));

    const c2States = c2.msgs.filter(m => m.ev === "state");
    assert.strictEqual(c2States.length, 0, `Expected 0 global state broadcasts to observer, got ${c2States.length}`);

    c1.ws.close();
    c2.ws.close();
    console.log("SOCKET ISOLATION TEST PASSED! (0 global state leaks across 5 personal actions)");
  } finally {
    srv.kill();
  }
}

runMassSimulation();
runSocketIsolationTest().then(() => {
  console.log("ALL MASS-SIM & ISOLATION TESTS PASSED!");
}).catch(err => {
  console.error(err);
  process.exit(1);
});
