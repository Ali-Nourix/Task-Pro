// Exercise the real store against a tiny PostgREST-shaped client that caps pages.
import * as esbuild from 'esbuild';
import assert from 'node:assert/strict';
const mock = `
export function createClient() {
  return { from() { return { select() { return this }, in(_c, statuses) { this.statuses=statuses; return this }, order() { return this }, range(from,to) {
    globalThis.ranges.push([from,to]);
    if (globalThis.pageFailure && from >= 200) return Promise.resolve({data:null,error:{message:'page failed'}});
    return Promise.resolve({data:globalThis.rows.slice(from,Math.min(to+1,from+200)),error:null});
  } } } };
}`;
const out = await esbuild.build({entryPoints:['supabase/functions/_shared/supabase-store.ts'],bundle:true,format:'esm',platform:'node',write:false,plugins:[{name:'mock',setup(b){b.onResolve({filter:/^npm:@supabase\/supabase-js@2$/},()=>({path:'mock',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:mock,loader:'js'}));}}]});
const {supabaseStore} = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
globalThis.rows=Array.from({length:1205},(_,i)=>({n:i+1,status:'open'})); globalThis.ranges=[];
const store=supabaseStore('https://example.test','test');
const tasks=await store.openTasks();
assert.equal(tasks.length,1205); assert.deepEqual(globalThis.ranges,[[0,199],[200,399],[400,599],[600,799],[800,999],[1000,1199],[1200,1399]]);
globalThis.pageFailure=true;
await assert.rejects(store.openTasks(), /open tasks: page failed/);
console.log('TELEGRAM_STORE_PAGES_OK (1205 rows and failure)');
