const metrics = ["kills", "booyahs", "titles"];
const modes = ["br", "4v4"];
const nickname = value => String(value || "").normalize("NFC").toLowerCase();

function careerModes(row) {
  // Jogadores são armazenados por campeonato. O FFCM só aceita 4v4.
  if (row.theme === "ffcm") {
    return { "4v4": Object.fromEntries(metrics.map(key => [key, row[key] || 0])) };
  }
  const stored = row.byMode || {};
  const ffcm = row.byTheme?.ffcm;
  if (row.ffcmModeFixed || !ffcm || !metrics.some(key => ffcm[key] > 0)) return stored;

  // As partidas antigas do FFCM foram registradas como Mapa aberto.
  const br = { ...stored.br }, clashSquad = { ...stored["4v4"] };
  for (const key of metrics) {
    const missing = Math.max(0, (ffcm[key] || 0) - (clashSquad[key] || 0));
    br[key] = Math.max(0, (br[key] || 0) - missing);
    clashSquad[key] = (clashSquad[key] || 0) + missing;
  }
  return { ...stored, ...(stored.br ? { br } : {}), "4v4": clashSquad };
}

function profileKey(kind, name, theme, club) {
  return JSON.stringify(kind === "c" ? ["c", nickname(name)] : ["p", theme, club || "", name]);
}

function rememberBest(table, key, metric, mark) {
  if (mark.v > 0 && mark.v > (table[key]?.[metric]?.v || 0)) {
    table[key] = { ...table[key], [metric]: mark };
  }
}

function profileStats(site, person, coachRows, playerRows, pickRows) {
  const { k, name, theme, club } = person;
  const isCoach = k === "c";
  const rows = isCoach ? coachRows : k === "p" ? playerRows : [];
  const matches = row => isCoach ? nickname(row.name) === nickname(name)
    : row.name === name && row.theme === theme && row.club === club;
  const belongs = (row, kind) => {
    if (isCoach) return nickname(row.coach) === nickname(name);
    return k === "p" && kind !== "team" && matches(row) &&
      (kind !== "bid" || !row.kind || row.kind === "p");
  };
  const best = { ...site.profileBests?.[profileKey(k, name, theme, club)] };
  const records = [];
  const record = (id, row, mode) => records.push({
    id, v: row.v, theme: row.theme, map: row.map,
    at: row.at, mode: mode || row.mode
  });
  const saved = site.records || {};
  for (const [source, id, kind, mode] of [
    ["playerKills", "playerDrop", "player", "br"],
    ["teamKills", "teamDrop", "team", "br"],
    ["teamPoints", "teamPointsDrop", "team", "br"],
    ["csPlayerKills", "playerMatch", "player", "4v4"],
    ["csTeamKills", "teamMatch", "team", "4v4"],
    ["topBid", "topBid", "bid"]
  ]) {
    const row = saved[source];
    if (!row || !belongs(row, kind)) continue;
    record(id, row, mode);
    if (row.v > (best[id]?.v || 0)) best[id] = { ...row, mode: mode || row.mode };
  }
  for (const mode of modes) {
    const bid = saved.byMode?.[mode]?.topBid;
    if (!bid || !belongs(bid, "bid")) continue;
    if (bid.v > (best.topBid?.v || 0)) best.topBid = { ...bid, mode };
    if (bid.at !== saved.topBid?.at || bid.v !== saved.topBid?.v) record("topBid", bid, mode);
  }
  for (const metric of isCoach ? metrics : k === "p" ? ["kills"] : []) {
    const v = person.career?.[metric] || 0;
    if (v > 0 && rows.some(matches) && !rows.some(row => (row[metric] || 0) > v)) {
      record(metric, { v });
    }
  }
  if (k === "p" && person.picks > 0 && pickRows.some(matches) &&
      !pickRows.some(row => row.picks > person.picks)) {
    record("picks", { v: person.picks });
  }
  return {
    records,
    best: Object.entries(best).map(([id, row]) => ({
      id, v: row.v, theme: row.theme, map: row.map, at: row.at, mode: row.mode,
      player: isCoach && id !== "teamDrop" && id !== "teamPointsDrop" && id !== "teamMatch" ? row.name : undefined
    })),
    rankPos: Object.fromEntries(metrics.map(metric => {
      const v = person.career?.[metric] || 0;
      return [metric, v > 0 && rows.some(matches) ? 1 + rows.filter(row => (row[metric] || 0) > v).length : null];
    }))
  };
}

module.exports = { profileKey, rememberBest, profileStats, careerModes };
