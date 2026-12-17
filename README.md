# Commissioner tools

Stuff I use to help commission my dynasty league.

So far just a form that manages conditional trades. 
IE "I trade you Justin Jefferson for a first round pick next year AND if he finishes the season as a top 5 WR your first pick the year afer."

Designed to spare me tracking this manually and condition checking at the end of the season.

The form's second tab, the **pick board**, shows who holds every rookie pick for the next three drafts,
replayed from the filed trades: where each acquired pick came from, and which ones ride on a pending condition.

The third tab, **Jack's trade block**, is a guy in a trench coat. What's in the coat comes from `config/forsale.json`
(ESPN player ids and asking prices, plus the punter in the pocket lint); rebuild with `python3 scripts/build_form.py --photos` after changing it.

The fourth tab, **Commish**, opens with the commissioner password. It lists every filed trade with **Edit**, which loads the trade back into
the form to correct, and **Delete**. Every correction is logged with the version it replaced, and
any of them can be put back from the log.

Anyone with the link can look at the other three tabs. Changing anything asks for a password at the moment
you lock it in: the league password to file a trade, and the separate commissioner password (the
worker's `COMMISSIONER_PASSWORD` secret) to edit, delete or restore one,
even with the Commish tab already open. The worker checks both; the page doesn't remember either.
