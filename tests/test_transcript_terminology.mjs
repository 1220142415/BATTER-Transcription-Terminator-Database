import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('experimental collection display copy is consistent in registry, snapshot and Worker', () => {
  const {experimental} = JSON.parse(read('data/registry/collections.json'));
  const snapshot = JSON.parse(read('data/registry/home_statistics.json')).collections.find(row => row.collection === 'experimental');
  assert.equal(experimental.label, 'Experimental transcript 3′ ends');
  assert.equal(experimental.description, 'Published transcript 3′-end records with predictions and available signal tracks.');
  assert.equal(snapshot.label, experimental.label);
  assert.equal(snapshot.description, experimental.description);
  const worker = read('worker/src/worker.js');
  assert(worker.includes('label: "' + experimental.label + '"'));
  assert(worker.includes('description: "' + experimental.description + '"'));
});

test('public copy does not reintroduce old collection and record labels', () => {
  for (const path of ['scripts/build_site.py', 'scripts/build_collections.py', 'scripts/stage_site.py',
    'site/assets/homepage.js', 'site/assets/collections.js', 'site/assets/genome-index.js',
    'site/assets/study-metadata.js', 'site/assets/batter-browser.js', 'worker/src/worker.js',
    'worker/src/experimental-api.js', 'jbrowse-plugin/src/plugin.js']) {
    const source = read(path);
    assert.doesNotMatch(source, /Experimental 3[′'] ends|Published RNA 3′-end records|(?<!transcript )3′-end records/, path);
  }
});

test('method reordering retains RNA chemistry and original source names', () => {
  const notes = read('site/data-notes.html');
  const section = notes.split('<section id="sequencing-methods">')[1].split('</section>')[0];
  assert.deepEqual([...section.matchAll(/<dt>(.*?)<\/dt>/g)].map(match => match[1]),
    ['Term-seq', 'Rend-seq', 'SEnd-seq', 'Nanopore native RNA-seq']);
  assert(section.includes('exposed RNA 3′ ends'));
  assert.doesNotMatch(section, /3′ end-mapping|SMRT-Cappable-seq/);
  assert(read('jbrowse-plugin/src/plugin.js').includes('RNA_3prime_end'));
});
