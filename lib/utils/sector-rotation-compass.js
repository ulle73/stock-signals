// Read-only sector compass: no trading decisions or database mutations.
export const SECTORS = [
 ['Information Technology','XLK','Teknik'], ['Communication Services','XLC','Kommunikation'],
 ['Consumer Discretionary','XLY','Sällanköp'], ['Industrials','XLI','Industri'],
 ['Materials','XLB','Material'], ['Energy','XLE','Energi'], ['Financials','XLF','Finans'],
 ['Real Estate','XLRE','Fastigheter'], ['Health Care','XLV','Hälsovård'],
 ['Consumer Staples','XLP','Dagligvaror'], ['Utilities','XLU','Samhällsnytta']
];
export const PERIODS=[10,20,50,200];
export const WINDOWS=[21,63,126,252];
const MIN_COVERAGE=.85;
const finite=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v));
const number=v=>finite(v)?Number(v):null;
const valid=(n,total)=>total>0&&n/total>=MIN_COVERAGE;
const coverage=(n,total)=>total>0?n/total:0;

// SPY provides the trading calendar, not the benchmark return. Prior-day join
// avoids accidentally treating a multi-session gap as a one-day return.
export const SOURCE_SQL = `
with calendar as (
 select date,lag(date) over(order by date) as prev_date
 from benchmark_daily_prices where ticker='SPY'
), sessions as (
 select * from calendar where date >= (select min(date) from stock_daily_indicators)
), members as (
 select ticker,sector from sp500_constituents where is_active
), observations as (
 select s.date,m.sector,m.ticker,i.indicator_price as price,
 i.sma10,i.sma20,i.sma50,i.sma200,
 case when i.indicator_price>0 and p.indicator_price>0
 then i.indicator_price/p.indicator_price-1 end as daily_return
 from sessions s cross join members m
 left join stock_daily_indicators i on i.ticker=m.ticker and i.date=s.date
 left join stock_daily_indicators p on p.ticker=m.ticker and p.date=s.prev_date
)
select date::text,sector,count(*)::int as members,
 count(daily_return)::int as return_count,avg(daily_return)::float8 as daily_return,
 ${PERIODS.map(n=>`count(*) filter(where price>0 and sma${n}>0)::int as valid${n},
 count(*) filter(where price>0 and sma${n}>0 and price>sma${n})::int as above${n}`).join(',')}
from observations group by date,sector order by date,sector
`;

export function buildCompass(rows,{period=20,window=63}={}){
 if(!PERIODS.includes(period)||!WINDOWS.includes(window)) throw new Error('Unsupported period/window');
 const dates=[...new Set(rows.map(r=>r.date))].sort();
 const byKey=new Map(rows.map(r=>[r.date+'|'+r.sector,r]));
 const histories=SECTORS.map(([sector,symbol,label])=>({sector,symbol,label,points:[]}));
 // Benchmark is the member-weighted average of available constituent returns,
 // not an equal-weight average of sector returns. Require >=85% coverage.
 let marketIndex=1, sectorIndices=SECTORS.map(()=>1), segments=SECTORS.map(()=>0);
 for(let d=0;d<dates.length;d++){
  const date=dates[d];
  const daily=histories.map(h=>byKey.get(date+'|'+h.sector));
  let total=0,count=0,sum=0;
  for(const r of daily){if(!r)continue;total+=Number(r.members);if(finite(r.daily_return)){count+=Number(r.return_count);sum+=Number(r.return_count)*Number(r.daily_return);}}
  const marketReturn=daily.every(Boolean)&&valid(count,total)?sum/count:null;
  if(marketReturn!==null)marketIndex*=1+marketReturn;
  histories.forEach((h,k)=>{
   const r=daily[k], n=Number(r?.members??0), m=Number(r?.['valid'+period]??0), a=Number(r?.['above'+period]??0);
   const breadth=valid(m,n)&&a>=0&&a<=m?100*a/m:null;
   const ret=number(r?.daily_return), rc=Number(r?.return_count??0);
   let relative=null;
   if(marketReturn!==null&&ret!==null&&ret>-1&&valid(rc,n)){
    sectorIndices[k]*=1+ret;relative=sectorIndices[k]/marketIndex;
   } else {segments[k]++;sectorIndices[k]=marketIndex;}
   const prior=h.points[d-20], momentumPrior=h.points[d-5];
   const same=p=>p&&p.segment===segments[k]&&p.relative!==null;
   const strength=relative!==null&&same(prior)?100*(relative/prior.relative-1):null;
   const momentum=relative!==null&&same(momentumPrior)&&strength!==null&&momentumPrior.strength!==null?strength-momentumPrior.strength:null;
   const delta= breadth!==null&&momentumPrior?.breadth!=null?breadth-momentumPrior.breadth:null;
   const state=strength===null||momentum===null?'Saknas':strength>=0?(momentum>=0?'Leading':'Weakening'):(momentum>=0?'Improving':'Lagging');
   h.points.push({date,breadth,coverage:coverage(m,n),returnCoverage:coverage(rc,n),members:n,valid:m,relative,segment:segments[k],strength,momentum,delta,state});
  });
 }
 return {period,window,asOf:dates.at(-1)??null,dates:dates.slice(-window),sectors:histories.map(h=>({...h,points:h.points.slice(-window),latest:h.points.at(-1)??null})),availableDays:dates.length};
}
