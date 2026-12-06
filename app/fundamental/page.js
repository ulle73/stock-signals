import { query } from '../../lib/db.js';
import DashboardTopNav from '../dashboard-top-nav.js';
export const dynamic = 'force-dynamic';
const watch = new Set(['NVDA','AMD','GOOGL','META','AAPL','NFLX','TSLA','MSFT','AMZN']);
const maps = [
  ['eps_growth_pct','Tillväxt vs. värdering','EPS nästa räkenskapsår vs. innevarande (%)'],
  ['quality_score','Kvalitet vs. värdering','Kvalitet: percentil av ROIC och rörelsemarginal'],
  ['eps_revision_90d_pct','Vinstrevidering vs. värdering','EPS-revidering nästa räkenskapsår, 90 dagar (%)'],
];
const valid = v => v !== null && v !== undefined && Number.isFinite(Number(v));
const fmt = (v, suffix='') => valid(v) ? Number(v).toLocaleString('sv-SE',{maximumFractionDigits:1})+suffix : '–';
const median = a => { const s=[...a].sort((a,b)=>a-b); return (s[Math.floor((s.length-1)/2)]+s[Math.ceil((s.length-1)/2)])/2; };
async function load() {
  try {
    const {rows:[run]} = await query('SELECT * FROM fundamental_map_runs ORDER BY observed_at DESC LIMIT 1');
    if (!run) return null;
    const {rows} = await query(
      "SELECT s.*,CASE WHEN h.n>=60 AND s.forward_pe>0 THEN h.pct END AS pe_history_percentile FROM fundamental_map_snapshots s LEFT JOIN LATERAL (SELECT count(*) AS n,100.0*avg(CASE WHEN d.forward_pe<=s.forward_pe THEN 1.0 ELSE 0.0 END) AS pct FROM (SELECT DISTINCT ON ((r.observed_at AT TIME ZONE 'UTC')::date) p.forward_pe FROM fundamental_map_snapshots p JOIN fundamental_map_runs r USING(run_id) WHERE p.ticker=s.ticker AND p.forward_pe>0 AND r.status='complete' AND r.observed_at<$2 AND r.observed_at>=$2::timestamptz-interval '365 days' ORDER BY (r.observed_at AT TIME ZONE 'UTC')::date,r.observed_at DESC) d) h ON true WHERE s.run_id=$1 ORDER BY s.ticker",[run.run_id,run.observed_at]);
    const {rows:prior} = await query("SELECT s.* FROM fundamental_map_snapshots s WHERE s.run_id=(SELECT run_id FROM fundamental_map_runs WHERE status='complete' AND observed_at BETWEEN $1::timestamptz-interval '35 days' AND $1::timestamptz-interval '25 days' ORDER BY abs(extract(epoch from (observed_at-($1::timestamptz-interval '30 days')))) LIMIT 1)",[run.observed_at]);
    return {run,rows,prior:Object.fromEntries(prior.map(r=>[r.ticker,r]))};
  } catch(e) { if(e.code==='42P01') return null; throw e; }
}
function Scatter({rows,prior,definition}) {
  const [key,title,description]=definition;
  const points=rows.filter(r=>valid(r.forward_pe)&&r.forward_pe>0&&valid(r[key]));
  if(!points.length) return <section><h2>{title}</h2><p>Otillräcklig data.</p></section>;
  const xs=points.map(r=>Math.log10(r.forward_pe)), rawY=points.map(r=>Number(r[key]));
  const sy=v=>key==='quality_score'?v:Math.sign(v)*Math.log10(1+Math.abs(v)/10);
  const ys=rawY.map(sy), mx=median(xs), my=key==='eps_revision_90d_pct'?0:sy(median(rawY));
  const xlo=Math.min(...xs)-.05,xhi=Math.max(...xs)+.05;
  const ylo=Math.min(...ys,my)-.05,yhi=Math.max(...ys,my)+.05;
  const X=v=>70+790*(Math.log10(v)-xlo)/(xhi-xlo);
  const Y=v=>390-340*(sy(v)-ylo)/(yhi-ylo);
  const cx=70+790*(mx-xlo)/(xhi-xlo),cy=390-340*(my-ylo)/(yhi-ylo);
  const ticks=[1,2,5,10,20,30,50,100,200,500,1000,2000].filter(v=>Math.log10(v)>=xlo&&Math.log10(v)<=xhi);
  const yt=(key==='quality_score'?[0,25,50,75,100]:[-500,-200,-100,-50,-20,0,20,50,100,200,500,1000]).filter(v=>sy(v)>=ylo&&sy(v)<=yhi);
  return <section style={{padding:18,border:'1px solid #526171',borderRadius:12,marginBottom:20}}>
    <h2>{title}</h2><p>{description} · {points.length}/{rows.length} aktier</p>
    <svg viewBox="0 0 910 455" width="100%" role="img" aria-label={title} style={{background:'#101820',borderRadius:8}}>
      <defs><clipPath id={'clip-'+key}><rect x="70" y="50" width="790" height="340"/></clipPath><marker id={'arrow-'+key} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="#b3c4d5"/></marker></defs>
      <rect x={70} y={50} width={cx-70} height={cy-50} fill="#18382f"/>
      <rect x={cx} y={50} width={860-cx} height={cy-50} fill="#182d42"/>
      <rect x={70} y={cy} width={cx-70} height={390-cy} fill="#302d21"/>
      <rect x={cx} y={cy} width={860-cx} height={390-cy} fill="#402529"/>
      <path d={'M'+cx+' 50V390 M70 '+cy+'H860'} stroke="#aab7c5" strokeDasharray="5 5" fill="none"/>
      {ticks.map(v=><g key={v}><path d={'M'+X(v)+' 390v5'} stroke="#c4d2e0"/><text x={X(v)} y="411" fontSize="12" textAnchor="middle" fill="#c4d2e0">{v}×</text></g>)}
      {yt.map(v=><text key={v} x="61" y={Y(v)+4} fontSize="11" textAnchor="end" fill="#c4d2e0">{v}</text>)}
      <text x="465" y="440" fontSize="13" fill="#c4d2e0" textAnchor="middle">Forward P/E (logaritmisk skala)</text>
      <g clipPath={'url(#clip-'+key+')'}>
      {points.map(r=>{const x=X(r.forward_pe),y=Y(r[key]),p=prior[r.ticker],isWatch=watch.has(r.ticker),c=x<=cx&&y<=cy?'#54d49b':x>cx&&y>cy?'#ff777a':'#829bb4';return <g key={r.ticker}>
        {isWatch&&p&&valid(p.forward_pe)&&p.forward_pe>0&&valid(p[key])?<line x1={X(p.forward_pe)} y1={Y(p[key])} x2={x} y2={y} stroke="#b3c4d5" opacity=".65" markerEnd={'url(#arrow-'+key+')'}/>:null}
        <circle cx={x} cy={y} r={isWatch?5:3.5} fill={c} stroke={isWatch?'#fff':'none'}><title>{r.ticker} · P/E {fmt(r.forward_pe)} · {fmt(r[key])}</title></circle>
        {isWatch?<text x={x+7} y={y-6} fontSize="12" fontWeight="bold" fill="#fff">{r.ticker}</text>:null}
      </g>})}</g>
    </svg>
    <small>Gränser: medianvärdering och median för tillväxt/kvalitet; noll för revidering. Pilar visar cirka 30 dagar när historik finns. Grönt betyder relativt låg värdering och högre Y-värde, inte köp.</small>
  </section>;
}
export default async function FundamentalPage(){
  const data=await load();
  return <><DashboardTopNav activeItem="Värdering" updatedLabel={data?new Date(data.run.observed_at).toLocaleString('sv-SE'):'Ingen data'}/>
  <main style={{maxWidth:1250,margin:'0 auto',padding:24}}>
    <h1>Fundamental maps · Nasdaq-100</h1><p>Separat researchlager. Ingen automatisk handel eller påverkan på marknadstermometern.</p>
    {!data?<p>Inga observationer än. Kör datainsamlingen innan kartorna visas.</p>:<>
      <p>Senaste insamling: {new Date(data.run.observed_at).toLocaleString('sv-SE')} · Status: <strong>{data.run.status}</strong> · {data.rows.length} aktier. Källa: Yahoo Finance via yfinance; indexlista: Wikipedia. Prognosperioder följer respektive bolags räkenskapsår.</p>
      {data.run.status!=='complete'?<p role="status">Ofullständig täckning. Inga automatiska Discord-signaler skickas från denna observation.</p>:null}
      {maps.map(definition=><Scatter key={definition[0]} rows={data.rows} prior={data.prior} definition={definition}/>)}
      <h2>Alla aktier</h2><div style={{overflowX:'auto'}}><table style={{width:'100%',whiteSpace:'nowrap',textAlign:'right',borderCollapse:'collapse'}}><thead><tr>{['Ticker','P/E fwd','EPS FY','EPS nästa FY','Tillväxt','PEG-proxy','Analytiker','Rev 30d','Rev 90d','FCF yield','ROIC','ROE','Marginal','Kvalitet','P/E historikpercentil','Datastatus'].map(x=><th key={x} style={{padding:8}}>{x}</th>)}</tr></thead><tbody>
      {[...data.rows].sort((a,b)=>Number(watch.has(b.ticker))-Number(watch.has(a.ticker))||a.ticker.localeCompare(b.ticker)).map(r=><tr key={r.ticker} style={{borderTop:'1px solid #526171'}}><td style={{textAlign:'left',padding:8,fontWeight:watch.has(r.ticker)?700:400}}>{r.ticker}{watch.has(r.ticker)?' ★':''}</td>{[['forward_pe','×'],['eps_current_fy',''],['eps_next_fy',''],['eps_growth_pct','%'],['peg_fy_proxy','×'],['analyst_count',''],['eps_revision_30d_pct','%'],['eps_revision_90d_pct','%'],['fcf_yield_pct','%'],['roic_pct','%'],['roe_pct','%'],['operating_margin_pct','%'],['quality_score',''],['pe_history_percentile','%']].map(([k,s])=><td key={k} style={{padding:8}}>{fmt(r[k],s)}</td>)}<td>{r.source_status}</td></tr>)}</tbody></table></div>
      <p>Historikpercentil kräver minst 60 distinkta dagliga observationer under senaste året. PEG är en kortsiktig FY-proxy, inte en långsiktig PEG. Saknade eller negativa EPS-basvärden fylls inte i. Kvalitetsrankningen är relativ till universum, inte sektorneutral.</p>
    </>}
  </main></>;
}
