import {chromium} from 'playwright';
import {mkdir,readFile} from 'node:fs/promises';
import {getSectorCompass} from '../lib/repositories/sector-rotation-compass.js';
import {renderCompass,compassCSS} from '../lib/utils/render-sector-rotation-compass.js';
import {closePool} from '../lib/db.js';
let browser;
try{
 const model=await getSectorCompass({period:20,window:63});
 if(!model.asOf||model.sectors.every(s=>s.latest?.breadth==null))throw new Error('No usable breadth data');
 // Never send a stale report as today's update. UTC date diff allows US close
 // followed by the nightly UTC schedule; weekend scheduling is excluded.
 const age=(Date.now()-Date.parse(model.asOf+'T00:00:00Z'))/86400000;
 if(age>2||age<0)throw new Error('Stale or future-dated report: '+model.asOf);
 await mkdir('artifacts',{recursive:true});
 browser=await chromium.launch({headless:true});
 const page=await browser.newPage({viewport:{width:1440,height:1100},deviceScaleFactor:1});
 await page.setContent('<!doctype html><html lang="sv"><meta charset="utf-8"><style>body{margin:0;background:#101722}'+compassCSS+'</style><body>'+renderCompass(model,{controls:false})+'</body></html>');
 await page.locator('.compass').screenshot({path:'artifacts/sector-rotation.png'});
 const webhook=process.env.DISCORD_SECTOR_ROTATION_WEBHOOK_URL;
 const expectedDate=process.env.SECTOR_ROTATION_EXPECTED_DATE?.slice(0,10);
 if(expectedDate&&model.asOf!==expectedDate){console.log('No new US session for '+expectedDate+'; Discord delivery skipped.');}
 else if(webhook&&process.env.SECTOR_ROTATION_SEND==='true'){
  const url=new URL(webhook);
  if(url.protocol!=='https:'||!['discord.com','discordapp.com'].includes(url.hostname)||!url.pathname.startsWith('/api/webhooks/'))throw new Error('Invalid Discord webhook destination');
  const form=new FormData();
  form.set('payload_json',JSON.stringify({content:'**Sector Rotation · '+model.asOf+'** · MA20 · Observationsdata, ej handelssignal.',allowed_mentions:{parse:[]}}));
  form.set('files[0]',new Blob([await readFile('artifacts/sector-rotation.png')],{type:'image/png'}),'sector-rotation.png');
  const response=await fetch(url,{method:'POST',body:form,signal:AbortSignal.timeout(20000),redirect:'error'});
  if(!response.ok)throw new Error('Discord delivery failed: HTTP '+response.status);
  console.log('Discord delivery confirmed');
 }else console.log('PNG generated; Discord delivery disabled or no webhook configured.');
}finally{
 if(browser)await browser.close();
 await closePool();
}
