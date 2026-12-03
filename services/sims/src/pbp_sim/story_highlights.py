"""Summarize recorded plays without inventing unrecorded return yardage."""
def describe(row, players):
    names={str(p["player_id"]):p["player_name"] for p in players}
    qbs={p["team"]:p["player_name"] for p in players if p.get("is_starting_qb")}
    event=row["event"]; yards=row["yards"]; team=row["team"]
    receiver=names.get(str(row.get("receiver_id")))
    rusher=names.get(str(row.get("rusher_id")))
    if event=="punt":
        return f"{team} punts"  # yards is NOT punt distance in the frozen trace.
    if event=="interception":
        return f"{qbs.get(team,team)} throws an interception"
    if event.startswith("field_goal"):
        return f"{team} {'makes' if event.endswith('made') else 'misses'} a {row['yardline']+17:.0f}-yard field goal"
    if receiver: text=f"{receiver} gains {yards:g} yards on a catch"
    elif rusher: text=f"{rusher} runs for {yards:g} yards"
    else: text=f"{team}: {event.replace('_',' ')}"
    if event=="touchdown": text+=" for a touchdown"
    if event=="fumble": text+=" and loses a fumble"
    if row["down"]==4: text+=" on fourth down"
    return text


def select_highlights(log,players,limit=6):
    rows=log.to_dict("records"); groups=[]; current=[]; prior=None; last_leader=0
    for r in rows:
        if prior and (r["team"]!=prior["team"] or (prior["quarter"]==2 and r["quarter"]==3)
                      or (prior["quarter"]==4 and r["quarter"]==5) or prior["event"] in
                     ("touchdown","field_goal_made","field_goal_missed","punt","interception","fumble","safety")):
            groups.append(current); current=[]
        current.append(r); prior=r
    if current: groups.append(current)
    candidates=[]; mandatory=[]
    for drive in groups:
        texts=[]; priority=0
        for r in drive:
            seconds=int(r["clock_before"] if r["quarter"]==5 else (r["clock_before"]-1)%900+1)
            r["clock"]=f"Q{r['quarter']} {seconds//60}:{seconds%60:02d}"
            diff=r["home_score"]-r["away_score"]; leader=(diff>0)-(diff<0)
            if leader and leader!=last_leader:
                r["lead_change"]=True; priority+=20
                mandatory.append(drive)
            if leader: last_leader=leader
            if r["event"]=="touchdown": priority+=8
            if r["event"] in ("interception","fumble"): priority+=10
            if r["down"]==4 and r["event"] not in ("punt","field_goal_made","field_goal_missed","penalty_no_play"): priority+=6
            if r["event"].startswith("field_goal") and (r["yardline"]+17>=50 or r["event"].endswith("missed")): priority+=5
        if priority: candidates.append((priority,drive))
    chosen=[]
    for drive in mandatory:
        if drive not in chosen: chosen.append(drive)
    # Guarantee a scoring drive from each team when one exists.
    for team in dict.fromkeys(r["team"] for r in rows):
        options=[(score,d) for score,d in candidates if d[-1]["team"]==team
                 and any(r["event"] in ("touchdown","field_goal_made") for r in d)]
        if options:
            drive=max(options,key=lambda x:sum(max(0,r["yards"]) for r in x[1]
                      if r["event"] in ("run","complete","scramble","touchdown")))[1]
            if drive not in chosen: chosen.append(drive)
    # Include the drive that established the winner's eventual winning score.
    if rows and rows[-1]["home_score"]!=rows[-1]["away_score"]:
        winner_side="home" if rows[-1]["home_score"]>rows[-1]["away_score"] else "away"
        loser_side="away" if winner_side=="home" else "home"
        target=rows[-1][loser_side+"_score"]
        prior_score=0
        for drive in groups:
            score=drive[-1][winner_side+"_score"]
            if prior_score<=target<score:
                if drive not in chosen:chosen.append(drive)
                break
            prior_score=score
    if candidates:
        deciding=candidates[-1][1]
        if deciding not in chosen: chosen.append(deciding)
    for _,drive in sorted(candidates,key=lambda x:-x[0]):
        if len(chosen)>=limit: break
        if drive not in chosen: chosen.append(drive)
    result=[]
    for drive in sorted(chosen,key=lambda d:d[0]["step"]):
        end=drive[-1]
        notable=[r for r in drive if r["event"] in ("touchdown","interception","fumble")
                 or r.get("lead_change") or (r["down"]==4 and r["event"]!="penalty_no_play")]
        biggest=max(drive,key=lambda r:r["yards"] if r["event"] in ("run","complete","scramble") else -999)
        if biggest["yards"]>=15 and biggest not in notable: notable.insert(0,biggest)
        if not notable: notable=[end]
        text="; ".join(f"{r['clock']} — {describe(r,players)}" for r in sorted(notable,key=lambda r:r["step"]))
        result.append(dict(end,description=text,priority=1))
    while len(result)>limit:
        first,second=result[-2:]
        result[-2:]=[dict(second,description=first["description"]+
                          f" (score {first['away_score']}–{first['home_score']}); "+second["description"])]
    return result
