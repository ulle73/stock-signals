"""Independent, read-only research layer. No trading or regime decisions."""
import argparse
import datetime as dt
import io
import math
import os
import pathlib
import re
import statistics
import time
import uuid

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pandas as pd
import psycopg
from psycopg.rows import dict_row
import requests
import yfinance as yf

UNIVERSE_URL = "https://en.wikipedia.org/wiki/List_of_NASDAQ-100_companies"
WATCH = {"NVDA","AMD","GOOGL","META","AAPL","NFLX","TSLA","MSFT","AMZN"}
FIELDS = ("ticker","company","sector","market_cap","forward_pe","eps_current_fy",
          "eps_next_fy","eps_growth_pct","analyst_count","eps_revision_30d_pct",
          "eps_revision_90d_pct","fcf_yield_pct","roe_pct","operating_margin_pct",
          "roic_pct","quality_score","peg_fy_proxy","source_status","source_error")
MAPS = [("eps_growth_pct","Growth vs. valuation","Next FY vs current FY EPS growth (%)"),
        ("quality_score","Quality vs. valuation","Quality score (universe percentile)"),
        ("eps_revision_90d_pct","EPS revisions vs. valuation","Next FY EPS revision, 90 days (%)")]

def num(x):
    try:
        v = float(x)
        return v if math.isfinite(v) else None
    except (ValueError,TypeError,OverflowError):
        return None

def positive(x):
    v = num(x)
    return v if v is not None and v > 0 else None

def change(current, previous):
    a,b = num(current), positive(previous)
    # Loss-making or zero baseline is not an interpretable growth rate.
    return (a/b-1)*100 if a is not None and a > 0 and b is not None else None

def get_cell(df, row, col):
    try:
        return num(df.loc[row,col])
    except (KeyError,AttributeError,TypeError):
        return None

def statement_cell(df, row, period):
    try:
        return num(df.loc[row,period])
    except (KeyError,AttributeError,TypeError):
        return None

def calc_roic(t):
    # Approximation: NOPAT / average invested capital; matching annual periods.
    inc = t.get_income_stmt(pretty=True)
    bal = t.get_balance_sheet(pretty=True)
    dates = sorted(set(inc.columns).intersection(bal.columns), reverse=True)
    if len(dates) < 2:
        return None
    current, previous = dates[:2]
    ebit = statement_cell(inc,"Operating Income",current)
    tax = statement_cell(inc,"Tax Provision",current)
    pretax = positive(statement_cell(inc,"Pretax Income",current))
    if ebit is None or tax is None or pretax is None or not 0 <= tax/pretax <= 1:
        return None
    capital = []
    for period in (current,previous):
        debt = statement_cell(bal,"Total Debt",period)
        equity = statement_cell(bal,"Stockholders Equity",period)
        cash = statement_cell(bal,"Cash Cash Equivalents And Short Term Investments",period)
        if cash is None:
            cash = statement_cell(bal,"Cash And Cash Equivalents",period)
        if any(v is None for v in (debt,equity,cash)):
            return None
        capital.append(debt+equity-cash)
    if min(capital) <= 0:
        return None
    return 100*ebit*(1-tax/pretax)/statistics.mean(capital)

def universe():
    override = os.getenv("FUNDAMENTAL_TICKERS","").strip()
    if override:
        return [{"ticker":s.strip().upper(),"company":s.strip().upper(),"sector":None}
                for s in dict.fromkeys(override.split(",")) if s.strip()], "manual test override"
    response = requests.get(UNIVERSE_URL,headers={"User-Agent":"StockSignalsResearch/1.0 (personal research)"},timeout=30)
    response.raise_for_status()
    for frame in pd.read_html(io.StringIO(response.text)):
        if {"Ticker","Company"}.issubset(frame.columns) and 95 <= len(frame) <= 110:
            rows = []
            for _, r in frame.iterrows():
                ticker = str(r["Ticker"]).strip().replace(".","-")
                if not re.fullmatch(r"[A-Z0-9-]{1,10}", ticker):
                    raise ValueError("Invalid universe symbol")
                sector_col = next((c for c in frame.columns if "Industry" in str(c)),None)
                rows.append(dict(ticker=ticker,company=str(r["Company"]),sector=str(r[sector_col]) if sector_col else None))
            if len({r["ticker"] for r in rows}) != len(rows):
                raise ValueError("Duplicate constituents")
            return rows,UNIVERSE_URL
    raise RuntimeError("Could not verify Nasdaq-100 constituent table")

def fetch_one(base):
    r = dict.fromkeys(FIELDS)
    r.update(base,source_status="missing")
    errors = []
    t = yf.Ticker(r["ticker"])
    try:
        i = t.get_info()
        r["market_cap"] = positive(i.get("marketCap"))
        r["forward_pe"] = positive(i.get("forwardPE"))
        for key,source in (("roe_pct","returnOnEquity"),("operating_margin_pct","operatingMargins")):
            v = num(i.get(source))
            r[key] = v*100 if v is not None else None
        fcf = num(i.get("freeCashflow"))
        # Never divide financial-currency cash flows by a different quote currency.
        if fcf is not None and r["market_cap"] and i.get("financialCurrency") and i.get("financialCurrency")==i.get("currency"):
            r["fcf_yield_pct"] = 100*fcf/r["market_cap"]
        r["sector"] = r["sector"] or i.get("sector")
    except Exception as e:
        errors.append("info:"+type(e).__name__)
    try:
        est = t.get_earnings_estimate()
        r["eps_current_fy"] = get_cell(est,"0y","avg")
        r["eps_next_fy"] = get_cell(est,"+1y","avg")
        current_count = get_cell(est,"0y","numberOfAnalysts")
        next_count = get_cell(est,"+1y","numberOfAnalysts")
        if next_count is not None and next_count >= 0:
            r["analyst_count"] = int(next_count)
        if current_count is not None and current_count >= 3 and next_count is not None and next_count >= 3:
            r["eps_growth_pct"] = change(r["eps_next_fy"],r["eps_current_fy"])
    except Exception as e:
        errors.append("estimates:"+type(e).__name__)
    try:
        trend = t.get_eps_trend()
        current = get_cell(trend,"+1y","current")
        if (r["analyst_count"] or 0) >= 3:
            r["eps_revision_30d_pct"] = change(current,get_cell(trend,"+1y","30daysAgo"))
            r["eps_revision_90d_pct"] = change(current,get_cell(trend,"+1y","90daysAgo"))
    except Exception as e:
        errors.append("trend:"+type(e).__name__)
    try:
        r["roic_pct"] = calc_roic(t)
    except Exception as e:
        errors.append("roic:"+type(e).__name__)
    if r["forward_pe"] and r["eps_growth_pct"] is not None and r["eps_growth_pct"] > 0:
        r["peg_fy_proxy"] = r["forward_pe"]/r["eps_growth_pct"]
    r["source_status"] = ("ok" if r["forward_pe"] and r["eps_growth_pct"] is not None and r["eps_revision_90d_pct"] is not None and r["roic_pct"] is not None and r["operating_margin_pct"] is not None else "partial" if r["forward_pe"] else "missing")
    r["source_error"] = "; ".join(errors) or None
    return r

def rank_quality(rows):
    # Fixed metric set: ROIC + operating margin. No missing-value imputation.
    eligible = [r for r in rows if all(r[k] is not None for k in ("roic_pct","operating_margin_pct"))]
    for r in eligible:
        scores = []
        for k in ("roic_pct","operating_margin_pct"):
            values = [x[k] for x in eligible]
            scores.append(100*(sum(x<r[k] for x in values)+0.5*sum(x==r[k] for x in values))/len(values))
        r["quality_score"] = statistics.mean(scores)

def eligible(rows,key):
    return [r for r in rows if positive(r["forward_pe"]) and num(r[key]) is not None]

def status_for(rows):
    counts = [len(eligible(rows,key)) for key,_,_ in MAPS]
    ratios = [n/len(rows) for n in counts]
    status = "complete" if min(ratios)>=0.8 else "partial" if max(ratios)>=0.5 else "blocked"
    return status,counts

def load_previous(conn,now):
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute("""SELECT s.*,r.observed_at FROM fundamental_map_runs r
          JOIN fundamental_map_snapshots s USING(run_id)
          WHERE r.run_id=(SELECT run_id FROM fundamental_map_runs
            WHERE status='complete' AND expected_count BETWEEN 95 AND 110
              AND observed_at BETWEEN %s - interval '35 days' AND %s - interval '25 days'
            ORDER BY abs(extract(epoch from (observed_at - (%s - interval '30 days')))) LIMIT 1)""",(now,now,now))
        return {r["ticker"]:r for r in cur.fetchall()}

def draw(rows,old,out,observed):
    plt.style.use("dark_background")
    paths = []
    for key,title,ylabel in MAPS:
        points = eligible(rows,key)
        fig,ax = plt.subplots(figsize=(13,7.5),layout="constrained")
        fig.patch.set_facecolor("#101820"); ax.set_facecolor("#101820")
        if points:
            xs = [r["forward_pe"] for r in points]
            ys = [r[key] for r in points]
            xm = statistics.median(xs)
            ym = 0 if key.startswith("eps_revision") else statistics.median(ys)
            ax.set_xscale("log")
            if key != "quality_score": ax.set_yscale("symlog",linthresh=10)
            ax.axvline(xm,color="#9ba8b5",ls="--",lw=1)
            ax.axhline(ym,color="#9ba8b5",ls="--",lw=1)
            # All stocks plotted; only watchlist labelled to avoid unreadable overlap.
            for r in points:
                x,y = r["forward_pe"],r[key]
                c = "#54d49b" if x<=xm and y>=ym else "#ff777a" if x>xm and y<ym else "#829bb4"
                size = max(18,min(150,18+20*math.log10(max(1,(r["market_cap"] or 1)/1e9))))
                ax.scatter(x,y,s=size,c=c,alpha=.75,edgecolors="white" if r["ticker"] in WATCH else "none")
                p = old.get(r["ticker"])
                if r["ticker"] in WATCH:
                    if p and positive(p["forward_pe"]) and num(p[key]) is not None:
                        ax.annotate("",xy=(x,y),xytext=(p["forward_pe"],p[key]),arrowprops={"arrowstyle":"->","color":"#b3c4d5","alpha":.6})
                    ax.annotate(r["ticker"],(x,y),xytext=(5,5),textcoords="offset points",fontsize=9)
            ax.grid(alpha=.12)
        else:
            ax.text(.5,.5,"Insufficient data",ha="center",va="center",transform=ax.transAxes)
        ax.set_title(title+"  |  "+observed.date().isoformat(),fontsize=19,loc="left")
        ax.set_xlabel("Yahoo forward P/E (log scale; lower = cheaper)")
        ax.set_ylabel(ylabel)
        fig.text(.01,.01,f"Coverage {len(points)}/{len(rows)} | Dashed lines: median P/E and median Y (zero for revisions). Research only. No buy/sell signals.",fontsize=9)
        path=out/(key+".png")
        fig.savefig(path,dpi=130); plt.close(fig); paths.append(path)
    return paths

def send_discord(url,text,paths=()):
    from urllib.parse import urlparse
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.hostname not in ("discord.com", "discordapp.com") or not parsed.path.startswith("/api/webhooks/"):
        raise ValueError("Invalid Discord webhook destination")
    files = []
    try:
        for i,p in enumerate(paths):
            files.append((f"files[{i}]",(p.name,p.open("rb"),"image/png")))
        if files:
            import json
            resp = requests.post(url,data={"payload_json":json.dumps({"content":text,"allowed_mentions":{"parse":[]}})},files=files,timeout=60,allow_redirects=False)
        else:
            resp = requests.post(url,json={"content":text,"allowed_mentions":{"parse":[]}},timeout=30,allow_redirects=False)
        if resp.status_code not in (200,204):
            raise RuntimeError(f"Discord response HTTP {resp.status_code}")
    finally:
        for _,(_,f,_) in files: f.close()

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--dry-run",action="store_true",help="Fetch and render only; no database or Discord writes")
    parser.add_argument("--weekly",action="store_true")
    parser.add_argument("--output",default="artifacts/fundamental-maps")
    args=parser.parse_args()
    members,source=universe()
    if not members: raise RuntimeError("Empty universe")
    if source.startswith("manual") and not args.dry_run:
        raise RuntimeError("Manual ticker override allowed only in dry-run")
    rows=[]
    for base in members:
        rows.append(fetch_one(base))
        time.sleep(.25)
    rank_quality(rows)
    observed=dt.datetime.now(dt.timezone.utc)
    status,counts=status_for(rows)
    print(f"Coverage growth/quality/revision={counts}/{len(rows)}; status={status}")
    old={}
    previous={}
    same_day=False
    if not args.dry_run:
        with psycopg.connect(os.environ["DATABASE_URL"],row_factory=dict_row) as conn:
            old=load_previous(conn,observed)
            with conn.cursor() as cur:
                cur.execute("""SELECT s.*,r.observed_at FROM fundamental_map_snapshots s JOIN fundamental_map_runs r USING(run_id) WHERE s.run_id=
                    (SELECT run_id FROM fundamental_map_runs WHERE status='complete' ORDER BY observed_at DESC LIMIT 1)""")
                previous={r["ticker"]:r for r in cur.fetchall()}
                cur.execute("SELECT EXISTS(SELECT 1 FROM fundamental_map_runs WHERE (observed_at AT TIME ZONE 'UTC')::date=%s AND status='complete') AS seen",(observed.date(),))
                same_day=cur.fetchone()["seen"]
                run_id=str(uuid.uuid4())
                cur.execute("INSERT INTO fundamental_map_runs VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",(run_id,observed,source,len(rows),status,*counts))
                columns=",".join(("run_id",)+FIELDS)
                placeholders=",".join(["%s"]*(1+len(FIELDS)))
                cur.executemany(f"INSERT INTO fundamental_map_snapshots ({columns}) VALUES ({placeholders})",[(run_id,*[r[k] for k in FIELDS]) for r in rows])
    out=pathlib.Path(args.output);out.mkdir(parents=True,exist_ok=True)
    pd.DataFrame(rows).to_csv(out/"snapshot.csv",index=False)
    paths=draw(rows,old,out,observed)
    if status=="blocked" and not args.dry_run:
        raise RuntimeError("Data-quality gate blocked this run; no Discord signal")
    webhook=os.getenv("DISCORD_SECTOR_ROTATION_WEBHOOK_URL")
    if not args.dry_run and webhook and status=="complete" and not same_day:
        weekly=args.weekly or observed.weekday()==4
        if weekly:
            send_discord(webhook,f"Nasdaq-100 fundamental maps | {observed.date()} | coverage {counts}/{len(rows)}. Research only; not a trade signal.",paths)
        elif previous:
            alerts=[]
            for r in rows:
                p=previous.get(r["ticker"])
                if r["ticker"] not in WATCH or not p: continue
                if observed-p['observed_at'] > dt.timedelta(days=5): continue
                pe_change=change(r['forward_pe'],p['forward_pe'])
                if pe_change is not None and abs(pe_change)>=15:
                    alerts.append(f"{r['ticker']}: forward P/E changed {pe_change:+.1f}% since prior complete run")
                a,b=r["eps_revision_30d_pct"],p["eps_revision_30d_pct"]
                if a is not None and b is not None and ((a>=10>b) or (a<=-10<b)):
                    alerts.append(f"{r['ticker']}: next FY EPS revision 30d {b:+.1f}% → {a:+.1f}%")
            if alerts: send_discord(webhook,"Fundamental estimate changes (research)\n"+"\n".join(alerts))
    elif not args.dry_run and not webhook:
        print("Discord webhook not configured; no notification sent")
    if status=="partial" and not args.dry_run:
        print("Partial coverage: charts retained; alerts suppressed")

if __name__=="__main__":
    main()
