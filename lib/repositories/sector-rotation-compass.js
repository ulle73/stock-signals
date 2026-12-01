import {query} from '../db.js';
import {SOURCE_SQL,buildCompass} from '../utils/sector-rotation-compass.js';
export async function getSectorCompass(options){
 const {rows}=await query(SOURCE_SQL);
 return buildCompass(rows,options);
}
