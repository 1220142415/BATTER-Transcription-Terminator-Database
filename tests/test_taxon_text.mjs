import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';

const context={};
runInNewContext(readFileSync(new URL('../site/assets/taxon-text.js',import.meta.url),'utf8'),context);
const {markup}=context.BTEDTaxonText;

test('taxon typography distinguishes named taxa from placeholders, accessions and strain suffixes',()=>{
  assert.equal(markup('Bacillota','phylum'),'<i class="taxon-name">Bacillota</i>');
  assert.equal(markup('Examplegenus alpha strain X12'),'<i class="taxon-name">Examplegenus alpha</i> strain X12');
  assert.equal(markup('Examplegenus sp. X12'),'<i class="taxon-name">Examplegenus</i> sp. X12');
  for(const value of ['Firmicutes_A','UBA1234','GCA_000007325.1','Unclassified','Unknown','Not recorded','Taxonomy pending'])
    assert.equal(markup(value,'phylum'),value);
  assert.equal(markup('Examplegenus_A alpha','species'),'Examplegenus_A alpha');
  assert.equal(markup('Examplegenus alpha <script>'),'<i class="taxon-name">Examplegenus alpha</i> &lt;script&gt;');
});
