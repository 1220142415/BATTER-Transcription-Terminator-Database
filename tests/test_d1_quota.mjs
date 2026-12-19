import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
const source=readFileSync(new URL('../worker/src/worker.js',import.meta.url),'utf8');
const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const env=message=>({BTED_DB:{prepare:()=>({bind:()=>({first:async()=>{throw new Error(message);}})})}});
test('D1 read exhaustion returns a no-store 503 rather than a Worker exception',async()=>{
  const response=await worker.fetch(new Request('https://bted.test/api/health'),env("D1_ERROR: Your account has exceeded D1's free tier daily row read limit."));
  assert.equal(response.status,503);assert.equal(response.headers.get('cache-control'),'no-store');
  const body=await response.json();assert.equal(body.error,'d1_read_limit_exceeded');assert.match(body.message,/00:00 UTC/);
});
test('other unhandled failures remain visible rather than being labelled as quota exhaustion',async()=>{
  await assert.rejects(()=>worker.fetch(new Request('https://bted.test/api/health'),env('missing_schema')),/missing_schema/);
});
