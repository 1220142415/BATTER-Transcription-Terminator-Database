# BTED — Bacterial Transcript 3′ End Database

[Browse BTED](https://bted.xulab.science/) · [Data notes](https://bted.xulab.science/data-notes) · [Current release](docs/releases/current.md) · [Report an issue](https://github.com/1220142415/BATTER-Transcription-Terminator-Database/issues)

BTED lets you compare published bacterial RNA 3′ ends with BATTER predictions and available sequencing signals on the same reference. Select a collection, search by identifier, then open a genome to inspect tracks or download study files.

- [Experimental](https://bted.xulab.science/experimental) — transcript 3′ ends grouped by publication and reference assembly.
- [GTDB](https://bted.xulab.science/gtdb) — predicted terminators by assembly accession.
- [GEM](https://bted.xulab.science/gem) — predictions and candidate stem-loop regions by OTU ID.

## Maintain BTED

| Task | Start here |
|---|---|
| Change a page, API or track | [Code map](docs/ARCHITECTURE.md) · [Script index](scripts/README.md) |
| Build, preview or deploy the Worker | [Deployment guide](docs/deployment.md) |
| Create an empty local database or update a collection | [Database guide](database/README.md) |
| Trace scientific inputs and analysis code | [Data inventory](data/README.md) · [Experimental files](docs/experimental-files.md) · [Reproducibility](docs/REPRODUCIBILITY.md) |

A checkout contains source code and fixed scientific inputs. Cloudflare D1 holds live registrations and metadata; [Hugging Face](https://huggingface.co/datasets/liurulong/terminator) hosts versioned data files. GitHub validates changes without deploying them.

## Local checks

From the repository root, use Python 3.12+ with SQLite JSON and FTS5 support, and Node.js 24. Activate a virtual environment first.

```sh
python -m pip install -r scripts/requirements-test.txt
npm ci --prefix jbrowse-plugin
npm --prefix jbrowse-plugin run check
npm --prefix jbrowse-plugin run build
python scripts/init_database.py
python -m unittest discover -s tests -p 'test*.py' -q
node --test tests/*.mjs
```

These checks need no live D1 connection. See [Contributing](CONTRIBUTING.md) for change-specific checks.

## Citation and reuse

Cite the [original studies](docs/SOURCES.md) for experimental data and [Jin et al., *Microbiome* (2026)](https://doi.org/10.1186/s40168-026-02454-1) for BATTER predictions. Record the collection, reference accession and file revision. Third-party data retain their own terms. This repository does not declare a software license.
