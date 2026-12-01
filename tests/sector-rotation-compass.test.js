import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCompass,SECTORS} from '../lib/utils/sector-rotation-compass.js';
import {renderCompass} from '../lib/utils/render-sector-rotation-compass.js';
const fixture=()=>Array.from({length:40},(_,i)=>SECTORS.map(([sector],j)=>({date:new Date(Date.UTC(2026,0,i+1)).toISOString().slice(0,10),sector,members:10,return_count:10,daily_return:j===0?.01:0,valid10:10,above10:5,valid20:10,above20:i>=35?8:4,valid50:10,above50:7,valid200:0,above200:0}))).flat();
test('breadth, five-session change, strength and momentum',()=>{
 const m=buildCompass(fixture());assert.equal(m.sectors.length,11);
 assert.equal(m.sectors[0].latest.breadth,80);assert.equal(m.sectors[0].latest.delta,40);
 assert.ok(m.sectors[0].latest.strength>0);assert.ok(m.sectors[1].latest.strength<0);
 assert.ok(Math.abs(m.sectors[0].latest.momentum)<1e-8);
});
test('no warm-up or insufficient coverage is not zero',()=>{
 const rows=fixture();rows.at(-1).valid20=8;rows.at(-1).return_count=8;
 const m=buildCompass(rows);assert.equal(m.sectors.at(-1).latest.breadth,null);assert.equal(m.sectors.at(-1).latest.strength,null);
 assert.equal(buildCompass(rows,{period:200}).sectors[0].latest.breadth,null);
});
test('missing return resets continuity, preventing stale lookback',()=>{
 const rows=fixture();rows[35*11].return_count=0;rows[35*11].daily_return=null;
 const m=buildCompass(rows);assert.equal(m.sectors[0].latest.strength,null);
});
test('windows and escaped empty-state rendering',()=>{
 const m=buildCompass(fixture(),{period:10,window:21});assert.equal(m.dates.length,21);assert.equal(m.sectors[0].latest.breadth,50);
 assert.match(renderCompass(m),/Sector Rotation Map/);
 assert.match(renderCompass(buildCompass([])),/Ingen data/);
 assert.throws(()=>buildCompass([],{period:123}));
});
