"""Compile period-scoped player and team profiles from C9 Analyzer DB into data/c9_profiles.json."""
import json
import os
import re
import unicodedata
from collections import Counter, defaultdict

C9_DIR = r"C:\projeto\C9AnalyzerBackend\app\data"
SITE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(SITE_DIR, "data")
OUT_PATH = os.path.join(DATA_DIR, "c9_profiles.json")

# Period/event mapping per theme (strictly scoped to each tournament period)
THEME_EVENTS = {
    "br": {"primary": {"FFWS"}, "fallback": set()},
    "globals": {"primary": {"FFWS GLOBAL 2026"}, "fallback": {"TREINO FFWS GLOBAL 2026"}},
    "laff": {"primary": {"LAFF SÉRIE B", "SHOWMATCH LAFF"}, "fallback": set()},
    "latam": {"primary": {"GWL", "LIGA MARINHO S4", "TITAN LEAGUE PRO S3"}, "fallback": {"FFWS GLOBAL 2026"}},
    "legends": {"primary": {"FFWS", "FFWS GLOBAL 2026"}, "fallback": set()},
}

WEAPON_SLOT = {
    # Sniper / Marksman (slot a)
    **{w: "sniper" for w in [
        "AWM", "Kar98k", "M82B", "M24", "VSK94", "SVD", "SKS", "M14", "VSS",
        "Woodpecker", "AC80", "Winchester", "Carapina", "Harpia", "Crossbow"
    ]},
    # Rifle / LMG (slot a)
    **{w: "rifle" for w in [
        "M7", "AK", "M4A1", "SCAR", "XM8", "AN94", "FAMAS", "Groza", "PARAFAL",
        "AUG", "G36", "Kingfisher", "M60", "M249", "Kord", "RPK", "Arma de Escudo",
        "HeatGun", "Arma de Plasma", "Metralhadora"
    ]},
    # Close / SMG / Shotgun / Pistol (slot b)
    **{w: "close" for w in [
        "Skorp", "M590", "MAG-7", "Trogon", "M1887", "M1014", "SPAS12", "Carga Extra",
        "MP40", "UMP", "MP5", "P90", "Thompson", "Vector", "MAC10", "MiniUZI",
        "Bisão", "CG15", "DESERT EAGLE", "M500", "M1917", "M1873", "USP", "USP-2",
        "G18", "Katana", "Canhão de Mão", "Panela", "Machete", "Bastão", "Foice", "Faca FF"
    ]},
    # Throwables / Launchers (slot th)
    **{w: "throw" for w in [
        "Granada", "Bomba Congelante", "Granada Dragão", "M79", "MGL140",
        "RGS50", "Gera Raio", "Lança-chamas", "Granada de Fumaça", "Quebra-Gel"
    ]},
}

TEAM_ALIASES = {
    "CIVIS SPORTS": "CIVIS",
    "FUTURY E-SPORTS": "FUTURY",
    "K9 E-SPORTS": "K9",
    "INTZ ESPORTS": "INTZ",
    "TEAM ANTISOCIAL": "ANTISOCIAL TEAM",
}


def norm(s):
    s = unicodedata.normalize("NFD", str(s or ""))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"[^A-Z0-9]", "", s.upper())


def strip_prefix(s):
    s = str(s or "").strip()
    return re.sub(r"^[A-Za-z0-9!]{1,5}[.\s_\u3164]+", "", s)


def norm_team(t):
    u = str(t or "").strip().upper()
    return norm(TEAM_ALIASES.get(u, u))


def main():
    c9_path = os.path.join(C9_DIR, "c9_official.json")
    print(f"Loading {c9_path}...")
    with open(c9_path, encoding="utf-8") as f:
        c9 = json.load(f)

    # Index weapon kills/damage per (evento, norm_player_name) and per-team-match stats
    weap_index = defaultdict(lambda: defaultdict(float))
    weap_ev_team = defaultdict(lambda: defaultdict(lambda: {"dmg": 0.0, "hits": 0.0, "kills": 0}))
    for w in c9.get("weapons", []):
        ev = w.get("evento", "")
        wn = w.get("weapon")
        if not ev or not wn:
            continue
        dmg = float(w.get("damage") or 0)
        hits = float(w.get("hits") or 0)
        kills_w = int(w.get("kills") or 0)
        score = kills_w * 100 + dmg * 0.1
        if score > 0:
            pname = norm(strip_prefix(w.get("name")))
            weap_index[(ev, pname)][wn] += score
            weap_index[(ev, norm(w.get("name")))][wn] += score
        mid = w.get("matchId")
        tm = norm_team(w.get("team"))
        if mid and tm and (dmg > 0 or hits > 0 or kills_w > 0):
            rec = weap_ev_team[(ev, wn)][(mid, tm)]
            rec["dmg"] += dmg
            rec["hits"] += hits
            rec["kills"] += kills_w

    # Index player rows per evento
    players_by_ev = defaultdict(list)
    for p in c9.get("players", []):
        ev = p.get("evento", "")
        if ev:
            players_by_ev[ev].append(p)

    teams_by_ev = defaultdict(list)
    for t in c9.get("teams", []):
        ev = t.get("evento", "")
        if ev:
            teams_by_ev[ev].append(t)

    # Load quebras.json for call-break stats if available
    quebras_team = defaultdict(lambda: {"wins": 0, "total": 0})
    qb_path = os.path.join(C9_DIR, "quebra_corpus", "quebras.json")
    if os.path.exists(qb_path):
        with open(qb_path, encoding="utf-8") as f:
            qb = json.load(f)
        for q in qb.get("quebras", []):
            ta, tb, win = q.get("timeA"), q.get("timeB"), q.get("vencedor")
            for tm in (ta, tb):
                if tm:
                    quebras_team[norm_team(tm)]["total"] += 1
                    if win and norm_team(win) == norm_team(tm):
                        quebras_team[norm_team(tm)]["wins"] += 1

    result = {
        "generatedAt": c9.get("meta", {}).get("updatedAt"),
        "source": "C9AnalyzerBackend/app/data/c9_official.json",
        "themes": {},
    }

    for tid, ev_cfg in THEME_EVENTS.items():
        theme_file = os.path.join(DATA_DIR, f"{tid}.json")
        if not os.path.exists(theme_file):
            continue
        with open(theme_file, encoding="utf-8") as f:
            td = json.load(f)

        primary_evs = ev_cfg["primary"]
        fallback_evs = ev_cfg["fallback"]

        def aggregate_players(evs):
            agg = defaultdict(list)
            for ev in evs:
                for row in players_by_ev.get(ev, []):
                    k1 = norm(strip_prefix(row.get("name")))
                    k2 = norm(row.get("name"))
                    agg[k1].append((ev, row))
                    if k2 != k1:
                        agg[k2].append((ev, row))
            return agg

        p_prim = aggregate_players(primary_evs)
        p_fall = aggregate_players(fallback_evs) if fallback_evs else {}

        matched_players = {}
        for pl in td.get("players", []):
            nk = norm(pl["n"])
            rows = p_prim.get(nk) or p_fall.get(nk)
            if not rows:
                # Fuzzy substring match for length >= 4
                if len(nk) >= 4:
                    for cand_k, cand_rows in p_prim.items():
                        if len(cand_k) >= 4 and (cand_k.startswith(nk) or nk.startswith(cand_k)):
                            rows = cand_rows
                            break
            if not rows:
                continue

            # Deduplicate by matchId
            seen_m = set()
            uniq = []
            for ev, r in rows:
                mid = r.get("matchId")
                if mid not in seen_m:
                    seen_m.add(mid)
                    uniq.append((ev, r))

            n = len(uniq)
            if n == 0:
                continue

            kills = sum(float(r.get("kills") or 0) for _, r in uniq)
            dmg = sum(float(r.get("damage") or 0) for _, r in uniq)
            hs = sum(float(r.get("hs") or 0) for _, r in uniq)
            hits = sum(float(r.get("hits") or 0) for _, r in uniq)
            alive = sum(float(r.get("aliveMin") or 0) for _, r in uniq)
            fk = sum(1 for _, r in uniq if r.get("primeiroDerrubar"))
            ff = sum(1 for _, r in uniq if r.get("primeiroCair"))
            rev = sum(float(r.get("revives") or 0) + float(r.get("revival") or 0) + float(r.get("resurrect") or 0) for _, r in uniq)
            gloo = sum(float(r.get("gelosUsados") or 0) for _, r in uniq)
            heal = sum(float(r.get("healing") or 0) for _, r in uniq)
            chars = Counter(r.get("character_active") for _, r in uniq if r.get("character_active"))
            passives = Counter()
            for _, r in uniq:
                for pv in (r.get("character_passives") or []):
                    if pv:
                        passives[pv] += 1
            pets = Counter(r.get("pet") for _, r in uniq if r.get("pet"))

            w_scores = defaultdict(float)
            for ev, r in uniq:
                rn = norm(strip_prefix(r.get("name")))
                for wn, sc in weap_index.get((ev, rn), {}).items():
                    w_scores[wn] += sc
            sorted_w = sorted(w_scores.items(), key=lambda x: -x[1])
            top_weapons = [w for w, _ in sorted_w[:3]]
            w_primary = [w for w, _ in sorted_w if WEAPON_SLOT.get(w) in ("sniper", "rifle")][:2]
            w_close = [w for w, _ in sorted_w if WEAPON_SLOT.get(w) == "close"][:2]
            w_throw = [w for w, _ in sorted_w if WEAPON_SLOT.get(w) == "throw"][:2]

            matched_players[pl["n"]] = {
                "m": n,
                "kpm": round(kills / n, 2),
                "dpm": round(dmg / n, 1),
                "hsPct": round((hs / hits * 100) if hits > 0 else 0, 1),
                "surv": round(alive / n, 2),
                "fk": round(fk / n, 3),
                "ff": round(ff / n, 3),
                "rev": round(rev / n, 2),
                "gloo": round(gloo / n, 2),
                "heal": round(heal / n, 1),
                "w": top_weapons,
                "wSlots": {"a": w_primary, "b": w_close, "th": w_throw},
                "ch": chars.most_common(1)[0][0] if chars else None,
                "passives": [pv for pv, _ in passives.most_common(3)],
                "pet": pets.most_common(1)[0][0] if pets else None,
            }

        # Team profiles scoped to primary_evs
        t_agg = defaultdict(list)
        for ev in primary_evs:
            for row in teams_by_ev.get(ev, []):
                t_agg[norm_team(row.get("team"))].append(row)

        matched_teams = {}
        for tm in td.get("teams", []):
            nt = norm_team(tm["n"])
            rows = t_agg.get(nt)
            if not rows:
                continue
            n = len(rows)
            avg_pl = sum(float(r.get("placement") or 6) for r in rows) / n
            avg_k = sum(float(r.get("kills") or 0) for r in rows) / n
            booyah = sum(1 for r in rows if r.get("booyah")) / n
            qb_s = quebras_team.get(nt)
            call_wr = round(qb_s["wins"] / qb_s["total"], 3) if qb_s and qb_s["total"] >= 3 else None

            # Infer bot tactical style from real stats
            if avg_k >= 5.2 and avg_pl >= 5.5:
                sty = "agressivo"
            elif avg_pl <= 4.8 and avg_k >= 4.2:
                sty = "adiantado"
            elif avg_pl <= 5.5 and avg_k < 4.0:
                sty = "atrasado"
            else:
                sty = "misto"

            matched_teams[tm["n"]] = {
                "m": n,
                "pl": round(avg_pl, 2),
                "kpm": round(avg_k, 2),
                "br": round(booyah, 3),
                "sty": sty,
                "cwr": call_wr,
            }

        # Weapon winrate & efficiency stats for this theme's events
        team_match_res = {}
        ev_scope = primary_evs or fallback_evs
        for ev in ev_scope:
            for row in teams_by_ev.get(ev, []):
                mid = row.get("matchId")
                tm = norm_team(row.get("team"))
                if mid and tm:
                    team_match_res[(mid, tm)] = (
                        int(row.get("placement") or 6),
                        bool(row.get("booyah")),
                    )

        theme_weapons = {}
        all_wn = set(wn for (ev, wn) in weap_ev_team if ev in ev_scope)
        for wn in all_wn:
            merged = {}
            for ev in ev_scope:
                for k, v in weap_ev_team.get((ev, wn), {}).items():
                    m = merged.setdefault(k, {"dmg": 0.0, "hits": 0.0, "kills": 0})
                    m["dmg"] += v["dmg"]
                    m["hits"] += v["hits"]
                    m["kills"] += v["kills"]
            uses = len(merged)
            if uses < 5:
                continue
            tot_k = sum(v["kills"] for v in merged.values())
            tot_d = sum(v["dmg"] for v in merged.values())
            any_booyah = sum(1 for k in merged if team_match_res.get(k, (6, False))[1])
            kill_keys = [k for k, v in merged.items() if v["kills"] > 0]
            kill_booyah = sum(1 for k in kill_keys if team_match_res.get(k, (6, False))[1])
            kill_top3 = sum(1 for k in kill_keys if team_match_res.get(k, (6, False))[0] <= 3)
            avg_pl_k = (sum(team_match_res.get(k, (6, False))[0] for k in kill_keys) / len(kill_keys)) if kill_keys else 6.0
            theme_weapons[wn] = {
                "slot": WEAPON_SLOT.get(wn, "rifle"),
                "kills": tot_k,
                "dmg": round(tot_d),
                "uses": uses,
                "kUses": len(kill_keys),
                "wrAny": round(any_booyah / uses * 100, 2),
                "wrKill": round(kill_booyah / len(kill_keys) * 100, 2) if kill_keys else 0.0,
                "top3Kill": round(kill_top3 / len(kill_keys) * 100, 2) if kill_keys else 0.0,
                "avgPlKill": round(avg_pl_k, 2),
            }

        result["themes"][tid] = {
            "events": sorted(primary_evs),
            "players": matched_players,
            "teams": matched_teams,
            "weapons": dict(sorted(theme_weapons.items(), key=lambda x: -x[1]["kills"])),
        }
        print(f"Theme {tid}: matched {len(matched_players)}/{len(td.get('players', []))} players, {len(matched_teams)}/{len(td.get('teams', []))} teams, {len(theme_weapons)} weapons")

    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Saved {OUT_PATH} ({os.path.getsize(OUT_PATH):,} bytes)")


if __name__ == "__main__":
    main()
