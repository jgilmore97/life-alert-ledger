# Commissioner tools

Stuff I use to help commission my dynasty league.

So far just a form that manages conditional trades. 
IE "I trade you Justin Jefferson for a first round pick next year AND if he finishes the season as a top 5 WR your first pick the year afer."

Designed to spare me tracking this manually and condition checking at the end of the season.

The form's second tab, the **pick board**, shows who holds every rookie pick for the next three drafts,
replayed from the filed trades: where each acquired pick came from, and which ones ride on a pending condition.
At the top is next year's **draft order**. Picks 1–6 (the teams that miss the playoffs) carry a percentage while the
regular season can still move them; picks 7–10 are decided in the playoffs and get no odds, just the field or the semifinal pairings.
The odds come from the roster value lab's season forecast (`FantasyWork/roster-value-lab/pick_odds.json`). To update them, refresh the lab
(its `fetch_live.py` then `pick_odds.py`), then run `python3 scripts/draft_order.py` and `python3 scripts/build_form.py`, and commit
`config/draft_order.json` with `docs/index.html`. The page shows when the odds were taken.

The third tab, **Jack's trade block**, is a guy in a trench coat. What's in the coat comes from `config/forsale.json`
(ESPN player ids and asking prices, plus the punter in the pocket lint); rebuild with `python3 scripts/build_form.py --photos` after changing it.

A condition can be a stat or standings result, settled from ESPN's numbers, or something that just happens
(a player declares for the draft, retires), which the commissioner marks with one click. Each answer either
lets the trade stand, **undoes the whole trade**, or moves extra picks or FAAB. FAAB is traded by the season
(e.g. "$10 of 2027 FAAB"). ESPN can't trade it, so the pick board's **FAAB owed** table is what the
commissioner applies when each season's budgets reset.

The fourth tab, **Commish**, opens with the commissioner password. It lists every filed trade with **It happened** / **It didn't** on any undecided condition, **Edit**, which loads the trade back into
the form to correct, and **Delete**. Every correction is logged with the version it replaced, and
any of them can be put back from the log.

Anyone with the link can look at the other three tabs. Changing anything asks for a password at the moment
you lock it in: the league password to file a trade, and the separate commissioner password (the
worker's `COMMISSIONER_PASSWORD` secret) to edit, delete or restore one,
even with the Commish tab already open. The worker checks both; the page doesn't remember either.
