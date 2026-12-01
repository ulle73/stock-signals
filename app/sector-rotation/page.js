import {getSectorCompass} from '../../lib/repositories/sector-rotation-compass.js';
import {PERIODS,WINDOWS} from '../../lib/utils/sector-rotation-compass.js';
import {renderCompass,compassCSS} from '../../lib/utils/render-sector-rotation-compass.js';
export const dynamic='force-dynamic';
export const metadata={title:'Sector Rotation Compass | Stock Signals'};
export default async function SectorRotationPage({searchParams}){
 const params=await searchParams;
 const p=Number(params?.period),w=Number(params?.window);
 const period=PERIODS.includes(p)?p:20,window=WINDOWS.includes(w)?w:63;
 try{
  const model=await getSectorCompass({period,window});
  return <><style>{compassCSS}</style><div dangerouslySetInnerHTML={{__html:renderCompass(model)}}/></>;
 }catch(error){
  console.error('Sector compass query failed:',error.message);
  return <main style={{padding:24}}><h1>Sector Rotation Compass</h1><p>Data kunde inte hämtas. Försök igen senare.</p></main>;
 }
}
