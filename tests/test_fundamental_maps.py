import datetime as dt
import pathlib
import sys
import tempfile
import unittest
from unittest.mock import patch
import pandas as pd
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/"scripts"))
import fundamental_maps as m

class TestFundamentalMaps(unittest.TestCase):
    def row(self,ticker,pe,roic,margin,growth=20,revision=5):
        row=dict.fromkeys(m.FIELDS)
        row.update(ticker=ticker,forward_pe=pe,roic_pct=roic,operating_margin_pct=margin,eps_growth_pct=growth,eps_revision_90d_pct=revision)
        return row

    def test_growth(self):
        self.assertAlmostEqual(m.change(3,2),50)
        self.assertAlmostEqual(m.change(1,2),-50)
        for a,b in [(1,0),(2,-1),(-1,1),(None,2),(float("nan"),1)]:
            self.assertIsNone(m.change(a,b))

    def test_rank_and_missing(self):
        rows=[self.row("A",20,10,20),self.row("B",30,20,30),self.row("C",40,None,5)]
        m.rank_quality(rows)
        self.assertEqual(rows[0]["quality_score"],25)
        self.assertEqual(rows[1]["quality_score"],75)
        self.assertIsNone(rows[2]["quality_score"])
        self.assertEqual(m.status_for(rows),("partial",[3,2,3]))

    def test_coverage_gate(self):
        rows=[self.row("A",None,10,20),self.row("B",-1,20,30)]
        m.rank_quality(rows)
        self.assertEqual(m.status_for(rows),("blocked",[0,0,0]))

    def test_ties(self):
        rows=[self.row("A",20,10,20),self.row("B",30,10,20)]
        m.rank_quality(rows)
        self.assertEqual(rows[0]["quality_score"],50)
        self.assertEqual(m.status_for(rows),("complete",[2,2,2]))

    def test_roic(self):
        dates=pd.to_datetime(["2025-12-31","2024-12-31"])
        class T:
            def get_income_stmt(self,pretty):
                return pd.DataFrame([[30,20],[5,4],[25,20]],index=["Operating Income","Tax Provision","Pretax Income"],columns=dates)
            def get_balance_sheet(self,pretty):
                return pd.DataFrame([[40,30],[80,70],[20,20]],index=["Total Debt","Stockholders Equity","Cash And Cash Equivalents"],columns=dates)
        self.assertAlmostEqual(m.calc_roic(T()),100*24/90)

    def test_png_render(self):
        rows=[self.row("NVDA",20,10,20),self.row("AAPL",30,20,30)]
        m.rank_quality(rows)
        with tempfile.TemporaryDirectory() as d:
            paths=m.draw(rows,{},pathlib.Path(d),dt.datetime.now(dt.timezone.utc))
            self.assertEqual(len(paths),3)
            for p in paths: self.assertTrue(p.read_bytes().startswith(b"\x89PNG"))

if __name__=="__main__":
    unittest.main()
