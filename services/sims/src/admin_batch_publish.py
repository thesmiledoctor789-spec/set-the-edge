"""Owner-confirmed, retained preview; each game uses the existing official writer."""
import copy
from datetime import datetime, timezone, timedelta
from uuid import uuid4
from psycopg.types.json import Jsonb
import pandas as pd
from src import simlab, simlab_store as db, workflow_store as queue
from src.final_identity import reasons
from src.market_freshness import reason as market_reason
from src.prediction_log import kickoff_time


def blockers(bundle, game, snapshot, inputs, saved, quote, *, locked=False, now=None):
    now = now or datetime.now(timezone.utc)
    result = []
    if locked:
        result.append("Already published")
    ko = kickoff_time(game)
    if ko is None or ko <= now:
        result.append("Game has started or kickoff is unavailable")
    result.extend(reasons(bundle["bundle_id"], snapshot or {}, inputs, saved))
    if not saved:
        result.append("No saved simulation exists")
    result.extend(bundle.get("errors") or [])
    stale = market_reason(quote, now=now)
    if stale:
        result.append(stale)
    return result


def preview(service, bundle, season, week):
    if (season, week) != (bundle["season"], bundle["week"]):
        raise ValueError("Select the published bundle's season/week before publishing")
    from src.admin_lock_authority import require_current_final
    from src.simlab_market import quotes
    from src.public_publish import snapshot as publication_snapshot
    fixtures = bundle["fixtures"]
    markets = {r["game_id"]: r for r in quotes(bundle, fixtures).to_dict("records")}
    locked = {r["game_id"] for r in db.picks()}
    saved = service.saved(list(fixtures.game_id))
    ready, not_ready, approved = [], [], []
    for _, game in fixtures.iterrows():
        gid = game.game_id
        row = dict(game_id=gid, home_team=game.home_team, away_team=game.away_team,
                   kickoff=kickoff_time(game))
        try:
            inputs = service.defaults(bundle, gid)
            final = (queue.latest_official(gid) or {}).get("result") or {}
            errors = blockers(bundle, game, final, inputs, saved.get(gid),
                              markets.get(gid, {}), locked=gid in locked)
            if errors:
                raise ValueError("; ".join(errors))
            require_current_final(bundle, gid, inputs)
            review = simlab.lock_review(bundle, gid, inputs, publication=True)
            # Use the public writer's exact presentation, not a second pick rule.
            quote = markets[gid]
            public = publication_snapshot(game, dict(results=review["result"], inputs=inputs,
                saved_at=final["simmed_at"], tier="Unlocked"), line_history=[dict(
                    timestamp=quote.get("odds_pull_timestamp"),
                    spread=quote.get("consensus_spread"), total=quote.get("consensus_total"),
                    home_moneyline=quote.get("consensus_home_moneyline"),
                    away_moneyline=quote.get("consensus_away_moneyline"))])
            from src.official_public import evaluate
            picks = [dict(market=k, pick=v.get("pick"), line=(
                          quote.get("consensus_home_moneyline" if v.get("pick") == game.home_team
                                    else "consensus_away_moneyline") if k == "winner" else v.get("market")),
                          tag=v.get("tag", v.get("strength")))
                     for k, v in evaluate(public)["picks"].items() if k in ("spread", "total", "winner")]
            ready.append(dict(**row, qbs=inputs["qbs"], picks=picks, final_time=final["simmed_at"]))
            from src.market_freshness import identity as market_identity
            approved.append(dict(game_id=gid, inputs=inputs, simmed_at=final["simmed_at"],
                review={**{k: review[k] for k in ("identity", "token")},
                        "market": market_identity(quote), "bundle_id": bundle["bundle_id"]}))
        except (ValueError, RuntimeError) as exc:
            not_ready.append(dict(**row, reasons=[str(exc)]))
    identifier = str(uuid4())
    phrase = f"PUBLISH {len(ready)} PICKS"
    payload = db.safe_json(dict(bundle_id=bundle["bundle_id"], ready=approved,
        season=season, week=week, confirmation_phrase=phrase,
        expires_at=(datetime.now(timezone.utc)+timedelta(minutes=15)).isoformat()))
    with db.connect() as conn:
        conn.execute("INSERT INTO ledger_settings(name,payload) VALUES(%s,%s)",
                     ("publish_preview:"+identifier, Jsonb(payload)))
    return dict(preview_id=identifier, confirmation_phrase=phrase, ready=ready, not_ready=not_ready)


def retained(identifier):
    try:
        from uuid import UUID
        identifier = str(UUID(identifier))
    except (ValueError, TypeError, AttributeError):
        raise ValueError("Open a new publish preview first") from None
    with db.connect() as conn:
        row = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s",
                           ("publish_preview:"+identifier,)).fetchone()
    if not row or datetime.fromisoformat(row["payload"]["expires_at"]) < datetime.now(timezone.utc):
        raise ValueError("Publish preview expired. Open a new preview and confirm again.")
    return row["payload"]


def enqueue(command):
    data = retained(command.get("preview_id"))
    if command.get("confirmed") is not True or command.get("confirmation") != data["confirmation_phrase"]:
        raise ValueError("Type the exact confirmation phrase shown in the preview")
    if not data["ready"]:
        raise ValueError("No ready games in this preview")
    return dict(job_id=queue.enqueue("admin", data["season"], data["week"],
        slot="publish-all:"+command["preview_id"],
        payload=dict(admin_action="publish_all_ready", preview_id=command["preview_id"],
                     confirmed=True, confirmation=command["confirmation"])))


def execute(job):
    from src.publish_model import load_model, model_manifest
    from src.admin_lock_authority import require_current_final
    from src.official_public import guarded_publish
    from src.simlab_market import quotes
    from src.market_freshness import require as require_fresh
    data = retained(job["payload"].get("preview_id"))
    if not job["payload"].get("confirmed") or job["payload"].get("confirmation") != data["confirmation_phrase"]:
        raise ValueError("Batch publication requires its exact typed confirmation")
    results = list((job.get("result") or {}).get("games") or [])
    finished = {r["game_id"] for r in results}
    b = load_model()
    for item in data["ready"]:
        gid = item["game_id"]
        if gid in finished:
            continue
        try:
            if b["bundle_id"] != data["bundle_id"] or model_manifest()["sha256"] != data["bundle_id"]:
                raise ValueError("Bundle changed since preview. Review a new preview.")
            # Re-read durable overrides, never trust the retained form alone.
            current = simlab.default_inputs(b, gid, weather_snapshot=item["inputs"]["weather"])
            current["weather"] = copy.deepcopy(item["inputs"]["weather"])
            weather = db.weather(gid)
            if weather and str(weather.get("source", "")).lower().startswith("manual"):
                current["weather"].update(weather)
            current.update({k: item["inputs"].get(k) for k in ("manual_spread", "manual_total")})
            with db.connect() as conn:
                preference = conn.execute("SELECT payload FROM ledger_settings WHERE name=%s",
                    ("admin_comparison:"+gid,)).fetchone()
            pref = (preference or {}).get("payload") or {}
            if pref and pref.get("base_simmed_at") == item.get("simmed_at"):
                current.update({k: pref.get(k) for k in ("manual_spread", "manual_total")})
            from src.final_identity import changes
            changed = changes(item["inputs"], current)
            if changed:
                raise ValueError("Saved inputs changed since preview: "+"; ".join(changed))
            require_current_final(b, gid, current)
            if gid in {r["game_id"] for r in db.picks()}:
                raise ValueError("Already published since preview; left unchanged")
            game = simlab.fixture(b, gid)
            require_fresh(quotes(b, pd.DataFrame([game])).iloc[0].to_dict())
            guarded_publish(b, gid, current, item["review"])
            row = dict(game_id=gid, status="published", message="Published")
        except Exception as exc:
            from src.workflow_worker import redact
            row = dict(game_id=gid, status="failed", message=redact(str(exc)) or type(exc).__name__)
        results.append(row)
        queue.update(job["id"], progress=len(results)/len(data["ready"]), result=dict(games=results))
    published = sum(r["status"] == "published" for r in results)
    return dict(games=results, published=published, failed=len(results)-published,
                message=f"Published {published} games; {len(results)-published} failed. See per-game results.")
