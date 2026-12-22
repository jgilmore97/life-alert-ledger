"""
The next rookie draft's order, with odds for the slots the regular season hasn't settled -> config/draft_order.json.

Usage:  python3 scripts/draft_order.py      then python3 scripts/build_form.py

The pick board shows it at the top. The forecast comes from the roster value lab, which already plays
the season out for its Pick odds tab: refresh that first (FantasyWork/roster-value-lab, `./refresh.sh`, or just
`fetch_live.py` then `pick_odds.py`). This reads its pick_odds.json, each team's score distribution for
every week left, and plays the rest of the regular season out the same way the lab's page does.

Draft rules (the lab's, same order every round):
  - picks 1-6: the teams that miss the playoffs, worst record first, fewer points breaking ties
  - picks 7-10: the playoffs. The semifinal losers pick 7 and 8 (fewer regular-season points picks 7th),
    the runner-up 9th, the champion 10th. These get no odds: the page names the playoff field and the
    semifinal pairings instead.

Stdlib only, so it runs anywhere. Team ids and odds are all it writes, which is safe in this public repo.
"""
from __future__ import annotations

import datetime as dt
import json
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LAB = ROOT.parent / "FantasyWork" / "roster-value-lab" / "pick_odds.json"
OUT = ROOT / "config" / "draft_order.json"
SIMS = 20000


def simulate(po: dict, sims: int = SIMS, seed: int = 2027):
    """Play the regular-season games left `sims` times. Returns (slot counts by team, playoff counts, seeds if settled)."""
    ids = list(po["teams"])
    n, npo = len(ids), po["npo"]
    rng = random.Random(seed)
    slot_n = {i: [0] * (n + 1) for i in ids}
    in_po = dict.fromkeys(ids, 0)
    seedings = set()
    # Points already on the board in the week under way can't come off (the lab's normal draw can dip below them).
    floor = {i: (po.get("now") or {}).get(i, {}).get("locked", float("-inf")) for i in ids}

    def score(i: str, w: int) -> float:
        x = po["mu"][i][str(w)] + po["sd_w"][i][str(w)] * rng.gauss(0, 1)
        return max(x, floor[i]) if w == po["week"] else x

    for _ in range(sims):
        wins = {i: po["teams"][i]["w"] for i in ids}
        pf = {i: po["teams"][i]["pf"] for i in ids}
        for g in po["games"]:
            sa, sb = score(g["a"], g["w"]), score(g["b"], g["w"])
            pf[g["a"]] += sa
            pf[g["b"]] += sb
            wins[g["a"] if sa > sb else g["b"]] += 1
        order = sorted(ids, key=lambda i: (-wins[i], -pf[i]))      # seeds: wins, then points
        for j, i in enumerate(order):
            if j < npo:
                in_po[i] += 1
            else:
                slot_n[i][n - j] += 1                               # worst record (then fewest points) picks 1st
        seedings.add(tuple(order[:npo]))
    return slot_n, in_po, (list(seedings.pop()) if len(seedings) == 1 else None)


def main() -> None:
    if not LAB.exists():
        raise SystemExit(f"No pick odds at {LAB}. Run the roster value lab's fetch_live.py and pick_odds.py first.")
    po = json.loads(LAB.read_text())
    managers = {m["id"] for m in json.loads((ROOT / "config" / "managers.json").read_text())}
    if set(po["teams"]) != managers:
        raise SystemExit(f"The lab's teams {sorted(po['teams'])} don't match config/managers.json {sorted(managers)}")

    site = json.loads((ROOT / "config" / "site.json").read_text())
    ids, n, npo = list(po["teams"]), len(po["teams"]), po["npo"]
    slot_n, in_po, seeds = simulate(po)

    record = []
    for k in range(1, n - npo + 1):
        odds = sorted(({"id": i, "p": round(slot_n[i][k] / SIMS, 4)} for i in ids if slot_n[i][k]), key=lambda o: -o["p"])
        record.append({"slot": k, "odds": odds})
    out = {
        "draft_year": site["season"] + 1,
        "generated_at": dt.datetime.now().astimezone().isoformat(timespec="seconds"),
        "as_of": po["fetched_at"],
        "week": po["week"],
        "reg_weeks": po["reg"],
        "games_left": len(po["games"]),
        "sims": SIMS,
        "teams": n,
        "record_slots": record,
        # Who can still make the playoffs, without odds: the page doesn't put numbers on playoff slots.
        "field": {"in": [i for i in ids if in_po[i] == SIMS], "maybe": [i for i in ids if 0 < in_po[i] < SIMS]},
        "seeds": seeds,
    }
    OUT.write_text(json.dumps(out, indent=1) + "\n")

    print(f"draft order {out['draft_year']}: lab odds as of {po['fetched_at']}, week {po['week']}, "
          f"{len(po['games'])} regular-season games left, {SIMS} finishes -> {OUT.relative_to(ROOT)}")
    for s in record:
        print(f"  {s['slot']:2}  " + "  ".join(f"{o['id']} {o['p']:.1%}" for o in s["odds"]))
    print(f"  playoffs: in {out['field']['in']}, maybe {out['field']['maybe']}" + (f", seeds {seeds}" if seeds else ""))


if __name__ == "__main__":
    main()
