import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../site/assets/directory-cache.js', import.meta.url), 'utf8');
test('directory session cache survives navigation, isolates query/version and expires without extending reads', () => {
  let now = 1000;
  const entries = {};
  const storage = new Proxy({}, {
    get: (_, name) => ({getItem: key => entries[key] || null, setItem: (key, value) => { entries[key] = value; }, removeItem: key => { delete entries[key]; }})[name],
    ownKeys: () => Object.keys(entries), getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true }),
  });
  const open = page => {
    const scope = { URL, location: {href: 'https://bted.test/' + page}, sessionStorage: storage, Date: {now: () => now} };
    runInNewContext(source, scope);
    return scope.BTEDDirectoryCache;
  };
  const route = '/api/collections/gem/directory?v=v1&page=1&sort=annotation';
  open('gem').write(route, {rows: [1], total: 10});
  now = 60000;
  assert.equal(open('gtdb').read('/api/collections/gem/directory?sort=annotation&page=1&v=v1').data.total, 10);
  for (const changed of [route.replace('v1','v2'),route.replace('page=1','page=2'),route.replace('annotation','accession'),route+'&q=ABC']) assert.equal(open('gem').read(changed), null);
  now = 61000;
  assert.equal(open('gem').read(route), null);
  for (let page = 0; page < 15; page++) open('gem').write(route + '&q=' + page, {page});
  assert.equal(Object.keys(entries).length, 12);
  const broken = {URL,location:{href:'https://bted.test/gem'},Date,sessionStorage:{getItem(){throw Error('blocked');},setItem(){throw Error('blocked');},removeItem(){throw Error('blocked');}}};
  runInNewContext(source, broken);
  assert.equal(broken.BTEDDirectoryCache.read(route), null);
  assert.doesNotThrow(() => broken.BTEDDirectoryCache.write(route, {}));
});
