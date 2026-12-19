"""Draw whole-genome GC versus TPE prediction records/Mb for 1,000 genomes."""
import argparse
import collections
import csv
import json
import math
import statistics
import sys
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.lines import Line2D
from matplotlib.ticker import MaxNLocator, PercentFormatter
import mpmath as mp
import numpy as np

# Same phylum colors as the current 1,000-tip phylogeny.
COLORS = {
    "p__Proteobacteria": "#4878A8",
    "p__Actinobacteriota": "#EE854A",
    "p__Bacteroidota": "#6ACC64",
    "p__Firmicutes_A": "#D65F5F",
    "p__Firmicutes": "#956CB4",
    "p__Patescibacteria": "#8C613C",
    "p__Chloroflexota": "#DC7EC0",
    "p__Cyanobacteria": "#D5BB67",
    "p__Planctomycetota": "#82C6E2",
    "p__Verrucomicrobiota": "#66A5A0",
}
OTHER = "#A9B1BB"
INK = "#26313A"


def ranks(values):
    order = sorted(range(len(values)), key=lambda i: values[i])
    ranked = [0.0] * len(values)
    start = 0
    while start < len(order):
        end = start + 1
        while end < len(order) and values[order[end]] == values[order[start]]:
            end += 1
        for i in order[start:end]:
            ranked[i] = (start + 1 + end) / 2
        start = end
    return ranked


def two_sided_p(coefficient, n):
    # Two-sided t tail with n-2 df; the usual large-sample Spearman approximation.
    mp.mp.dps = 60
    r = mp.mpf(str(coefficient))
    return float(mp.betainc(mp.mpf(n - 2) / 2, mp.mpf("0.5"),
                          0, 1 - r * r, regularized=True))


def read_data(path):
    with path.open(encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.DictReader(handle, delimiter="\t"))
    if len(rows) != 1000 or len({r["accession"] for r in rows}) != 1000:
        raise ValueError("Expected exactly 1,000 unique assembly accessions")
    for row in rows:
        bases, count = int(row["genome_length_bp"]), int(row["tpe_prediction_count"])
        if bases <= 0 or count < 0:
            raise ValueError(f"Invalid genome length or prediction count: {row['accession']}")
        row["gc"] = float(row["genome_gc_percent"])
        row["density"] = count * 1e6 / bases
        if not math.isfinite(row["gc"]) or not 0 <= row["gc"] <= 100:
            raise ValueError(f"Invalid GC: {row['accession']}")
        if abs(row["density"] - float(row["tpe_density_per_mb"])) > 1e-8:
            raise ValueError(f"Stored density disagrees with count/length: {row['accession']}")
    return rows


def render(data, out_dir):
    rows = read_data(data)
    counts = collections.Counter(r["phylum"] for r in rows)
    top = sorted(counts, key=lambda p: (-counts[p], p))[:10]
    if set(top) != set(COLORS):
        raise ValueError("Phylum color mapping differs from the current top ten")
    x = np.array([r["gc"] for r in rows])
    y = np.array([r["density"] for r in rows])
    n = len(rows)
    pearson = statistics.correlation(x, y)
    spearman = statistics.correlation(ranks(x), ranks(y))
    slope = float(np.dot(x - x.mean(), y - y.mean()) / np.dot(x - x.mean(), x - x.mean()))
    intercept = float(y.mean() - slope * x.mean())
    result = {
        "data": str(data.resolve()), "n_genomes": n, "n_phyla": len(counts),
        "displayed_genomes": n,
        "tpe_records_total": sum(int(r["tpe_prediction_count"]) for r in rows),
        "density_definition": "TPE-supported prediction records / full assembly length in Mb; includes RNIE,batter; excludes RNIE-only",
        "spearman_rho": spearman, "spearman_p_two_sided": two_sided_p(spearman, n),
        "pearson_r": pearson, "pearson_p_two_sided": two_sided_p(pearson, n),
        "p_value_method": "Ordinary two-sided t test with 998 df; large-sample approximation for Spearman; genomes treated as independent; no phylogenetic correction",
        "line": {"type": "Unadjusted equal-genome ordinary least-squares fit",
                 "slope_records_per_mb_per_gc_pp": slope, "intercept_records_per_mb": intercept},
        "top_phylum_counts": {p: counts[p] for p in top},
        "other_genomes": sum(v for p, v in counts.items() if p not in top),
        "figure_size_mm": [90, 88], "png_dpi": 600,
        "type_sizes_pt": {"axes": 8.5, "ticks": 7.5, "statistics": 7.5, "legend": 7.2, "marginals": 7},
        "marginals": "Percentage of all genomes per bin; GC bins=5 percentage points; density bins=100 records/Mb",
        "software": {"python": sys.version.split()[0], "matplotlib": matplotlib.__version__,
                     "numpy": np.__version__, "mpmath": mp.__version__},
    }

    plt.rcParams.update({
        "font.family": "Arial", "font.size": 8, "text.color": INK,
        "axes.labelcolor": INK, "axes.edgecolor": INK, "axes.linewidth": .6,
        "xtick.color": INK, "ytick.color": INK,
        "xtick.labelsize": 7.5, "ytick.labelsize": 7.5,
        "xtick.major.width": .6, "ytick.major.width": .6,
        "xtick.major.size": 2.5, "ytick.major.size": 2.5,
        "pdf.fonttype": 42, "ps.fonttype": 42, "svg.fonttype": "none",
        "mathtext.fontset": "custom", "mathtext.rm": "Arial", "mathtext.it": "Arial:italic",
        "mathtext.bf": "Arial:bold", "savefig.facecolor": "white",
    })
    fig = plt.figure(figsize=(90 / 25.4, 88 / 25.4), facecolor="white")
    ax = fig.add_axes([.21, .35, .715, .55])
    top_ax = fig.add_axes([.21, .915, .715, .045], sharex=ax)
    right_ax = fig.add_axes([.937, .35, .045, .55], sharey=ax)
    ax.set_xlim(15, 80)
    ax.set_ylim(0, 1600)
    ax.set_xticks(np.arange(20, 81, 10))
    ax.set_yticks(np.arange(0, 1601, 400))
    ax.set_xlabel("Whole-genome GC content (%)", fontsize=8.5, labelpad=3)
    ax.set_ylabel("Predicted terminator density\n(records/Mb)", fontsize=8.5, labelpad=4)
    for spine in ("top", "right"):
        ax.spines[spine].set_visible(False)
    ax.set_axisbelow(True)
    ax.grid(axis="y", color="#E8EBEE", linewidth=.35)

    # Randomize painting order so large phyla do not systematically cover smaller ones.
    order = np.random.default_rng(20261125).permutation(n)
    point_colors = [COLORS.get(rows[i]["phylum"], OTHER) for i in order]
    points = ax.scatter(x[order], y[order], c=point_colors, s=4, alpha=.82,
                        linewidths=.12, edgecolors="white", zorder=3)
    points.set_gid("all-1000-genomes")
    line_x = np.array([x.min(), x.max()])
    ax.plot(line_x, intercept + slope * line_x, color=INK, linewidth=.85,
            linestyle=(0, (4, 2.5)), zorder=4)

    p = result["spearman_p_two_sided"]
    exponent = math.floor(math.log10(p))
    mantissa = p / 10 ** exponent
    stats_text = (f"Spearman $\\rho$ = {spearman:.3f}\n"
                  f"$P$ = {mantissa:.2f} $\\times$ $10^{{{exponent}}}$\n"
                  f"$n$ = {n:,}")
    ax.text(.035, .955, stats_text, transform=ax.transAxes, va="top", ha="left",
            fontsize=7.5, linespacing=1.3, zorder=6)

    weights = np.full(n, 100 / n)
    x_hist, _, _ = top_ax.hist(x, bins=np.arange(15, 81, 5), weights=weights,
                              color="#B9C2CC", edgecolor="white", linewidth=.25)
    y_hist, _, _ = right_ax.hist(y, bins=np.arange(0, 1601, 100), weights=weights,
                                orientation="horizontal", color="#B9C2CC",
                                edgecolor="white", linewidth=.25)
    for marginal in (top_ax, right_ax):
        for spine in marginal.spines.values():
            spine.set_visible(False)
        marginal.tick_params(length=0, labelsize=7, pad=1.5)
    top_ax.tick_params(axis="x", bottom=False, labelbottom=False)
    top_ax.yaxis.set_major_locator(MaxNLocator(nbins=2, integer=True))
    top_ax.yaxis.set_major_formatter(PercentFormatter(xmax=100, decimals=0))
    top_ax.set_ylim(0, max(x_hist) * 1.10)
    top_ax.set_yticks([10])
    right_ax.tick_params(axis="y", left=False, labelleft=False)
    right_ax.xaxis.set_major_locator(MaxNLocator(nbins=2, integer=True))
    right_ax.xaxis.set_major_formatter(PercentFormatter(xmax=100, decimals=0))
    right_ax.set_xlim(0, max(y_hist) * 1.12)
    right_ax.set_xticks([v for v in (10, 20, 30) if v < right_ax.get_xlim()[1]])
    right_ax.xaxis.tick_top()
    for label in right_ax.get_xticklabels():
        label.set_horizontalalignment("right")

    labels = [p.removeprefix("p__") + f" ({counts[p]})" for p in top]
    labels.append(f"Other phyla ({result['other_genomes']})")
    legend_colors = [COLORS[p] for p in top] + [OTHER]
    handles = [Line2D([], [], marker="o", linestyle="", markersize=3.5,
                      markerfacecolor=c, markeredgecolor="white", markeredgewidth=.3)
               for c in legend_colors]
    # Matplotlib fills columns. Reorder to display descending abundance across rows.
    indices = [i for col in range(2) for i in range(col, len(labels), 2)]
    legend = fig.legend([handles[i] for i in indices], [labels[i] for i in indices],
                       loc="lower left", bbox_to_anchor=(.075, .015, .905, .235),
                       mode="expand", ncols=2, frameon=False, fontsize=7.2,
                       handlelength=.7, handletextpad=.3, labelspacing=.45,
                       borderaxespad=0, columnspacing=.8)

    out_dir.mkdir(parents=True, exist_ok=True)
    stem = out_dir / "genome_gc_prediction_density"
    fig.canvas.draw()
    renderer = fig.canvas.get_renderer()
    for label in [ax.xaxis.label, ax.yaxis.label, *legend.get_texts()]:
        box = label.get_window_extent(renderer)
        if not (box.x0 >= 0 and box.y0 >= 0 and box.x1 <= fig.bbox.x1 and box.y1 <= fig.bbox.y1):
            raise ValueError(f"Text outside figure: {label.get_text()}")
    assert len(points.get_offsets()) == n
    assert math.isclose(float(x_hist.sum()), 100) and math.isclose(float(y_hist.sum()), 100)
    for ext in ("svg", "pdf"):
        fig.savefig(stem.with_suffix("." + ext))
    fig.savefig(stem.with_suffix(".png"), dpi=600)
    qa = out_dir / "_qa"
    qa.mkdir(exist_ok=True)
    fig.savefig(qa / "preview.png", dpi=220)
    (out_dir / "density_statistics.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    plt.close(fig)
    print(json.dumps({k: result[k] for k in ("n_genomes", "spearman_rho", "spearman_p_two_sided", "pearson_r", "other_genomes")}, indent=2))
    print(f"Wrote {stem.name}: PNG, SVG and PDF")


def main(argv=None):
    assert ranks([30, 10, 10, 20]) == [4, 1.5, 1.5, 3]
    assert math.isclose(two_sided_p(0, 1000), 1)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    args = parser.parse_args(argv)
    render(args.data, args.out_dir)


if __name__ == "__main__":
    main()
