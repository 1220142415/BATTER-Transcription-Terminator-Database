CREATE TABLE bted_gtdb_guard_1218 (ok INTEGER NOT NULL CHECK(ok=1));
UPDATE hf_directory_genomes SET predictions=5040 WHERE version='19d287cdc5dab25026d996be' AND genome_id='GCF_018282115.1' AND predictions=1820 AND size=3832803 AND contigs=4
 AND EXISTS (SELECT 1 FROM gtdb_genome_assets WHERE version='19d287cdc5dab25026d996be' AND genome_id='GCF_018282115.1' AND asset_revision='1244bed00718d8980cda59ea1a80fe21c10d7946')
 AND EXISTS (SELECT 1 FROM hf_directory_genomes WHERE version='202610220000000000000006' AND genome_id='GCF_018282115.1' AND predictions=5040);
INSERT INTO bted_gtdb_guard_1218 VALUES(changes()=1);
UPDATE hf_directory_genomes SET predictions=28122 WHERE version='19d287cdc5dab25026d996be' AND genome_id='GCF_000009765.2' AND predictions=11079 AND size=9119895 AND contigs=2
 AND EXISTS (SELECT 1 FROM gtdb_genome_assets WHERE version='19d287cdc5dab25026d996be' AND genome_id='GCF_000009765.2' AND asset_revision='82368714362a2e1cfab68d840678a434c0c347f0')
 AND EXISTS (SELECT 1 FROM hf_directory_genomes WHERE version='202610220000000000000006' AND genome_id='GCF_000009765.2' AND predictions=28122);
INSERT INTO bted_gtdb_guard_1218 VALUES(changes()=1);
UPDATE hf_directory_genomes SET predictions=25774 WHERE version='19d287cdc5dab25026d996be' AND genome_id='GCF_003932715.1' AND predictions=9997 AND size=8019548 AND contigs=3
 AND EXISTS (SELECT 1 FROM gtdb_genome_assets WHERE version='19d287cdc5dab25026d996be' AND genome_id='GCF_003932715.1' AND asset_revision='5c36246778a2c3bae26f870fc130a10c30230605')
 AND EXISTS (SELECT 1 FROM hf_directory_genomes WHERE version='202610220000000000000006' AND genome_id='GCF_003932715.1' AND predictions=25774);
INSERT INTO bted_gtdb_guard_1218 VALUES(changes()=1);
UPDATE hf_directory_genomes SET predictions=6600 WHERE version='19d287cdc5dab25026d996be' AND genome_id='GCF_000009045.1' AND predictions=3758 AND size=4215606 AND contigs=1
 AND EXISTS (SELECT 1 FROM gtdb_genome_assets WHERE version='19d287cdc5dab25026d996be' AND genome_id='GCF_000009045.1' AND asset_revision='82368714362a2e1cfab68d840678a434c0c347f0')
 AND EXISTS (SELECT 1 FROM hf_directory_genomes WHERE version='202610220000000000000006' AND genome_id='GCF_000009045.1' AND predictions=6600);
INSERT INTO bted_gtdb_guard_1218 VALUES(changes()=1);
UPDATE hf_directory_genomes SET predictions=1943 WHERE version='19d287cdc5dab25026d996be' AND genome_id='GCF_000008685.2' AND predictions=795 AND size=1521208 AND contigs=22
 AND EXISTS (SELECT 1 FROM gtdb_genome_assets WHERE version='19d287cdc5dab25026d996be' AND genome_id='GCF_000008685.2' AND asset_revision='500ac82d948091e94be395439f3f70ffae8c9d1a')
 AND EXISTS (SELECT 1 FROM hf_directory_genomes WHERE version='202610220000000000000006' AND genome_id='GCF_000008685.2' AND predictions=1943);
INSERT INTO bted_gtdb_guard_1218 VALUES(changes()=1);
UPDATE hf_directory_genomes SET predictions=10575 WHERE version='19d287cdc5dab25026d996be' AND genome_id='GCF_000195955.2' AND predictions=3731 AND size=4411532 AND contigs=1
 AND EXISTS (SELECT 1 FROM gtdb_genome_assets WHERE version='19d287cdc5dab25026d996be' AND genome_id='GCF_000195955.2' AND asset_revision='d6b96ddb594aa047756d58e0f44af08bee139c38')
 AND EXISTS (SELECT 1 FROM hf_directory_genomes WHERE version='202610220000000000000006' AND genome_id='GCF_000195955.2' AND predictions=10575);
INSERT INTO bted_gtdb_guard_1218 VALUES(changes()=1);
UPDATE hf_directory_genomes SET predictions=28209 WHERE version='19d287cdc5dab25026d996be' AND genome_id='GCF_005519465.1' AND predictions=10999 AND size=8544086 AND contigs=2
 AND EXISTS (SELECT 1 FROM gtdb_genome_assets WHERE version='19d287cdc5dab25026d996be' AND genome_id='GCF_005519465.1' AND asset_revision='2c15fb6f3390ed43f20e7046b8d39f89232ca990')
 AND EXISTS (SELECT 1 FROM hf_directory_genomes WHERE version='202610220000000000000006' AND genome_id='GCF_005519465.1' AND predictions=28209);
INSERT INTO bted_gtdb_guard_1218 VALUES(changes()=1);
UPDATE hf_directory_releases SET summary_json=json_set(summary_json,'$.feature_totals.predictions',182571570,'$.gtdb_prediction_sets',json('{"GCF_018282115.1":{"run":"BATTER-TPE-20261014","revision":"c3f55fb76528e09abd72799124a88a58b0762f52","count":5040,"contigs":["CP054306.1","CP054307.1","CP054308.1","CP054309.1"],"aliases":{"NZ_CP054306.1":"CP054306.1","NZ_CP054307.1":"CP054307.1","NZ_CP054308.1":"CP054308.1","NZ_CP054309.1":"CP054309.1"},"other":[]},"GCF_000009765.2":{"run":"BATTER-TPE-20261104","revision":"c3f55fb76528e09abd72799124a88a58b0762f52","count":28122,"contigs":["NC_003155.5","NC_004719.1"],"other":[]},"GCF_003932715.1":{"run":"BATTER-TPE-20261014","revision":"c3f55fb76528e09abd72799124a88a58b0762f52","count":25774,"contigs":["CP020700.1"],"aliases":{"NZ_CP020700.1":"CP020700.1"},"other":["NZ_CP020701.1","NZ_CP020702.1"]},"GCF_000009045.1":{"run":"BATTER-TPE-20261014","revision":"c3f55fb76528e09abd72799124a88a58b0762f52","count":6600,"contigs":["NC_000964.3"],"other":[]},"GCF_000008685.2":{"run":"BATTER-TPE-20261014","revision":"c3f55fb76528e09abd72799124a88a58b0762f52","count":1943,"contigs":["NC_001318.1","NC_001903.1","NC_000948.1","NC_000949.1","NC_000950.1","NC_000951.1","NC_000952.1","NC_000953.1","NC_000954.1","NC_001904.1","NC_001849.2","NC_000955.2","NC_001850.1","NC_001851.2","NC_001852.1","NC_001853.1","NC_001854.1","NC_001855.1","NC_001856.1","NC_000957.1","NC_001857.2","NC_000956.1"],"other":[]},"GCF_000195955.2":{"run":"BATTER-TPE-20261014","revision":"c3f55fb76528e09abd72799124a88a58b0762f52","count":10575,"contigs":["NC_000962.3"],"other":[]},"GCF_005519465.1":{"run":"BATTER-TPE-20261014","revision":"c3f55fb76528e09abd72799124a88a58b0762f52","count":28209,"contigs":["CP027858.1","CP027859.1"],"aliases":{"NZ_CP027858.1":"CP027858.1","NZ_CP027859.1":"CP027859.1"},"other":[]}}'))
 WHERE version='202612050000000000000001' AND status='ready' AND json_extract(summary_json,'$.storage_version')='19d287cdc5dab25026d996be' AND json_extract(summary_json,'$.feature_totals.predictions')=182507486
 AND json_type(summary_json,'$.gtdb_prediction_sets') IS NULL
 AND EXISTS (SELECT 1 FROM bted_collections WHERE collection='gtdb' AND version='202612050000000000000001')
 AND EXISTS (SELECT 1 FROM bted_collections WHERE collection='experimental' AND version='202610310000000000000005');
INSERT INTO bted_gtdb_guard_1218 VALUES(changes()=1);
DROP TABLE bted_gtdb_guard_1218;