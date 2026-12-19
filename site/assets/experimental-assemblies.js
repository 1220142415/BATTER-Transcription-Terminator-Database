(function () {
  "use strict";

  const assemblies = [
    ["GCF_000005845.1", "Escherichia coli str. K-12 substr. MG1655", "K-12 substr. MG1655"],
    ["GCF_000005845.2", "Escherichia coli str. K-12 substr. MG1655", "K-12 substr. MG1655"],
    ["GCF_000750555.1", "Escherichia coli BW25113", "BW25113"],
    ["GCF_000195955.2", "Mycobacterium tuberculosis H37Rv", "H37Rv"],
    ["GCF_000277735.2", "Mycobacterium tuberculosis H37RvBroad", "H37RvBroad"],
  ];
  const byAccession = new Map(assemblies.map(([accession, name, strain]) => [accession, { accession, name, strain }]));

  window.BTEDExperimentalAssemblies = {
    referenceLabel(status) {
      return status === "original" ? "Original study assembly" : "";
    },
    referenceNote: "Original study coordinates and complete data are retained here. Coordinate-converted records are also available on the linked reference assembly.",
    displayName(accession, fallback) {
      return byAccession.get(accession)?.name || fallback;
    },
    strainName(accession, fallback) {
      return byAccession.get(accession)?.strain || fallback;
    },
  };
})();
