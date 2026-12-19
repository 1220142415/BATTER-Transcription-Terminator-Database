# Current deployment

Production: [BTED](https://bted.xulab.science/). The [Workers origin](https://bted.1052596411.workers.dev/) remains active.
Updated: **2026-12-19 (Asia/Shanghai)**. Worker `22f809dc-4ef0-44a4-b6bb-e40d72d09d12`, plugin v78. Data notes describes putative terminators downstream of protein-coding genes and cites Jin et al. (2026) directly for the data augmentation pipeline.

## Online collections

| Collection | Directory | Public coverage |
|---|---|---|
| Experimental | `202610310000000000000005` | 29 unified assemblies, 36 publications, 48 datasets, 90,154 records, 72,187 unique sites and 358,972 predicted terminators |
| GTDB | `202612050000000000000001` | 62,291 assemblies and 182,571,570 predicted terminators |
| GEM | `765f663d12e49b06721ca001` | 42,904 genomes, 122,039,507 predicted terminators and 2,538,172 putative terminators |

The Experimental total sums sites per publication and unified assembly. The unique count merges identical contig, position and strand across publications on each assembly. The directory, all 29 detail totals and metadata downloads agree. PMID 40524956 retains 2,110 records without an unverified reuse attribution. Original coordinate files remain registered outside the unified catalogue.

## Registered files

Use each file's D1 registration for the exact revision. These are the principal Hugging Face inputs in addition to the [build pins](../deployment.md#fixed-inputs):

| Input | Revision |
|---|---|
| Experimental extension | `277f829ad3b408f60925122ff2a498c8a158e7c3` |
| Study supplements and corrections | `ae10751e02a471d4c8573eeb2382e9a77b70393d`, `023b12319437bf75b80805c7ae71f204e20c2f3e`, `9454f02ba7e472ea8bd0c7715c9b909c2c837728`, `94d12aee16c79bfd519afb9c01a706fb8f214a6c` |
| Merged endpoints and coordinate projections | `5f543f8142e575eac7e874f149ff5db0031ed5ad`, `f9509d7c0ea35d002caa8b8259d6173c9a71b8f4` |
| CDS supplements and stride-1 prediction inputs | `37941af604724e60339a2bd115430710f66c2479`, `1276a8436cebd8e4a646e7d437a04ae6f944e63d` |
| Experimental expansion and BATTER bundles shared with seven GTDB assemblies | `c3f55fb76528e09abd72799124a88a58b0762f52` |
| Rend-seq replacements | `2f09ac21d915711598954d494a9b6abf136f78d5` |
| GEM references and recovered annotations | `9f81698a3cee64f4eaf90b90cd36d640f38d9315`, `765f663d12e49b06721ca03aecc7d1c64daa78cb` |
| GTDB snapshot and recovered prediction files | `897603723ef8b120a546b852dd6c4b3ccccd6914`, `925a361e2d23bbcee8d6f5d39ddd878347415780` |
| GTDB raw CDS and verified annotations | `0bb4a018c5c7aa109924bf93247143d9db4d0fbd`, `549ec668de5d2a827f4c9569c0d0a16ec9433e5f` |

## Recovery

Preserve GTDB storage `19d287cdc5dab25026d996be`, Experimental storage `202610220000000000000006`, the reference registry and the active GEM bindings. Check live dependencies before changing any version. Follow the [release procedure](../deployment.md#release-and-recovery); previous deployment records are in Git history.
