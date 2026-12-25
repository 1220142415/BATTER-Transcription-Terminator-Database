import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
const source=readFileSync(new URL('../worker/src/worker.js',import.meta.url),'utf8');
const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const env=message=>({BTED_METADATA_REVISION:'a'.repeat(40),BTED_DB:{
  prepare:()=>({bind:()=>({first:async()=>{throw new Error(message);},all:async()=>{throw new Error(message);}})}),
  batch:async()=>{throw new Error(message);},
}});
test('D1 read exhaustion returns a no-store 503 rather than a Worker exception',async()=>{
  const quotaEnv=env("D1_ERROR: Your account has exceeded D1's free tier daily row read limit.");
  for (const path of [
    '/api/health',
    '/api/collections',
    `/api/collections/gtdb/directory?v=${'b'.repeat(24)}`,
    '/api/collections/gtdb/GCA_000007325.1',
    '/api/batter/GCA_000007325.1',
    '/api/usage',
  ]) {
    const response=await worker.fetch(new Request('https://bted.test'+path),quotaEnv);
    assert.equal(response.status,503,path);assert.equal(response.headers.get('cache-control'),'no-store',path);
    const body=await response.json();assert.equal(body.error,'d1_read_limit_exceeded',path);assert.match(body.message,/00:00 UTC/,path);
  }
});
test('other unhandled failures remain visible rather than being labelled as quota exhaustion',async()=>{
  await assert.rejects(()=>worker.fetch(new Request('https://bted.test/api/health'),env('missing_schema')),/missing_schema/);
});
