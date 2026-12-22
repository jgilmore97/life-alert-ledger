"""
Inject live league data into the trade form and write docs/index.html.

Usage:  python scripts/build_form.py
        python scripts/draft_order.py first, to update the draft order at the top of the pick board
        python scripts/build_form.py --photos    also download any missing trade block headshots

The Jack's trade block tab reads config/forsale.json: ESPN player ids and asking prices, in the order
shown. "lint" is the player behind the Pocket Lint button; his rank is typed in by hand. After adding a player, run once with --photos and commit the new picture.
"""
from __future__ import annotations

import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

HEAD = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<style>
  html { color-scheme: light dark; }
  body { margin: 0; font: 14px system-ui, sans-serif; }
  img { max-width: 100%; }
  [hidden] { display: none !important; }
</style>
</head>
<body>
"""
FOOT = "\n</body>\n</html>\n"


HEADSHOT = "https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/{}.png&w=350&h=254"


def for_sale(players: list[dict]) -> dict:
    """config/forsale.json, with team and position filled in from players.json. An entry can
    give its own pos and team instead, for someone who isn't in there."""
    by_id = {str(p["id"]): p for p in players}

    def item(o: dict) -> dict:
        known = by_id.get(str(o["id"]), {})
        out = {**{k: known[k] for k in ("name", "pos", "team") if k in known}, **o}
        if not (out.get("pos") and out.get("team")):
            raise SystemExit(f"config/forsale.json: {o['id']} isn't in config/players.json; give it a pos and team")
        photo = ROOT / "docs" / "forsale" / f"{o['id']}.png"
        if not photo.exists():
            if "--photos" not in sys.argv:
                raise SystemExit(f"No photo for {out['name']}. Run: python3 scripts/build_form.py --photos")
            photo.write_bytes(urllib.request.urlopen(HEADSHOT.format(o["id"]), timeout=20).read())
        return out

    block = json.loads((ROOT / "config" / "forsale.json").read_text())
    return {"coat": [item(o) for o in block["coat"]], "lint": item(block["lint"])}


def main() -> None:
    cfg = json.loads((ROOT / "config" / "site.json").read_text())
    managers = json.loads((ROOT / "config" / "managers.json").read_text())
    players = json.loads((ROOT / "config" / "players.json").read_text())
    # scripts/draft_order.py writes it; without it the pick board leaves the draft order out.
    order_file = ROOT / "config" / "draft_order.json"
    draft_order = json.loads(order_file.read_text()) if order_file.exists() else None

    season = cfg["season"]
    pick_years = [season + n for n in range(1, cfg["pick_years_out"] + 1)]

    # `owned` only drove the fetch-time sort; the array order already encodes it.
    slim = [{"id": p["id"], "name": p["name"], "pos": p["pos"], "team": p["team"]} for p in players]

    # espn_owner_id is a manager's SWID cookie and this repo is public. fetch_league_data
    # no longer writes the field; stripping it here is the backstop.
    public_managers = [{k: v for k, v in m.items() if k != "espn_owner_id"} for m in managers]

    html = (ROOT / "form" / "trade_form.template.html").read_text()
    subs = {
        "__MANAGERS_JSON__": json.dumps(public_managers, separators=(",", ":")),
        "__PLAYERS_JSON__": json.dumps(slim, separators=(",", ":")),
        "__PICK_YEARS__": json.dumps(pick_years),
        "__SEASON__": str(season),
        "__ENDPOINT__": json.dumps(cfg.get("endpoint")),
        "__REG_WEEKS__": str(cfg["regular_season_weeks"]),
        "__MAX_WEEK__": str(cfg["max_week"]),
        "__FORSALE_JSON__": json.dumps(for_sale(players), separators=(",", ":")),
        "__DRAFT_ORDER_JSON__": json.dumps(draft_order, separators=(",", ":")),
    }
    for token, value in subs.items():
        if token not in html:
            raise SystemExit(f"Template is missing placeholder {token}")
        html = html.replace(token, value)

    site = ROOT / "docs"
    site.mkdir(exist_ok=True)
    page = site / "index.html"
    page.write_text(HEAD + html + FOOT)
    (site / "robots.txt").write_text("User-agent: *\nDisallow: /\n")
    (site / ".nojekyll").write_text("")

    print(f"built docs/index.html ({page.stat().st_size / 1024:.0f} KB)")
    print(f"  managers   : {sum(m['claimed'] for m in managers)} claimed of {len(managers)}")
    print(f"  players    : {len(slim)}")
    print(f"  pick years : {pick_years} x rounds 1-{cfg['rookie_draft_rounds']}")
    print(f"  weeks      : regular season 1-{cfg['regular_season_weeks']}, playoffs to {cfg['max_week']}")
    print(f"  draft order: " + (f"{draft_order['draft_year']}, odds as of {draft_order['as_of']}" if draft_order
                                   else "none (run scripts/draft_order.py)"))
    print(f"  endpoint   : {cfg.get('endpoint') or 'NOT SET — form runs in copy-only mode'}")


if __name__ == "__main__":
    main()
