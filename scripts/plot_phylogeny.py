#!/usr/bin/env python3
"""Render the fixed 1,000-genome phylogeny from its saved tree and tip table."""
import argparse
import csv
import math
from collections import Counter
from pathlib import Path

import matplotlib
matplotlib.use('Agg')
import matplotlib.colors as colors
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection, PatchCollection
from matplotlib.patches import Rectangle, Wedge
from Bio import Phylo

INK, GREY = '#183345', '#647480'
OTHER, NO_COVERAGE = '#CDD2D6', '#E7EBEE'
BATTER, BTED = '#557CB0', '#C66B35'
OUTPUT_STEM = 'phylogeny_1000_density_and_experimental_coverage'


def read_tip_rows(path):
    with path.open(encoding='utf-8-sig', newline='') as handle:
        rows = list(csv.DictReader(handle, delimiter='\t'))
    rows.sort(key=lambda row: int(row['tree_index']))
    if len(rows) != 1000 or len({row['assembly_accession'] for row in rows}) != 1000:
        raise ValueError('Expected 1,000 unique annotated genome tips')
    return rows


def render(tree_path, tip_path, output_dir):
    rows = read_tip_rows(Path(tip_path))
    tree = Phylo.read(str(tree_path), 'newick')
    tips = tree.get_terminals()
    if len(tips) != len(rows) or {tip.name for tip in tips} != {row['tree_tip'] for row in rows}:
        raise ValueError('Newick leaves do not match the saved tip annotation table')

    phylum_counts = Counter(row['phylum'] for row in rows)
    top_phyla = sorted(phylum_counts, key=lambda p: (-phylum_counts[p], p))[:10]
    phylum_colors = {}
    for row in rows:
        if row['phylum'] in top_phyla:
            color = row['ring1_phylum_color']
            if row['phylum'] in phylum_colors and phylum_colors[row['phylum']] != color:
                raise ValueError(f'Inconsistent phylum color: {row["phylum"]}')
            phylum_colors[row['phylum']] = color
    if set(phylum_colors) != set(top_phyla):
        raise ValueError('Top-phylum colors are incomplete')

    depths = tree.depths()
    max_depth = max(depths[tip] for tip in tips)
    if max_depth <= 0:
        raise ValueError('Tree has no positive root-to-tip depth')
    n = len(tips)
    degrees = [95 + 350 * i / n for i in range(n)]
    angles = {tip: math.radians(degree) for tip, degree in zip(tips, degrees)}
    for clade in tree.find_clades(order='postorder'):
        if clade.clades:
            angles[clade] = (angles[clade.clades[0]] + angles[clade.clades[-1]]) / 2

    segments, extensions = [], []
    point = lambda radius, angle: (radius * math.cos(angle), radius * math.sin(angle))
    for clade in tree.find_clades():
        radius = depths[clade] / max_depth
        if clade.clades:
            start, end = angles[clade.clades[0]], angles[clade.clades[-1]]
            steps = max(3, math.ceil(abs(end - start) * 90))
            arc = [start + (end - start) * i / (steps - 1) for i in range(steps)]
            segments.append([point(radius, angle) for angle in arc])
            for child in clade.clades:
                segments.append([point(radius, angles[child]), point(depths[child] / max_depth, angles[child])])
        else:
            extensions.append([point(radius, angles[clade]), point(1.025, angles[clade])])

    fig = plt.figure(figsize=(10.2, 7.6), facecolor='white')
    ax = fig.add_axes([0.005, 0.015, 0.72, 0.97])
    ax.add_collection(LineCollection(extensions, colors='#D6DEE3', linewidths=.22))
    ax.add_collection(LineCollection(segments, colors='#6E7F8B', linewidths=.36))

    radii, widths = [1.085, 1.16, 1.235, 1.315], [.060, .055, .055, .065]
    rings, ring_colors = [[] for _ in radii], [[] for _ in radii]
    density_norm, density_cmap = colors.Normalize(0, 1500), plt.get_cmap('viridis')
    span = 350 / n
    for degree, tip, row in zip(degrees, tips, rows):
        if row['tree_tip'] != tip.name:
            raise ValueError('Tip row order differs from Newick leaf order')
        if not math.isclose(float(row['angle_degrees']), degree, abs_tol=1e-7):
            raise ValueError(f'Unexpected saved tip angle: {tip.name}')
        if not math.isclose(float(row['root_to_tip_branch_length']), depths[tip], rel_tol=1e-10, abs_tol=1e-10):
            raise ValueError(f'Branch length changed for tip: {tip.name}')
        for j, (radius, width) in enumerate(zip(radii, widths)):
            rings[j].append(Wedge((0, 0), radius, degree-span/2, degree+span/2, width=width))
        ring_colors[0].append(phylum_colors.get(row['phylum'], OTHER))
        ring_colors[1].append(BATTER if row['ring2_batter_experimental_phylum_covered'].lower() == 'true' else NO_COVERAGE)
        ring_colors[2].append(BTED if row['ring3_bted_experimental_phylum_covered'].lower() == 'true' else NO_COVERAGE)
        density = float(row['tpe_density_per_mb'])
        if not 0 <= density <= 1500:
            raise ValueError(f'TPE density outside the fixed color scale: {tip.name}')
        ring_colors[3].append(density_cmap(density_norm(density)))

    for patches, facecolors in zip(rings, ring_colors):
        ax.add_collection(PatchCollection(patches, facecolors=facecolors, edgecolors='none'))
    ax.set(xlim=(-1.39, 1.39), ylim=(-1.44, 1.39), aspect='equal')
    ax.axis('off')

    scale = .25 / max_depth
    ax.plot([-1.30, -1.30+scale], [-1.36, -1.36], color=INK, lw=1.0)
    ax.text(-1.30, -1.415, '0.25 substitutions/site', fontsize=7.2, color=GREY, va='top')

    x = .755
    fig.text(x, .94, 'Phylum', fontsize=9.5, weight='bold', color=INK)
    legend = [(p.removeprefix('p__'), phylum_colors[p]) for p in top_phyla] + [('Other', OTHER)]
    for i, (label, color) in enumerate(legend):
        y = .905 - i * .027
        fig.patches.append(Rectangle((x, y-.006), .012, .012, transform=fig.transFigure, facecolor=color, edgecolor='none'))
        fig.text(x+.019, y, label, fontsize=7.6, color=INK, va='center')

    fig.text(x, .575, 'Experimental coverage', fontsize=9.2, weight='bold', color=INK)
    for i, (color, label) in enumerate([(BATTER, 'BATTER'), (BTED, 'BTED'), (NO_COVERAGE, 'No phylum reference')]):
        y = .535 - i * .031
        fig.patches.append(Rectangle((x, y-.006), .012, .012, transform=fig.transFigure, facecolor=color, edgecolor='none'))
        fig.text(x+.019, y, label, fontsize=7.5, color=INK, va='center')

    fig.text(x, .395, 'TPE density · records/Mb', fontsize=8.6, weight='bold', color=INK)
    cax = fig.add_axes([x, .355, .205, .017])
    bar = fig.colorbar(plt.cm.ScalarMappable(norm=density_norm, cmap=density_cmap), cax=cax, orientation='horizontal')
    bar.set_ticks([0, 500, 1000, 1500])
    bar.set_ticklabels(['0', '500', '1,000', '1,500'])
    bar.ax.tick_params(labelsize=7, length=2, pad=2)
    bar.outline.set_visible(False)

    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    for extension in ('png', 'pdf', 'svg'):
        fig.savefig(output_dir / f'{OUTPUT_STEM}.{extension}', dpi=240, facecolor='white')
    plt.close(fig)

    densities = [float(row['tpe_density_per_mb']) for row in rows]
    return {'tips': n, 'tree_tips': n, 'top10_phyla': [p.removeprefix('p__') for p in top_phyla],
            'sample_prediction_count': sum(int(row['tpe_prediction_count']) for row in rows),
            'density_color_limits': [0, 1500], 'density_colormap': 'viridis',
            'density_color_saturated_low': sum(value < 0 for value in densities),
            'density_color_saturated_high': sum(value > 1500 for value in densities),
            'density_values_modified': 0,
            'display_style': 'tree and four rings; separate legend; no title, subtitle, leaf labels, ring numbers, or footer',
            'branch_length_scale': 'substitutions per site',
            'experimental_coverage_display': 'binary',
            'ring_order': ['top10_phylum', 'BATTER_experimental_phylum_coverage',
                           'BTED_experimental_phylum_coverage', 'TPE_density'],
            'phylum_legend_location': 'separate; no phylum labels on circle',
            'covered_phyla': {
                'BATTER': len({row['phylum'] for row in rows if row['ring2_batter_experimental_phylum_covered'].lower() == 'true'}),
                'BTED': len({row['phylum'] for row in rows if row['ring3_bted_experimental_phylum_covered'].lower() == 'true'}),
            }}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--tree', type=Path, required=True)
    parser.add_argument('--annotations', type=Path, required=True)
    parser.add_argument('--out-dir', type=Path, required=True)
    args = parser.parse_args(argv)
    print(render(args.tree, args.annotations, args.out_dir))


if __name__ == '__main__':
    main()
