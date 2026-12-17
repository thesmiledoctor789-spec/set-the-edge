"""Data-driven replay encoder, not a forecast or a hand-authored game script."""
from pathlib import Path
import io
import math
import shutil
import subprocess
import tempfile
import textwrap
import numpy as np
from PIL import Image,ImageDraw,ImageFont

WIDTH=HEIGHT=1080
FONT="/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"


def font(size):return ImageFont.truetype(FONT,size)


def mark(image,x,y,size=72):
    """The Set the Edge app icon: cream X's and O's and an orange route arrow on green.

    Same drawing as artifacts/sunday-ledger-public/public/set-the-edge-icon.svg. Drawn at
    four times the size and scaled down so the edges are smooth, then pasted onto the frame.
    """
    q=4;n=size*q;icon=Image.new("RGBA",(n,n),(0,0,0,0));d=ImageDraw.Draw(icon);k=n/40
    d.rounded_rectangle((0,0,n-1,n-1),radius=9*k,fill="#163F33")
    u=lambda v:(4.5+.775*v)*k;w=.775*k
    def stroke(points,color,width):
        d.line([(u(px),u(py)) for px,py in points],fill=color,width=round(width*w),joint="curve")
        for px,py in (points[0],points[-1]):
            r=width*w/2;d.ellipse((u(px)-r,u(py)-r,u(px)+r,u(py)+r),fill=color)
    for cx,cy in ((6.5,18.5),(14.5,10.5),(25,6.5)):
        stroke([(cx-2.7,cy-2.7),(cx+2.7,cy+2.7)],"#FCF9F1",2.7);stroke([(cx+2.7,cy-2.7),(cx-2.7,cy+2.7)],"#FCF9F1",2.7)
    for cx,cy in ((8.5,29),(17,22.5),(26,18)):
        r=3.1+1.35;d.ellipse((u(cx-r),u(cy-r),u(cx+r),u(cy+r)),outline="#FCF9F1",width=round(2.7*w))
    curve=[((1-t)**2*13+2*(1-t)*t*31+t*t*34,(1-t)**2*36.5+2*(1-t)*t*35.5+t*t*14) for t in np.linspace(0,1,40)]
    stroke(curve,"#D9652A",3.2)
    d.polygon([(u(34.2),u(5.5)),(u(39.2),u(15.1)),(u(28),u(13.7))],fill="#D9652A")
    icon=icon.resize((size,size),Image.LANCZOS);image.paste(icon,(x,y),icon)


TEAM_COLORS={"ARI":"#97233F","ATL":"#A71930","BAL":"#241773","BUF":"#00338D","CAR":"#0085CA",
"CHI":"#0B162A","CIN":"#FB4F14","CLE":"#311D00","DAL":"#041E42","DEN":"#FB4F14","DET":"#0076B6",
"GB":"#203731","HOU":"#03202F","IND":"#002C5F","JAX":"#006778","KC":"#E31837","LV":"#2B2B2B",
"LAC":"#0080C6","LA":"#003594","LAR":"#003594","MIA":"#008E97","MIN":"#4F2683","NE":"#002244",
"NO":"#9F8958","NYG":"#0B2265","NYJ":"#125740","PHI":"#004C54","PIT":"#2B2B2B","SF":"#AA0000",
"SEA":"#002244","TB":"#D50A0A","TEN":"#0C2340","WAS":"#5A1414"}
STAT_WORD={"passing_yards":"pass yd","receiving_yards":"rec yd","rushing_yards":"rush yd"}
FX0,FX1=150,930  # goal lines; away end zone left, home end zone right
YD=(FX1-FX0)/100


def field_pos(row,story):
    """Absolute 0..100 from away goal line. yardline = distance to opponent goal."""
    y=float(row["yardline"])
    return 100-y if row["team"]==story["away"] else y


def side_label(pos,story):
    pos=round(pos)
    if pos==50:return "50"
    return f"{story['away']} {pos}" if pos<50 else f"{story['home']} {100-pos}"


def panel_text(p,value):
    text=f"{p['player_name']} {value:.0f} {STAT_WORD[p['stat']]}"
    if p.get("official_median") is not None:text+=f" · median {float(p['official_median']):.0f}"
    return text


def fit_font(draw,text,width,size=20,minimum=11):
    while size>minimum and draw.textlength(text,font=font(size))>width:size-=1
    return font(size)


def panel(story):
    rows=story.get("panel_players")
    if rows is None:
        from src.pbp_sim.story_selection import panel_players
        rows=panel_players(story["official"],story["home"],story["away"])
    return list(rows)


def frame(story,row,progress,elapsed,duration):
    image=Image.new("RGB",(WIDTH,HEIGHT),"#F3F1E7");d=ImageDraw.Draw(image)
    mark(image,44,30)
    d.text((136,42),"SET THE EDGE",font=font(34),fill="#1E3A2F")
    d.text((44,112),"One representative simulated game",font=font(27),fill="#1E3A2F")
    d.rounded_rectangle((40,160,1040,300),radius=18,fill="#1E3A2F")
    d.text((74,174),f"{story['away']}  {row['away_score']}     -     {story['home']}  {row['home_score']}",
           font=font(52),fill="#F3F1E7")
    seconds=int(row["clock_before"] if row["quarter"]==5 else (row["clock_before"]-1)%900+1)
    los=field_pos(row,story);sign=1 if row["team"]==story["away"] else -1
    goal_to_go=float(row["distance"])>=float(row["yardline"])
    dd=f"{row['down']}&{'Goal' if goal_to_go else format(float(row['distance']),'g')}"
    d.text((75,250),f"Q{row['quarter']}  {seconds//60}:{seconds%60:02d}   |   {row['team']} ball   |   {dd} at {side_label(los,story)}",
           font=font(25),fill="#F3F1E7")
    # Field
    top,bot=330,590
    d.rectangle((FX0,top,FX1,bot),fill="#285941")
    for team,x0,x1 in ((story["away"],60,FX0),(story["home"],FX1,1020)):
        d.rectangle((x0,top,x1,bot),fill=TEAM_COLORS.get(team,"#3D4A3F"))
        tile=Image.new("RGBA",(bot-top,60),(0,0,0,0));td=ImageDraw.Draw(tile)
        f=font(40);w=td.textlength(team,font=f);td.text(((bot-top-w)/2,6),team,font=f,fill="#F3F1E7")
        tile=tile.rotate(90 if x0==60 else -90,expand=True)
        image.paste(tile,(int((x0+x1)/2-30),top),tile)
    for yard in range(0,101,10):
        x=FX0+yard*YD
        d.line((x,top,x,bot),fill="#A9BAAA",width=3 if yard in (0,100) else 2)
        if yard not in (0,100):
            t=str(min(yard,100-yard));w=d.textlength(t,font=font(18))
            d.text((x-w/2,top+6),t,font=font(18),fill="#F3F1E7");d.text((x-w/2,bot-26),t,font=font(18),fill="#F3F1E7")
    lx=FX0+los*YD
    d.line((lx,top,lx,bot),fill="#5FA8E8",width=4)  # line of scrimmage
    if not goal_to_go and row["event"] not in ("punt","field_goal_made","field_goal_missed"):
        fx=FX0+np.clip(los+sign*float(row["distance"]),0,100)*YD
        d.line((fx,top,fx,bot),fill="#F2D21B",width=5)
    # Direction arrow
    ay=top-14;ax=lx;tip=ax+sign*70
    d.line((ax,ay,tip,ay),fill="#1E3A2F",width=4)
    d.polygon([(tip+sign*14,ay),(tip,ay-9),(tip,ay+9)],fill="#1E3A2F")
    start=los;end=np.clip(start+sign*float(row["yards"]),0,100)
    if row["event"]=="touchdown":end=100 if sign>0 else 0
    if row["event"] in ("punt","field_goal_made","field_goal_missed"):end=start
    pos=start+(end-start)*(progress*progress*(3-2*progress))
    x=FX0+pos*YD;by=(top+bot)/2
    d.line((lx,by,x,by),fill="#EAC69D",width=8)
    d.ellipse((x-18,by-13,x+18,by+13),fill="#C8643B",outline="#F3F1E7",width=3)
    from src.pbp_sim.story_highlights import describe
    event=f"{dd} at {side_label(los,story)}: "+describe(row,story["official"]["players"])
    for i,line in enumerate(textwrap.wrap(event,width=66)[:2]):
        d.text((44,606+i*31),line,font=font(25),fill="#1E3A2F")
    d.text((44,676),"REPLAY STAT · official median beside it",font=font(20),fill="#5B655C")
    values={(str(r["player_id"]),r["stat"]):float(r["value"]) for r in row.get("player_stats",[])}
    players=panel(story)
    for c,team in enumerate((story["away"],story["home"])):
        rows=[p for p in players if p["team"]==team][:4]
        d.text((44+c*510,708),team,font=font(21),fill=TEAM_COLORS.get(team,"#1E3A2F"))
        for i,p in enumerate(rows):
            v=values.get((str(p["player_id"]),p["stat"]),0.)
            text=panel_text(p,v)
            d.text((44+c*510,742+i*44),text,font=fit_font(d,text,480),fill="#1E3A2F")
    d.text((44,932),"One game isn't a prediction. The percentages are the signal.",font=font(22),fill="#1E3A2F")
    d.text((44,975),"Probabilities: 10,000 full-game simulations. Data: nflverse, 2026.",
           font=font(20),fill="#5B655C")
    d.rectangle((44,1030,1036,1036),fill="#D6D9CD")
    d.rectangle((44,1030,44+992*elapsed/duration,1036),fill="#C8643B")
    return image


def render(story,destination,duration=54,fps=20):
    if not 45<=duration<=60:raise ValueError("Replay duration must be 45–60 seconds")
    destination=Path(destination);destination.parent.mkdir(parents=True,exist_ok=True)
    rows=story["play_log"].to_dict("records")
    weights=np.array([5 if r["event"] in ("touchdown","interception","fumble","safety") else
                      3 if r["down"]==4 or "field_goal" in r["event"] else 1 for r in rows],float)
    ends=np.cumsum(weights)/weights.sum()*duration;starts=np.r_[0,ends[:-1]]
    ffmpeg=shutil.which("ffmpeg")
    if ffmpeg:
        with tempfile.TemporaryFile() as errors:
            proc=subprocess.Popen([ffmpeg,"-y","-loglevel","error","-f","rawvideo","-pix_fmt","rgb24",
                "-s","1080x1080","-r",str(fps),"-i","-","-an","-c:v","libx264","-preset","veryfast",
                "-crf","23","-pix_fmt","yuv420p","-movflags","+faststart",str(destination)],
                stdin=subprocess.PIPE,stderr=errors)
            try:
                for i in range(int(duration*fps)):
                    t=i/fps;j=min(int(np.searchsorted(ends,t)),len(rows)-1)
                    proc.stdin.write(frame(story,rows[j],(t-starts[j])/(ends[j]-starts[j]),t,duration).tobytes())
                proc.stdin.close();code=proc.wait(timeout=120)
                if code==0:return destination
            except (BrokenPipeError,subprocess.TimeoutExpired):
                proc.kill();proc.wait()
    # Portable GIF fallback keeps every play; fewer motion frames, same duration.
    images=[frame(story,r,1,float(ends[j]),duration).resize((540,540)).convert("P",palette=Image.Palette.ADAPTIVE)
            for j,r in enumerate(rows)]
    dest=destination.with_suffix(".gif")
    images[0].save(dest,save_all=True,append_images=images[1:],duration=np.maximum(20,np.diff(np.r_[0,ends])*1000).astype(int).tolist(),loop=0)
    return dest
