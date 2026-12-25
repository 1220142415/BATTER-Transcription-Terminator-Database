import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('collection display copy is consistent in registry, snapshot and Worker', () => {
  const registry = JSON.parse(read('data/registry/collections.json'));
  const snapshotRaw = read('data/registry/home_statistics.json');
  const snapshotCollections = JSON.parse(snapshotRaw).collections;
  const worker = read('worker/src/worker.js');
  for (const key of ['experimental', 'gtdb', 'gem']) {
    const entry = registry[key];
    const snapshot = snapshotCollections.find(row => row.collection === key);
    assert.equal(snapshot.label, entry.label, key);
    assert.equal(snapshot.description, entry.description, key);
    assert(worker.includes(`label: "${entry.label}"`), key);
    assert(worker.includes(`description: "${entry.description}"`), key);
  }
  assert.equal(registry.experimental.label, 'Experimental transcript 3′ ends');
  assert.equal(registry.experimental.description, 'Published transcript 3′-end records with predictions and available signal tracks.');
  assert.equal(registry.gtdb.label, 'GTDB');
  assert.equal(registry.gtdb.description, 'Predicted terminators in GTDB assemblies.');
  assert.equal(registry.gem.label, 'GEM');
  assert.equal(registry.gem.description, 'Predicted terminators and putative terminators in the GEM collection.');
  assert.doesNotMatch(snapshotRaw, /GTDB predictions|BATTER-TPE|GTDB R207\.0|augmented regions/);
});

test('public copy does not reintroduce old collection and record labels', () => {
  for (const path of ['scripts/build_site.py', 'scripts/build_collections.py', 'scripts/stage_site.py',
    'site/assets/homepage.js', 'site/assets/collections.js', 'site/assets/genome-index.js',
    'site/assets/study-metadata.js', 'site/assets/batter-browser.js', 'worker/src/worker.js',
    'jbrowse-plugin/src/plugin.js']) {
    const source = read(path);
    assert.doesNotMatch(source, /Experimental 3[′'] ends|Published RNA 3′-end records|(?<![Tt]ranscript )3′-end records/, path);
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
