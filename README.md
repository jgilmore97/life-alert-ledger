# Commissioner tools

Stuff I use to help commission my dynasty league.

So far just a form that manages conditional trades. 
IE "I trade you Justin Jefferson for a first round pick next year AND if he finishes the season as a top 5 WR your first pick the year afer."

Designed to spare me tracking this manually and condition checking at the end of the season.

The form's second tab, the **pick board**, shows who holds every rookie pick for the next three drafts,
replayed from the filed trades: where each acquired pick came from, and which ones ride on a pending condition.

The third tab, **Commish**, is behind a separate commissioner password (the worker's
`COMMISSIONER_PASSWORD` secret, checked server-side). It lists every filed trade with **Edit**,
which loads the trade back into the form to correct, and **Delete**. Every correction is logged
with the version it replaced, and any of them can be put back from the log.
