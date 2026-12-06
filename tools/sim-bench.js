const assert = require("assert");
process.env.FFWS_DATA_DIR = process.env.FFWS_DATA_DIR || "./var_test";
const { DATA, fill, mkBR, quedaSeeded, C9_PROFILES, BR_WEAPONS, safeSpot, series, draftAuto } = require("../server");

function runBench(theme = "globals", N = 200) {
  const D = DATA[theme];
  assert(D && D.teams.length >= 12, `Theme ${theme} needs >= 12 teams`);
  const mkCard = (k, x) => ({ ...x, k, id: k + x.n + x.team, role: k == "p" ? x.role : k == "c" ? "COACH" : "ANALISTA" });
  const r = {
    code: "BNCH",
    cfg: { theme, mode: "br", fmt: "pc", total: 12 },
    teams: D.teams.slice(0, 12).map((t, i) => ({ id: i, name: t.n, logo: t.n, budget: 100, p: [], c: null, a: null, iglReq: 0 })),
    left: [...D.players.map(x => mkCard("p", x)), ...D.coaches.map(x => mkCard("c", x)), ...D.analysts.map(x => mkCard("a", x))],
    pool: [],
    members: [],
  };
  fill(r);
  const c = mkBR(r, "pc", N);
  const weaponKills = new Map();
  const weaponBooyahs = new Map();
  let totalKills = 0;
  let totalBags = 0;
  let totalBagWeaponUps = 0;
  let totalGasDeaths = 0;
  let totalDetours = 0;

  for (let i = 0; i < N; i++) {
    c.si = i;
    const res = quedaSeeded(r, c, 10000 + i * 7919, {});
    assert(Array.isArray(res.ev) && res.ev.length > 0, "Events must be non-empty");
    assert(Array.isArray(res.detours), "Detours must be exported");
    assert.strictEqual(res.stats.length, 12, "All 12 teams must have final stats");
    assert.strictEqual(res.stats[0].rank, 1, "Winner must have rank 1");

    const winnerId = res.stats[0].id;
    const winnerWeapons = new Set();
    totalBags += res.lootPicks.length;
    for (const lp of res.lootPicks) {
      if (Array.isArray(lp[3])) totalBagWeaponUps += lp[3].length;
    }
    totalDetours += res.detours.length;

    for (const e of res.ev) {
      if (e.t === "k") {
        totalKills++;
        assert(BR_WEAPONS.includes(e.weapon), `Unknown weapon in killfeed: ${e.weapon}`);
        weaponKills.set(e.weapon, (weaponKills.get(e.weapon) || 0) + 1);
        if (e.kt === winnerId) winnerWeapons.add(e.weapon);
      } else if (e.t === "z") {
        totalGasDeaths++;
      }
    }
    for (const w of winnerWeapons) {
      weaponBooyahs.set(w, (weaponBooyahs.get(w) || 0) + 1);
    }
  }

  // Verify safeSpot minimum radius floor in Safe 6/7 (p = 1.15, dia = 6 -> r = 3)
  const sp1 = safeSpot({ x: 50, y: 50, sx: 50, sy: 50, d: 80, mx: 52, my: 52 }, 1.15, { x: 90, y: 50 }, "misto", 0);
  const sp2 = safeSpot({ x: 50, y: 50, sx: 50, sy: 50, d: 80, mx: 52, my: 52 }, 1.15, { x: 90, y: 50 }, "misto", 1);
  assert(Math.hypot(sp1.x - sp2.x, sp1.y - sp2.y) > 0.5, "Different teams should get distinct safeSpot sectors");

  const topWeapons = [...weaponKills.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([w, k]) => ({
      weapon: w,
      kills: k,
      sharePct: +(k / totalKills * 100).toFixed(2),
      booyahsWithKill: weaponBooyahs.get(w) || 0,
    }));

  console.log(`\n=== SIM BENCH (${theme}, ${N} matches) ===`);
  console.log(`Total kills: ${totalKills} (${(totalKills / N).toFixed(1)}/match)`);
  console.log(`Pink bags (🎒) collected: ${totalBags} (${(totalBags / N).toFixed(1)}/match), weapon upgrades: ${totalBagWeaponUps}`);
  console.log(`Detours exported: ${totalDetours}, Gas knocks: ${totalGasDeaths} (${(totalGasDeaths / N).toFixed(2)}/match)`);
  console.log("Top 15 weapons:");
  console.table(topWeapons);

  assert(totalBagWeaponUps > 0, "Pink bags must upgrade player weapons");
  assert(weaponKills.has("Skorp") && weaponKills.has("M7") && weaponKills.has("AWM"), "C9 meta weapons (Skorp, M7, AWM) must appear in kills");
  return { totalKills, totalBags, totalBagWeaponUps, topWeapons };
}

runBench("globals", 200);
runBench("br", 100);

// 4v4 Clash Squad regression test
{
  const D = DATA.globals;
  const mkCard = (k, x) => ({ ...x, k, id: k + x.n + x.team, role: k == "p" ? x.role : k == "c" ? "COACH" : "ANALISTA" });
  const r = {
    code: "CS44",
    cfg: { theme: "globals", mode: "4v4", fmt: "liga", total: 2 },
    teams: D.teams.slice(0, 2).map((t, i) => ({ id: i, name: t.n, logo: t.n, budget: 100, p: [], c: null, a: null, iglReq: 0 })),
    left: [...D.players.map(x => mkCard("p", x)), ...D.coaches.map(x => mkCard("c", x)), ...D.analysts.map(x => mkCard("a", x))],
    pool: [],
    members: [],
    ch: { mode: "4v4", mvp: new Map() },
  };
  fill(r);
  const d = draftAuto();
  const q = series(r, 0, 1, 3, d.picks);
  assert(q.games.length >= 2 && (q.wa === 2 || q.wb === 2), "4v4 Bo3 series must complete");
  console.log(`\n=== 4v4 CS REGRESSION (globals Bo3) === ${q.gs.join(", ")}`);
}
console.log("\nALL SIM-BENCH ASSERTIONS PASSED!");
