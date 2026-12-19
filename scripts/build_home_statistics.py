"""Build a static homepage snapshot from reviewed local directory inputs."""
from __future__ import annotations

import argparse
from collections import defaultdict
from datetime import date
import json
from pathlib import Path
import sqlite3
from statistics import median

ROOT = Path(__file__).resolve().parents[1]


def distribution(values):
    if not values:
        return dict(n=0, median=None, min=None, max=None, bins=[])
    low, high = min(values), max(values)
    bins = [0] * (20 if high > low else 1)
    for value in values:
        index = min(19, int(20 * (value - low) / (high - low))) if high > low else 0
        bins[index] += 1
    return dict(n=len(values), median=median(values), min=low, max=high, bins=bins)


def aggregate(rows, prediction_density):
    groups = {}
    densities = defaultdict(list)
    lengths = defaultdict(list)
    for row in rows:
        phylum = row['phylum'] or ''
        group = groups.setdefault(phylum, dict(phylum=phylum, genomes=0, endpoints=0, predictions=0, training=0))
        group['genomes'] += 1
        for field in ('endpoints', 'predictions', 'training'):
            group[field] += row[field]
        if row['size'] and row['size'] > 0:
            lengths[phylum].append(row['size'])
            if prediction_density and row['predictions'] >= 0:
                densities[phylum].append(row['predictions'] / row['size'] * 1e6)
    for phylum, group in groups.items():
        group['assembly_length'] = length_summary(lengths[phylum])
        group['assembly_length']['distribution'] = distribution(lengths[phylum])
    if prediction_density:
        for phylum, group in groups.items():
            group['density'] = distribution(densities[phylum])
    return sorted(groups.values(), key=lambda row: (-row['genomes'], row['phylum']))


def length_summary(lengths):
    return dict(n=len(lengths), total_bp=sum(lengths), median_bp=median(lengths) if lengths else None)


def database_rows(path, version):
    with sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True) as db:
        db.row_factory = sqlite3.Row
        summary = json.loads(db.execute('SELECT summary_json FROM hf_directory_releases WHERE version=?', (version,)).fetchone()[0])
        storage = summary.get('storage_version', version)
        return [dict(row) for row in db.execute('SELECT phylum,endpoints,predictions,training,size FROM hf_directory_genomes WHERE version=?', (storage,))]


def build_snapshot(collections, directories, captured_at):
    snapshot = dict(metadata_source='snapshot', captured_at=captured_at, collections=collections, phyla={})
    for collection in collections:
        key = collection['collection']
        rows = aggregate(directories[key], key != 'experimental')
        if sum(row['genomes'] for row in rows) != collection['total']:
            raise ValueError(f'{key}: directory membership differs from collection summary')
        counts = {row['phylum']: row['genomes'] for row in rows if row['phylum']}
        if counts != collection['phylum_counts']:
            raise ValueError(f'{key}: phylum counts differ from collection summary')
        for field in ('endpoints', 'predictions', 'training'):
            if field in collection['feature_totals'] and sum(row[field] for row in rows) != collection['feature_totals'][field]:
                raise ValueError(f'{key}: {field} count differs from collection summary')
        snapshot['phyla'][key] = dict(collection=key, version=collection['version'], rows=rows,
            assembly_length=length_summary([row['size'] for row in directories[key] if row['size'] and row['size'] > 0]))
    return snapshot


def experimental_directory(records):
    """Use only catalogue rows, with the same per-study counts shown on the website."""
    visible = [row for row in records if row['referenceStatus']['status'] == 'unified']
    if len({row['batter'][0] for row in visible}) != len(visible):
        raise ValueError('Duplicate experimental assembly in directory pages')
    return [dict(phylum=row['dataset']['taxonomyPhylum'], size=row.get('referenceSize', [None])[0],
        **{field: int(row['dataset'][column]) for field, column in [('endpoints', 'sortEndpoints'), ('predictions', 'sortPredictions'), ('training', 'sortTraining')]}) for row in visible]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--collections', type=Path, required=True, help='Saved /api/collections response')
    parser.add_argument('--gtdb-db', type=Path, required=True)
    parser.add_argument('--gem-db', type=Path, required=True)
    parser.add_argument('--experimental-pages', type=Path, required=True, help='JSON list of complete experimental directory pages')
    parser.add_argument('--captured-at', default=date.today().isoformat())
    parser.add_argument('--output', type=Path, default=ROOT / 'data/registry/home_statistics.json')
    args = parser.parse_args()
    collections = json.loads(args.collections.read_bytes())['collections']
    directories = {row['collection']: database_rows(getattr(args, row['collection'] + '_db'), row['version']) for row in collections if row['collection'] != 'experimental'}
    pages = json.loads(args.experimental_pages.read_bytes())
    records = [row for page in pages for row in page['rows']]
    directories['experimental'] = experimental_directory(records)
    snapshot = build_snapshot(collections, directories, args.captured_at)
    args.output.write_text(json.dumps(snapshot, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    print(json.dumps({key: dict(groups=len(value['rows']), genomes=sum(row['genomes'] for row in value['rows'])) for key, value in snapshot['phyla'].items()}))


if __name__ == '__main__':
    main()
