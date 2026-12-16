"""The only books Sunday Ledger takes odds from (Joe's rule, Nov 26 2026).

One list for the paid request, for what is saved from a pull, and for what the
props, TD card and prop sheet read back. The keys are The Odds API's bookmaker keys.
"""
ALLOWED = {"draftkings": "DK", "fanduel": "FD", "betmgm": "MGM", "fanatics": "FAN", "kalshi": "KALSHI"}
# Sent as the API's `bookmakers` filter: it overrides `regions`, reaches Kalshi
# (an exchange, outside the "us" region) and up to ten books bill as one region.
REQUEST = ",".join(ALLOWED)


def key(book):
    return "".join(ch for ch in str(book or "").lower() if ch.isalnum())


def allowed(book):
    return key(book) in ALLOWED
