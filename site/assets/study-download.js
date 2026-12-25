(function () {
  "use strict";
  const root = document.querySelector("[data-genome-page]");
  if (!root) return;
  const genomePackage = ["gtdb", "gem"].includes(root.dataset.collection);
  const packageButton = document.querySelector("[data-download-genome-package]");
  const packageStatus = document.querySelector("[data-package-status]");
  if (!packageButton) return;

  const crcTable = Array.from({ length: 256 }, (_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
    return value >>> 0;
  });

  function gzipStream(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const isBlock = offset => offset + 18 <= bytes.length && view.getUint32(offset) === 0x1f8b0804
      && view.getUint16(offset + 10, true) === 6 && view.getUint32(offset + 12) === 0x42430200;
    const inflate = chunk => new Blob([chunk]).stream().pipeThrough(new DecompressionStream("gzip"));
    if (!isBlock(0)) return inflate(bytes);

    // BGZF consists of separate gzip members. Decode each block, including the last data block.
    let offset = 0;
    return new ReadableStream({
      async pull(controller) {
        if (offset === bytes.length) return controller.close();
        if (!isBlock(offset)) throw new Error("Invalid BGZF block.");
        const end = offset + view.getUint16(offset + 16, true) + 1;
        if (end > bytes.length || end - offset < 28) throw new Error("Invalid BGZF length.");
        const block = await new Response(inflate(bytes.subarray(offset, end))).arrayBuffer();
        offset = end;
        if (block.byteLength) controller.enqueue(new Uint8Array(block));
      }
    });
  }

  async function zipEntry(path, bytes) {
    const source = path.endsWith(".gz") ? gzipStream(bytes) : new Blob([bytes]).stream();
    let size = 0, crc = 0xffffffff;
    const measured = source.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        size += chunk.length;
        for (let i = 0; i < chunk.length; i++) crc = crcTable[(crc ^ chunk[i]) & 255] ^ (crc >>> 8);
        controller.enqueue(chunk);
      }
    }));
    const compressed = measured.pipeThrough(new CompressionStream("deflate-raw"));
    const data = new Uint8Array(await new Response(compressed).arrayBuffer());
    return {name: path.replace(/\.gz$/, ""), data, size, checksum: (crc ^ 0xffffffff) >>> 0};
  }

  function createZip(files) {
    const encoder = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let localOffset = 0;
    files.forEach((file) => {
      const name = encoder.encode(file.name);
      const {data, size, checksum} = file;
      const local = new Uint8Array(30 + name.length);
      const localView = new DataView(local.buffer);
      localView.setUint32(0, 0x04034b50, true);
      localView.setUint16(4, 20, true);
      localView.setUint16(6, 0x0800, true);
      localView.setUint16(8, 8, true);
      localView.setUint32(14, checksum, true);
      localView.setUint32(18, data.length, true);
      localView.setUint32(22, size, true);
      localView.setUint16(26, name.length, true);
      local.set(name, 30);
      localParts.push(local, data);

      const central = new Uint8Array(46 + name.length);
      const centralView = new DataView(central.buffer);
      centralView.setUint32(0, 0x02014b50, true);
      centralView.setUint16(4, 20, true);
      centralView.setUint16(6, 20, true);
      centralView.setUint16(8, 0x0800, true);
      centralView.setUint16(10, 8, true);
      centralView.setUint32(16, checksum, true);
      centralView.setUint32(20, data.length, true);
      centralView.setUint32(24, size, true);
      centralView.setUint16(28, name.length, true);
      centralView.setUint32(42, localOffset, true);
      central.set(name, 46);
      centralParts.push(central);
      localOffset += local.length + data.length;
    });

    const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
    const end = new Uint8Array(22);
    const endView = new DataView(end.buffer);
    endView.setUint32(0, 0x06054b50, true);
    endView.setUint16(8, files.length, true);
    endView.setUint16(10, files.length, true);
    endView.setUint32(12, centralSize, true);
    endView.setUint32(16, localOffset, true);
    return new Blob([...localParts, ...centralParts, end], { type: "application/zip" });
  }

  packageButton.addEventListener("click", async () => {
    const links = Array.from(root.querySelectorAll("[data-package-file][data-zip-path]"));
    packageButton.disabled = true;
    if (packageStatus) packageStatus.textContent = genomePackage ? "Preparing genome files…" : "Preparing study files…";
    try {
      const siteRoot = new URL("../", document.baseURI);
      let assets = [];
      if (!genomePackage && root.dataset.metadataSource !== "d1") {
        const manifest = await fetch(new URL("assets/data-release.json", siteRoot), { credentials: "omit" });
        if (!manifest.ok) throw new Error(`Could not fetch download manifest: ${manifest.status}`);
        assets = Object.values((await manifest.json()).assets);
      }
      const files = await Promise.all(links.map(async (link) => {
        const asset = assets.find((entry) => new URL(entry.url, siteRoot).href === link.href);
        const url = asset?.fallback_url ? new URL(asset.fallback_url, siteRoot).href : link.href;
        const response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
        if (!response.ok || response.status === 206) throw new Error(`Could not fetch ${link.dataset.zipPath}: ${response.status}`);
        return zipEntry(link.dataset.zipPath, new Uint8Array(await response.arrayBuffer()));
      }));
      if (!files.length) throw new Error("No files are available for this genome.");
      if (new Set(files.map(f => f.name)).size !== files.length) throw new Error("Duplicate ZIP member.");
      const blob = createZip(files);
      const objectUrl = URL.createObjectURL(blob);
      const download = document.createElement("a");
      download.href = objectUrl;
      const prefix = genomePackage ? root.dataset.collection.toUpperCase() : "Experimental";
      download.download = `BTED-${prefix}-${root.dataset.assembly}.zip`;
      document.body.append(download);
      download.click();
      download.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
      if (packageStatus) packageStatus.textContent = `ZIP ready: ${download.download}`;
    } catch (error) {
      if (packageStatus) packageStatus.textContent = "Download failed. Check your connection and retry.";
      console.error(error);
    } finally {
      packageButton.disabled = false;
    }
  });
})();
