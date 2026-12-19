import importlib.util
from pathlib import Path
import unittest

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('home_statistics', ROOT/'scripts/build_home_statistics.py')
stats=importlib.util.module_from_spec(spec)
spec.loader.exec_module(stats)


class HomeStatisticsTests(unittest.TestCase):
    def test_histogram_keeps_all_values_and_maximum_in_last_bin(self):
        d=stats.distribution([0,1,2,3,100])
        self.assertEqual(d['median'],2)
        self.assertEqual((d['min'],d['max']),(0,100))
        self.assertEqual(sum(d['bins']),5)
        self.assertEqual(d['bins'][0],4)
        self.assertEqual(d['bins'][-1],1)
        self.assertEqual(stats.distribution([8])['bins'],[1])
        self.assertEqual(stats.distribution([0,0])['bins'],[2])
        self.assertEqual(stats.distribution([])['median'],None)

    def test_density_is_per_genome_and_missing_lengths_do_not_remove_counts(self):
        rows=[dict(phylum='P1',endpoints=0,predictions=n,training=0,size=b) for n,b in [(1,1000000),(2,1000000),(30,10000000),(100,None)]]
        result=stats.aggregate(rows,True)[0]
        self.assertEqual(result['genomes'],4)
        self.assertEqual(result['predictions'],133)
        self.assertEqual(result['density']['median'],2)
        self.assertEqual(result['density']['n'],3)
        self.assertEqual(sum(result['density']['bins']),3)
        self.assertEqual(result['assembly_length'],dict(n=3,total_bp=12000000,median_bp=1000000,distribution=stats.distribution([1000000,1000000,10000000])))
        self.assertNotIn('density',stats.aggregate(rows,False)[0])
        self.assertEqual(stats.length_summary([]),dict(n=0,total_bp=0,median_bp=None))

    def test_snapshot_rejects_mismatched_coverage(self):
        collection=dict(collection='gtdb',version='1'*24,total=1,phylum_counts={'P1':1},feature_totals={'predictions':3})
        rows=[dict(phylum='P1',endpoints=0,predictions=3,training=0,size=1000000)]
        result=stats.build_snapshot([collection],{'gtdb':rows},'2026-12-05')
        self.assertEqual(result['metadata_source'],'snapshot')
        self.assertEqual(result['phyla']['gtdb']['assembly_length'],dict(n=1,total_bp=1000000,median_bp=1000000))
        collection['total']=2
        with self.assertRaisesRegex(ValueError,'membership'):stats.build_snapshot([collection],{'gtdb':rows},'2026-12-05')

    def test_browse_excludes_original_lengths_but_retains_source_counts(self):
        collection=dict(collection='experimental',version='1'*24,total=2,phylum_counts={'P1':2},feature_totals={'endpoints':8,'predictions':10})
        rows=[dict(phylum='P1',endpoints=3,predictions=4,training=0,size=100),dict(phylum='P1',endpoints=5,predictions=6,training=0,size=200)]
        snapshot=stats.build_snapshot([collection],{'experimental':rows},'2026-12-08')
        records=[dict(batter=[str(i)],referenceStatus={'status':status},referenceSize=[row['size']],dataset=dict(taxonomyPhylum='P1',sortEndpoints=row['endpoints'],sortPredictions=row['predictions'],sortTraining=0)) for i,(status,row) in enumerate(zip(['original','unified'],rows))]
        stats.add_experimental_browse(snapshot,records)
        self.assertEqual(collection['total'],2)
        self.assertEqual(collection['browse_total'],1)
        browse=snapshot['phyla']['experimental']['browse']
        self.assertEqual(browse['rows'][0]['genomes'],1)
        self.assertEqual(browse['rows'][0]['endpoints'],8)
        self.assertEqual(browse['rows'][0]['predictions'],10)
        self.assertEqual(browse['assembly_length']['median_bp'],200)
        with self.assertRaisesRegex(ValueError,'complete'):stats.add_experimental_browse(snapshot,records[:1])

    def test_checked_snapshot_histograms_and_counts_are_complete(self):
        import json
        data=json.loads((ROOT/'data/registry/home_statistics.json').read_bytes())
        for collection in data['collections']:
            key=collection['collection'];rows=data['phyla'][key]['rows']
            self.assertEqual(sum(row['genomes'] for row in rows),collection['total'])
            self.assertEqual(sum(row['predictions'] for row in rows),collection['feature_totals']['predictions'])
            self.assertEqual(sum(row['assembly_length']['total_bp'] for row in rows),data['phyla'][key]['assembly_length']['total_bp'])
            self.assertEqual(sum(row['assembly_length']['n'] for row in rows),data['phyla'][key]['assembly_length']['n'])
            for row in rows:
                length=row['assembly_length'];hist=length['distribution']
                self.assertEqual(sum(hist['bins']),length['n'])
                self.assertEqual(hist['median'],length['median_bp'])
                self.assertLessEqual(hist['min'],hist['median'])
                self.assertLessEqual(hist['median'],hist['max'])
            if key!='experimental':
                for row in rows:self.assertEqual(sum(row['density']['bins']),row['density']['n'])
        self.assertEqual(next(row for row in data['collections'] if row['collection']=='gem')['feature_totals']['training'],2538172)

if __name__=='__main__':unittest.main()
