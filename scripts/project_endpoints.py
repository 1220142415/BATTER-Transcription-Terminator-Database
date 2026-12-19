"""Run UCSC tools and retain conservative, traceable endpoint projections."""
import collections
import argparse
import concurrent.futures
import csv
import json
import subprocess
import threading
import time
from pathlib import Path
from urllib.parse import quote

ROOT = None
INPUT_ROOT = None
TOOLS = None
TIMINGS = []
TIMING_LOCK = threading.Lock()
COMMAND_LOG = None


def save(path, value):
    path.write_text(json.dumps(value, indent=2) + '\n')


def run(args, label):
    start = time.monotonic()
    with (ROOT / 'logs' / (label + '.log')).open('w') as log:
        subprocess.run(['/usr/bin/time', '-v', *map(str, args)], stdout=log, stderr=log, check=True)
    elapsed = round(time.monotonic() - start, 3)
    with TIMING_LOCK:
        TIMINGS.append({'step': label, 'elapsed_seconds': elapsed, 'command': list(map(str, args))})
        save(COMMAND_LOG, TIMINGS)
    print(label, elapsed, 's', flush=True)


def read_bed(path):
    rows = collections.defaultdict(list)
    for line in path.read_text().splitlines():
        if not line or line.startswith('#'):
            continue
        c = line.split('\t')
        assert len(c) == 6 and int(c[2]) == int(c[1]) + 1 and c[5] in ('+', '-')
        rows[c[3]].append((c[0], int(c[1]), int(c[2]), c[5]))
    return rows


def fasta(path):
    data = {}
    for line in path.read_text().splitlines():
        if line.startswith('>'):
            key = line[1:].split()[0]
            data[key] = []
        elif line:
            data[key].append(line.strip())
    return {key: ''.join(parts).upper() for key, parts in data.items()}


def rc(sequence):
    return sequence.translate(str.maketrans('ACGTN', 'TGCAN'))[::-1]


def window(sequence, pos, strand, flank=50):
    # These inputs are complete circular chromosomes.
    seq = ''.join(sequence[i % len(sequence)] for i in range(pos-flank, pos+flank+1))
    return rc(seq) if strand == '-' else seq


def exact_hits(query, references):
    hits = set()
    for contig, seq in references.items():
        extended = seq + seq[:len(query)-1]
        for strand, needle in [('+', query), ('-', rc(query))]:
            start = extended.find(needle)
            while 0 <= start < len(seq):
                hits.add((contig, (start + len(query)//2) % len(seq), strand))
                if len(hits) > 1:
                    return hits
                start = extended.find(needle, start + 1)
    return hits


def tool_selfcheck():
    directory = ROOT / 'intermediate' / 'selfcheck'
    directory.mkdir(parents=True, exist_ok=True)
    cases = [
        ('insertion', 'chain 1000 src 200 + 0 200 dst 205 + 0 205 1\n80 0 5\n120\n\n',
         [('p1', 0, '+'), ('p2', 79, '-'), ('p3', 80, '+'), ('p4', 199, '-')],
         {'p1': ('dst', 0, 1, '+'), 'p2': ('dst', 79, 80, '-'), 'p3': ('dst', 85, 86, '+'), 'p4': ('dst', 204, 205, '-')}),
        ('reverse', 'chain 1000 src 20 + 0 20 dst 20 - 0 20 1\n20\n\n',
         [('p1', 2, '+'), ('p2', 19, '-')], {'p1': ('dst', 17, 18, '-'), 'p2': ('dst', 0, 1, '+')}),
        ('gap', 'chain 1000 src 205 + 0 205 dst 200 + 0 200 1\n80 5 0\n120\n\n',
         [('p1', 79, '+'), ('p2', 80, '+'), ('p3', 84, '-'), ('p4', 85, '-')],
         {'p1': ('dst', 79, 80, '+'), 'p4': ('dst', 80, 81, '-')})]
    for name, chain, inputs, expected in cases:
        (directory / (name + '.chain')).write_text(chain)
        (directory / (name + '.bed')).write_text(''.join(f'src\t{pos}\t{pos+1}\t{rid}\t0\t{strand}\n' for rid, pos, strand in inputs))
        run([TOOLS/'liftOver', '-minMatch=1.0', '-multiple', '-noSerial', directory/(name+'.bed'), directory/(name+'.chain'), directory/(name+'.mapped'), directory/(name+'.unmapped')], 'selfcheck-'+name)
        actual = read_bed(directory/(name+'.mapped'))
        assert actual == {rid: [record] for rid, record in expected.items()}, (name, actual)
    assert window('ACGT', 0, '+', 2) == 'GTACG'
    assert window('ACGT', 0, '-', 2) == 'CGTAC'
    assert exact_hits('AAA', {'ref': 'AAACCC'}) == {('ref', 1, '+')}
    assert len(exact_hits('AAA', {'ref': 'AAATTT'})) == 2
    save(directory/'accepted.json', {'indel_boundaries': True, 'strand_reversal': True, 'gap_unmapped': True, 'circular_windows': True, 'both_strand_uniqueness': True})


def convert_pair(pair, manifest):
    aid, target = pair['source'], pair['target']
    label = aid + '_to_' + target
    inter = ROOT / 'intermediate' / label
    result = ROOT / 'results' / label
    inter.mkdir(parents=True, exist_ok=True)
    result.mkdir(parents=True, exist_ok=True)
    source_fasta = INPUT_ROOT / manifest['references'][aid]['fasta']
    target_fasta = INPUT_ROOT / manifest['references'][target]['fasta']
    for key, path in [('source', source_fasta), ('target', target_fasta)]:
        run([TOOLS/'faToTwoBit', path, inter/(key+'.2bit')], label+'-'+key+'-2bit')
    # UCSC chain target is the old/source coordinate system; query is new/destination.
    chunks = inter/'chunks'
    chunks.mkdir(exist_ok=True)
    target_length = sum(manifest['references'][target]['contigs'].values())
    chunk_count = pair.get('alignment_chunks', 13)
    chunk_size = (target_length + chunk_count - 1)//chunk_count
    run([TOOLS/'faSplit', 'size', target_fasta, str(chunk_size), chunks/'query', '-extra=2000', '-lift='+str(inter/'query.lft')], label+'-split')
    pieces = sorted(chunks.glob('query*.fa'))
    assert len(pieces) == chunk_count
    def align_piece(piece):
        run([TOOLS/'blat', inter/'source.2bit', piece, piece.with_suffix('.psl'), '-tileSize=12', '-stepSize=6', '-minIdentity=95', '-minScore=100', '-noHead'], label+'-'+piece.stem+'-blat')
    with concurrent.futures.ThreadPoolExecutor(max_workers=chunk_count) as pool:
        list(pool.map(align_piece, pieces))
    run([TOOLS/'liftUp', '-pslQ', '-nohead', inter/'alignment.psl', inter/'query.lft', 'error', *[p.with_suffix('.psl') for p in pieces]], label+'-restore-query-coordinates')
    for line in (inter/'alignment.psl').read_text().splitlines():
        c = line.split('\t')
        assert len(c) == 21 and c[9] in manifest['references'][target]['contigs']
        assert int(c[10]) == target_length and 0 <= int(c[11]) < int(c[12]) <= target_length
    run([TOOLS/'axtChain', '-psl', '-linearGap=medium', '-minScore=1000', inter/'alignment.psl', inter/'source.2bit', inter/'target.2bit', result/'source-to-target.chain'], label+'-chain')
    run([TOOLS/'chainSwap', result/'source-to-target.chain', result/'target-to-source.chain'], label+'-reverse-chain')
    run([TOOLS/'liftOver', '-minMatch=1.0', '-multiple', '-noSerial', INPUT_ROOT/pair['bed'], result/'source-to-target.chain', inter/'mapped.all.bed', inter/'unmapped.bed'], label+'-liftover')
    forward = read_bed(inter/'mapped.all.bed')
    originals = [json.loads(line) for line in (INPUT_ROOT/pair['records_file']).read_text().splitlines()]
    assert len(originals) == pair['records']
    reciprocal_input = []
    for record in originals:
        rid = record['record_id']
        matches = set(forward.get(rid, []))
        if len(matches) == 1:
            c, start, end, strand = next(iter(matches))
            reciprocal_input.append(f'{c}\t{start}\t{end}\t{rid}\t0\t{strand}\n')
    (inter/'reciprocal-input.bed').write_text(''.join(reciprocal_input))
    run([TOOLS/'liftOver', '-minMatch=1.0', '-multiple', '-noSerial', inter/'reciprocal-input.bed', result/'target-to-source.chain', inter/'reciprocal.bed', inter/'reciprocal-unmapped.bed'], label+'-reciprocal')
    reverse = read_bed(inter/'reciprocal.bed')
    source_seqs, target_seqs = fasta(source_fasta), fasta(target_fasta)
    output = []
    accepted_bed, accepted_gff = [], ['##gff-version 3\n']
    source_counts = collections.defaultdict(collections.Counter)
    context_cache = {}
    for original in originals:
        rid = original['record_id']
        contig, pos, strand = original['source_contig'], original['source_position_1based']-1, original['source_strand']
        matches = set(forward.get(rid, []))
        row = {k: original[k] for k in ['record_id', 'source_id', 'pmid', 'original_record_id', 'source_assembly', 'source_contig', 'source_position_1based', 'source_strand', 'target_assembly']}
        row.update(target_contig='', target_position_1based='', target_strand='', candidate_count=len(matches),
                   reciprocal_exact=False, endpoint_base_equal=False, context_101nt_equal=False,
                   source_context_unique=False, target_context_unique=False, status='unmapped')
        if len(matches) > 1:
            row['status'] = 'multiple_targets'
        elif len(matches) == 1:
            dest, start, end, new_strand = next(iter(matches))
            assert 0 <= start < end <= len(target_seqs[dest])
            row.update(target_contig=dest, target_position_1based=end, target_strand=new_strand)
            row['reciprocal_exact'] = set(reverse.get(rid, [])) == {(contig, pos, pos+1, strand)}
            source_context = window(source_seqs[contig], pos, strand)
            target_context = window(target_seqs[dest], start, new_strand)
            row['endpoint_base_equal'] = source_context[50] == target_context[50]
            row['context_101nt_equal'] = source_context == target_context
            if source_context not in context_cache:
                context_cache[source_context] = (exact_hits(source_context, source_seqs), exact_hits(source_context, target_seqs))
            source_hits, target_hits = context_cache[source_context]
            row['source_context_unique'] = source_hits == {(contig, pos, strand)}
            row['target_context_unique'] = target_hits == {(dest, start, new_strand)}
            if not row['reciprocal_exact']:
                row['status'] = 'reciprocal_ambiguous'
            elif set(source_context + target_context) - set('ACGT'):
                row['status'] = 'context_ambiguous_bases'
            elif not row['endpoint_base_equal']:
                row['status'] = 'endpoint_sequence_changed'
            elif not row['context_101nt_equal']:
                row['status'] = 'context_changed'
            elif not row['source_context_unique'] or not row['target_context_unique']:
                row['status'] = 'context_not_unique'
            else:
                row['status'] = 'accepted'
                accepted_bed.append(f'{dest}\t{start}\t{end}\t{aid}_{rid}\t0\t{new_strand}\n')
                attributes = {'ID': aid+'_'+rid, 'source_id': original['source_id'], 'publication_pmid': original['pmid'],
                              'original_assembly': aid, 'original_contig': contig, 'original_position_1based': pos+1,
                              'original_strand': strand, 'original_record_id': original['original_record_id'],
                              'target_assembly': target, 'coordinate_status': 'lifted_verified',
                              'context_101nt': 'exact_unique', 'reference_origin': 'projected'}
                attrs = ';'.join(k+'='+quote(str(v), safe='_.-') for k, v in attributes.items())
                accepted_gff.append(f'{dest}\tBTED_liftOver\tRNA_3prime_end\t{end}\t{end}\t.\t{new_strand}\t.\t{attrs}\n')
        output.append(row)
        source_counts[(row['source_id'], row['pmid'])][row['status']] += 1
    fields = list(output[0])
    for filename, subset in [('mapping.tsv', output), ('exceptions.tsv', [r for r in output if r['status'] != 'accepted'])]:
        with (result/filename).open('w', newline='') as handle:
            writer = csv.DictWriter(handle, fieldnames=fields, delimiter='\t', lineterminator='\n')
            writer.writeheader()
            writer.writerows(subset)
    (result/'accepted.bed').write_text(''.join(accepted_bed))
    (result/'accepted.gff3').write_text(''.join(accepted_gff))
    # Original source records remain usable and complete alongside the derived coordinates.
    (result/'original-records.jsonl').write_bytes((INPUT_ROOT/pair['records_file']).read_bytes())
    counts = collections.Counter(r['status'] for r in output)
    accepted = [r for r in output if r['status'] == 'accepted']
    summary = {'source_assembly': aid, 'target_assembly': target, 'source_records': len(output),
               'source_unique_endpoints': pair['source_unique_endpoints'], 'status_counts': dict(counts),
               'accepted_unique_endpoints': len({(r['target_contig'], r['target_position_1based'], r['target_strand']) for r in accepted}),
               'accepted_position_changed': sum(r['source_position_1based'] != r['target_position_1based'] for r in accepted),
               'by_source': [{'source_id': sid, 'pmid': pmid, 'counts': dict(count)} for (sid, pmid), count in source_counts.items()],
               'originals_preserved': True, 'chain_origin': 'Generated with UCSC BLAT/axtChain; not a precomputed UCSC mapping',
               'acceptance': 'Single distinct target; reciprocal exact through swapped chain; identical endpoint and 101nt strand-oriented context; source and target context unique across both strands.',
               'reference_topology': 'circular', 'coordinate_systems': {'BED': '0-based half-open', 'TSV_and_GFF3': '1-based closed'},
               'publication_state': 'candidate_not_uploaded_not_registered_not_deployed',
               'website_labels': {'original': 'Original reference', 'projected': 'Mapped to reference', 'exception': 'Retained on original reference'},
               'future_integration': 'Keep old assembly pages/files; expose both coordinates and mapping status. Recompute target CDS/primary and deduplication on publication; continuous signal and source-sequence predictions stay on original reference.'}
    assert sum(counts.values()) == pair['records'] and len(accepted_bed) == counts['accepted']
    assert set(forward) <= {r['record_id'] for r in originals}
    save(result/'summary.json', summary)
    print(label, json.dumps(summary['status_counts']), flush=True)
    return summary


def main(argv=None):
    global ROOT, INPUT_ROOT, TOOLS, COMMAND_LOG
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input-root', type=Path, required=True, help='Root containing inputs/manifest.json and its referenced input files')
    parser.add_argument('--output-dir', type=Path, required=True, help='Directory for results, intermediate files and logs')
    parser.add_argument('--tools-dir', type=Path, required=True, help='Directory containing the recorded UCSC Kent executables')
    parser.add_argument('--source', help='Convert only this source; preserve completed pair results')
    args = parser.parse_args(argv)
    INPUT_ROOT, ROOT, TOOLS = args.input_root.resolve(), args.output_dir.resolve(), args.tools_dir.resolve()
    for directory in ('logs', 'results'):
        (ROOT/directory).mkdir(parents=True, exist_ok=True)
    COMMAND_LOG = ROOT/'logs/commands.json'
    TIMINGS.clear()
    manifest = json.loads((INPUT_ROOT/'inputs/manifest.json').read_text())
    pairs = [p for p in manifest['pairs'] if not args.source or p['source'] == args.source]
    assert pairs, 'Source not in manifest'
    if args.source:
        COMMAND_LOG = ROOT/'logs'/('commands-'+args.source+'.json')
    else:
        tool_selfcheck()
    # The single-source increment can use all 26 workers; full reruns serialize
    # these pairs to keep the maximum concurrent BLAT count at 26.
    pair_workers = 1 if any(p.get('alignment_chunks', 13) > 13 for p in pairs) else 2
    with concurrent.futures.ThreadPoolExecutor(max_workers=pair_workers) as pool:
        list(pool.map(lambda pair: convert_pair(pair, manifest), pairs))
    summaries = [json.loads((ROOT/'results'/(p['source']+'_to_'+p['target'])/'summary.json').read_text()) for p in manifest['pairs']]
    save(ROOT/'results/summary.json', {'pairs': summaries, 'total_records': sum(s['source_records'] for s in summaries),
                                    'accepted_records': sum(s['status_counts'].get('accepted', 0) for s in summaries)})


if __name__ == '__main__':
    main()
