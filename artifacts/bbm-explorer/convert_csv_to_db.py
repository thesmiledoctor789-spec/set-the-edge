"""
convert_csv_to_db.py
Converts bbm_data.csv.gz -> bbm_data.db (SQLite)
Run once before launching the Streamlit app.
"""
import gzip
import sqlite3
import pandas as pd
import os
import sys

CSV_GZ = os.path.join(os.path.dirname(__file__), "../../attached_assets/bbm_data.csv_1774925002852.gz")
DB_PATH = os.path.join(os.path.dirname(__file__), "bbm_data.db")

if os.path.exists(DB_PATH):
    print(f"✅ {DB_PATH} already exists — skipping conversion.")
    sys.exit(0)

print("Reading CSV (226MB, may take ~30s)…")
with gzip.open(CSV_GZ, "rt") as f:
    df = pd.read_csv(f)

print(f"  Loaded {len(df):,} rows, {len(df.columns)} columns")
print(f"  Columns: {list(df.columns)[:10]} …")

print("Writing to SQLite…")
conn = sqlite3.connect(DB_PATH)
df.to_sql("teams", conn, if_exists="replace", index=False)
conn.execute("CREATE INDEX IF NOT EXISTS idx_season ON teams (Season)")
conn.execute("CREATE INDEX IF NOT EXISTS idx_speed  ON teams (DraftSpeed)")
conn.commit()
conn.close()

print(f"✅ Done — {DB_PATH} ({os.path.getsize(DB_PATH)/1e6:.1f} MB)")
