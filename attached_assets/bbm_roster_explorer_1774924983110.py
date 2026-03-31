"""
bbm_roster_explorer.py
──────────────────────
Underdog Best Ball Roster Construction Explorer
Upload bbm_data.db to Replit and run this file.

Install dependencies in Replit shell:
    pip install pandas streamlit

Run:
    streamlit run bbm_roster_explorer.py
"""

import sqlite3
import pandas as pd
import streamlit as st

# ── CONFIG ────────────────────────────────────────────────────────────────────
DB_PATH = "bbm_data.db"  # must be in the same folder as this script

PLAYER_LABELS = (
    [f"QB{i}" for i in range(1,7)] +
    [f"RB{i}" for i in range(1,11)] +
    [f"WR{i}" for i in range(1,13)] +
    [f"TE{i}" for i in range(1,7)]
)

# ── DATA ──────────────────────────────────────────────────────────────────────
@st.cache_resource
def get_connection():
    return sqlite3.connect(DB_PATH, check_same_thread=False)

def query(sql, params=()):
    conn = get_connection()
    return pd.read_sql(sql, conn, params=params)

# ── FILTER QUERY ──────────────────────────────────────────────────────────────
def build_where(season_from, season_to, draft_speed, pcf_filters, rbr_filters):
    clauses = [
        f"Season >= {season_from}",
        f"Season <= {season_to}",
    ]
    if draft_speed != "All":
        clauses.append(f"DraftSpeed = '{draft_speed}'")

    for pos, op, cnt in pcf_filters:
        if pos and op and cnt:
            clauses.append(f"{pos} {op} {int(cnt)}")

    for player, io, rd in rbr_filters:
        if player and io and rd:
            col = f"{player}_Rd"
            rd  = int(rd)
            if io == "In":
                clauses.append(f"{col} = {rd}")
            elif io == "Before":
                clauses.append(f"{col} < {rd}")
            elif io == "After":
                clauses.append(f"{col} > {rd}")

    return " AND ".join(clauses)

def get_results(focus_pos, season_from, season_to, draft_speed,
                pcf_filters, rbr_filters, min_obs):

    where = build_where(season_from, season_to, draft_speed, pcf_filters, rbr_filters)

    # Bucketed results by focus position count
    bucket_sql = f"""
        SELECT
            {focus_pos}               AS pos_count,
            COUNT(*)                  AS num_teams,
            AVG(MadePlayoffs)         AS playoff_rate,
            AVG(MadeSemis)            AS semis_rate,
            AVG(MadeFinals)           AS finals_rate
        FROM teams
        WHERE {where}
        GROUP BY {focus_pos}
        ORDER BY {focus_pos}
    """

    # Overall totals for vs-avg columns
    total_sql = f"""
        SELECT
            COUNT(*)          AS num_teams,
            AVG(MadePlayoffs) AS playoff_rate,
            AVG(MadeSemis)    AS semis_rate,
            AVG(MadeFinals)   AS finals_rate
        FROM teams
        WHERE {where}
    """

    df    = query(bucket_sql)
    total = query(total_sql)

    return df, total

# ── UI ────────────────────────────────────────────────────────────────────────
def main():
    st.set_page_config(
        page_title="BBM Roster Construction Explorer",
        page_icon="🏈",
        layout="wide"
    )

    st.title("🏈 Underdog Best Ball — Roster Construction Explorer")

    # Verify DB exists
    import os
    if not os.path.exists(DB_PATH):
        st.error(f"Database file '{DB_PATH}' not found. Make sure bbm_data.db is uploaded to Replit.")
        st.stop()

    # Data summary on load
    summary = query("""
        SELECT
            Season,
            COUNT(*) AS Teams,
            ROUND(AVG(MadePlayoffs)*100, 1) AS 'Playoff %',
            ROUND(AVG(MadeSemis)*100,   2) AS 'Semis %',
            ROUND(AVG(MadeFinals)*100,  3) AS 'Finals %'
        FROM teams
        GROUP BY Season
        ORDER BY Season
    """)
    summary["Season"] = summary["Season"].map(
        {2:"BBM II", 3:"BBM III", 4:"BBM IV", 5:"BBM V"})
    summary["Teams"]  = summary["Teams"].map("{:,}".format)
    total_teams = query("SELECT COUNT(*) AS n FROM teams")["n"].iloc[0]
    st.success(f"✅ {total_teams:,} total teams loaded")

    with st.expander("📋 Data Summary by Year"):
        st.dataframe(summary, hide_index=True, use_container_width=True)

    # ── Sidebar ───────────────────────────────────────────────────────────────
    with st.sidebar:
        st.header("⚙️ Filters")

        st.subheader("Table Settings")
        focus_pos   = st.selectbox("Focus Position", ["QB","RB","WR","TE"], index=1)
        season_from = st.selectbox("BBM Season From", [2,3,4,5], index=0)
        season_to   = st.selectbox("BBM Season To",   [2,3,4,5], index=3)
        draft_speed = st.selectbox("Draft Speed", ["All","Fast","Slow"])
        min_obs     = st.number_input("Min Observations", min_value=1, value=50)

        st.subheader("Position Count Filters")
        st.caption("e.g. QB = 2 means only teams with exactly 2 QBs")
        pcf_filters = []
        for i in range(3):
            c1, c2, c3 = st.columns([2,1,1])
            pos = c1.selectbox("Pos", ["","QB","RB","WR","TE"],
                               key=f"pp{i}", label_visibility="collapsed")
            op  = c2.selectbox("Op",  ["","=",">=","<="],
                               key=f"po{i}", label_visibility="collapsed")
            cnt = c3.text_input("Cnt", value="", placeholder="#",
                                key=f"pc{i}", label_visibility="collapsed")
            if pos and op and cnt:
                pcf_filters.append((pos, op, cnt))

        st.subheader("Round-by-Round Filters")
        st.caption("e.g. RB1 | In | 3 means RB1 drafted in round 3 exactly")
        rbr_filters = []
        for i in range(3):
            c1, c2, c3 = st.columns([2,2,1])
            player = c1.selectbox("Player",     [""]+PLAYER_LABELS,
                                  key=f"rp{i}", label_visibility="collapsed")
            io     = c2.selectbox("In/Bef/Aft", ["","In","Before","After"],
                                  key=f"ri{i}", label_visibility="collapsed")
            rd     = c3.text_input("Round", value="", placeholder="Rd",
                                   key=f"rr{i}", label_visibility="collapsed")
            if player and io and rd:
                rbr_filters.append((player, io, rd))

        run = st.button("▶  Apply Filters", type="primary", use_container_width=True)
        if st.button("✕  Clear", use_container_width=True):
            st.rerun()

    # ── Results ───────────────────────────────────────────────────────────────
    if run:
        with st.spinner("Filtering..."):
            try:
                df, total = get_results(
                    focus_pos, season_from, season_to, draft_speed,
                    pcf_filters, rbr_filters, min_obs)
            except Exception as e:
                st.error(f"Query error: {e}")
                st.stop()

        n_total = int(total["num_teams"].iloc[0] or 0)
        if n_total == 0:
            st.warning("No teams matched. Try broadening your filters.")
            st.stop()

        avg_ply = float(total["playoff_rate"].iloc[0] or 0)
        avg_smi = float(total["semis_rate"].iloc[0]   or 0)
        avg_fin = float(total["finals_rate"].iloc[0]  or 0)

        st.subheader("📊 Advance Rates")
        st.caption(
            f"**{n_total:,} teams matched** &nbsp;|&nbsp; "
            f"Avg Playoffs: {avg_ply:.1%} &nbsp;|&nbsp; "
            f"Avg Semis: {avg_smi:.2%} &nbsp;|&nbsp; "
            f"Avg Finals: {avg_fin:.3%}"
        )

        # Apply min obs and add vs-avg columns
        df = df[df["num_teams"] >= min_obs].copy()
        df["pct_of_total"]    = df["num_teams"] / n_total
        df["vs_avg_playoffs"] = df["playoff_rate"] - avg_ply
        df["vs_avg_finals"]   = df["finals_rate"]  - avg_fin

        # Add total row
        total_row = pd.DataFrame([{
            "pos_count":      "Total",
            "num_teams":      n_total,
            "playoff_rate":   avg_ply,
            "semis_rate":     avg_smi,
            "finals_rate":    avg_fin,
            "pct_of_total":   1.0,
            "vs_avg_playoffs":0.0,
            "vs_avg_finals":  0.0,
        }])
        df = pd.concat([df, total_row], ignore_index=True)

        df = df.rename(columns={
            "pos_count":       f"{focus_pos} Count",
            "num_teams":       "# Teams",
            "pct_of_total":    "% of Total",
            "playoff_rate":    "Playoffs %",
            "semis_rate":      "Semi-Finals %",
            "finals_rate":     "Finals %",
            "vs_avg_playoffs": "vs Avg Playoffs",
            "vs_avg_finals":   "vs Avg Finals",
        })

        fmt = {
            "# Teams":         "{:,.0f}",
            "% of Total":      "{:.1%}",
            "Playoffs %":      "{:.2%}",
            "Semi-Finals %":   "{:.3%}",
            "Finals %":        "{:.4%}",
            "vs Avg Playoffs": "{:+.2%}",
            "vs Avg Finals":   "{:+.3%}",
        }

        def color_delta(val):
            if not isinstance(val, float): return ""
            if val > 0.001:  return "background-color: #c6efce; color: #276221"
            if val < -0.001: return "background-color: #ffc7ce; color: #9c0006"
            return ""

        styled = (df.style
            .format(fmt, na_rep="—")
            .applymap(color_delta, subset=["vs Avg Playoffs","vs Avg Finals"])
            .background_gradient(
                subset=["Playoffs %","Semi-Finals %","Finals %"],
                cmap="RdYlGn", axis=0)
        )
        st.dataframe(styled, use_container_width=True, height=500)

    else:
        st.info("👈 Set your filters in the sidebar and click **Apply Filters**.")

if __name__ == "__main__":
    main()
