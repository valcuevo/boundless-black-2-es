import { patchBoundlessBlack2 } from "./patcher.js?v=6";

self.onmessage = async (event) => {
  const { hackBuffer, esBuffer } = event.data;

  const report = (percent, message) => {
    self.postMessage({ type: "progress", percent, message });
  };

  try {
    report(2, "Cargando manifiesto y parches comprimidos...");
    const manifestRes = await fetch("./parches/manifest.json?v=6");
    if (!manifestRes.ok) throw new Error("No se pudo cargar parches/manifest.json.");
    const manifest = await manifestRes.json();

    const [p2Res, p3Res, pkbRes, pdxRes, p9Res, gfxRes] = await Promise.all([
      fetch(`./${manifest.patches.a_0_0_2.file}?v=6`),
      fetch(`./${manifest.patches.a_0_0_3.file}?v=6`),
      fetch(`./${manifest.patches.a_1_2_0.file}?v=6`),
      fetch(`./${manifest.patches.a_2_9_6.file}?v=6`),
      fetch(`./${manifest.patches.arm9.file}?v=6`),
      esBuffer ? fetch(`./${manifest.rutas_graficos_file}?v=6`) : Promise.resolve(null),
    ]);

    if (!p2Res.ok || !p3Res.ok || !pkbRes.ok || !pdxRes.ok || !p9Res.ok) {
      throw new Error("No se pudieron descargar los archivos de parche locales.");
    }

    const [p2Buf, p3Buf, pkbBuf, pdxBuf, p9Buf, rutasGraficos] = await Promise.all([
      p2Res.arrayBuffer(),
      p3Res.arrayBuffer(),
      pkbRes.arrayBuffer(),
      pdxRes.arrayBuffer(),
      p9Res.arrayBuffer(),
      gfxRes ? gfxRes.json() : Promise.resolve(null),
    ]);

    const hackRomBytes = new Uint8Array(hackBuffer);
    const esRomBytes = esBuffer ? new Uint8Array(esBuffer) : null;

    const result = await patchBoundlessBlack2({
      hackRomBytes,
      esRomBytes,
      manifest,
      rutasGraficos,
      gzPatches: {
        a_0_0_2: new Uint8Array(p2Buf),
        a_0_0_3: new Uint8Array(p3Buf),
        a_1_2_0: new Uint8Array(pkbBuf),
        a_2_9_6: new Uint8Array(pdxBuf),
        arm9: new Uint8Array(p9Buf),
      },
      onProgress: report,
    });

    const outBuffer = result.romBytes.buffer;
    self.postMessage(
      {
        type: "done",
        romBuffer: outBuffer,
        filename: manifest.output_filename,
        stats: result.stats,
      },
      [outBuffer]
    );
  } catch (err) {
    self.postMessage({
      type: "error",
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
