// Frozen current figures of the admin aggregate (tests/live/data/aggregate-frozen.json).
// The values were recorded once while the retired legacy report still produced the same figures
// for the same synthetic answers; they are regression guards, not an independent calculation.
// A change of a frozen value needs approval, then a manual update of the JSON.
import fs from 'node:fs';
import {expect} from '@playwright/test';
const FILE=new URL('./data/aggregate-frozen.json',import.meta.url);
const plain=v=>JSON.parse(JSON.stringify(v));
let cache;
const table=()=>cache??=JSON.parse(fs.readFileSync(FILE,'utf8'));
export function frozen(key,value){
  expect(Object.hasOwn(table(),key),'no frozen value for '+key).toBe(true);
  expect(plain(value),key).toEqual(table()[key]);
}
