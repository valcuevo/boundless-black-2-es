/**
 * Motor de parcheo Nintendo DS / NDSi-Enhanced 100% local en JavaScript.
 * Replica con exactitud la lógica DSi-segura de nds_patcher.py y compilar_es.py:
 * - Preserva 536.870.912 bytes (512 MiB exactos) y la región DSi/TWL intacta.
 * - Pre-limpia huecos antiguos antes de reubicar, alinea FAT a 0x200 y recalcula CRC-16.
 * - Soporta fusión parcial de subarchivos NARC desde Edición Negra 2 (Spain)
 *   sin pisar subarchivos nuevos del hack (p. ej. tipo Hada en a/0/8/2 y Mega-Evo en a/0/1/1).
 */

const ALIGN = 0x200;

// --- Utilidades binarias ---

export function alignUp(val, align = ALIGN) {
  return (val + align - 1) & ~(align - 1);
}

export function crc16Nds(bytes) {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let b = 0; b < 8; b++) {
      if (crc & 1) {
        crc = (crc >>> 1) ^ 0xa001;
      } else {
        crc >>>= 1;
      }
    }
  }
  return crc & 0xffff;
}

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[i] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export async function gunzip(compressedBytes) {
  if (typeof DecompressionStream !== "undefined") {
    const ds = new DecompressionStream("gzip");
    const stream = new Blob([compressedBytes]).stream().pipeThrough(ds);
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }
  throw new Error("Tu navegador no soporta DecompressionStream('gzip'). Usa Chrome, Edge o Firefox actualizados.");
}

export function applyXorDiff(srcBytes, diffBytes) {
  const out = new Uint8Array(diffBytes.length);
  const common = Math.min(srcBytes.length, diffBytes.length);
  for (let i = 0; i < common; i++) {
    out[i] = srcBytes[i] ^ diffBytes[i];
  }
  for (let i = common; i < diffBytes.length; i++) {
    out[i] = diffBytes[i];
  }
  return out;
}

// --- Detección de archivos comprimidos / validación de ROMs ---

function detectArchiveFormat(bytes) {
  if (bytes.length >= 4) {
    if (bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05)) return ".zip";
    if (bytes[0] === 0x52 && bytes[1] === 0x61 && bytes[2] === 0x72 && bytes[3] === 0x21) return ".rar";
    if (bytes[0] === 0x37 && bytes[1] === 0x7a && bytes[2] === 0xbc && bytes[3] === 0xaf) return ".7z";
  }
  return null;
}

function readAscii(bytes, offset, len) {
  let s = "";
  for (let i = 0; i < len; i++) {
    const c = bytes[offset + i];
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}

export function validateHackRom(romBytes, manifest) {
  const arch = detectArchiveFormat(romBytes);
  if (arch) {
    throw new Error(
      `Has cargado un archivo comprimido (${arch}). Descomprímelo primero para obtener el archivo .nds.`
    );
  }
  const exp = manifest.expected_hack_rom;
  if (romBytes.length !== exp.size) {
    throw new Error(
      `Tamaño incorrecto (${(romBytes.length / 1048576).toFixed(1)} MB). ` +
        `Se esperaba Boundless Black 2 v1.0.8.nds de 512,0 MB exactos (536.870.912 bytes).`
    );
  }
  const dv = new DataView(romBytes.buffer, romBytes.byteOffset, romBytes.byteLength);
  const gameCode = readAscii(romBytes, 12, 4);
  const arm9Off = dv.getUint32(0x20, true);
  const arm9Size = dv.getUint32(0x2c, true);
  const hdrCrc = dv.getUint16(0x15e, true);

  if (gameCode === manifest.expected_es_rom.game_code) {
    throw new Error(
      "Has cargado 'Pokémon Edición Negra 2 (España)' en el selector 1. " +
        "Arriba debe ir 'Boundless Black 2 v1.0.8.nds' (inglés) y abajo la ROM española."
    );
  }
  if (gameCode !== exp.game_code || arm9Off !== exp.arm9_off || arm9Size !== exp.arm9_size) {
    throw new Error(
      `Esta ROM no coincide con Boundless Black 2 v1.0.8 en inglés ` +
        `(código detectado: ${gameCode || "desconocido"}, arm9: 0x${arm9Off.toString(16)}). ` +
        `Asegúrate de usar la ROM limpia sin parchear de Boundless Black 2 v1.0.8.`
    );
  }
  if (hdrCrc !== exp.header_crc16) {
    throw new Error(
      `La cabecera de la ROM no coincide con Boundless Black 2 v1.0.8 sin modificar ` +
        `(CRC16=0x${hdrCrc.toString(16)}, esperado 0x${exp.header_crc16.toString(16)}).`
    );
  }
  return { gameCode, arm9Off, arm9Size, hdrCrc };
}

export function validateSpanishRom(romBytes, manifest) {
  const arch = detectArchiveFormat(romBytes);
  if (arch) {
    throw new Error(
      `Has cargado un archivo comprimido (${arch}) en el selector 2. Descomprímelo primero para obtener el .nds.`
    );
  }
  const exp = manifest.expected_es_rom;
  if (romBytes.length !== exp.size) {
    throw new Error(
      `Tamaño incorrecto en el selector 2 (${(romBytes.length / 1048576).toFixed(1)} MB). ` +
        `Se esperaba Pokémon Edición Negra 2 (España) de 512,0 MB.`
    );
  }
  const dv = new DataView(romBytes.buffer, romBytes.byteOffset, romBytes.byteLength);
  const gameCode = readAscii(romBytes, 12, 4);
  const hdrCrc = dv.getUint16(0x15e, true);

  if (gameCode === manifest.expected_hack_rom.game_code) {
    throw new Error(
      "Has cargado Boundless Black 2 en el selector 2. En este selector opcional debe ir " +
        "'Pokémon Edición Negra 2 (Spain)' (código IRES)."
    );
  }
  if (gameCode !== exp.game_code) {
    throw new Error(
      `La ROM del selector 2 no es Pokémon Edición Negra 2 (España) ` +
        `(código detectado: ${gameCode || "desconocido"}, esperado: ${exp.game_code}).`
    );
  }
  return { gameCode, hdrCrc };
}

// --- Lector NitroFS (FNT + FAT) ---

export function parseNitroFS(romBytes) {
  const dv = new DataView(romBytes.buffer, romBytes.byteOffset, romBytes.byteLength);
  const fntOff = dv.getUint32(0x40, true);
  const fntSize = dv.getUint32(0x44, true);
  const fatOff = dv.getUint32(0x48, true);
  const fatSize = dv.getUint32(0x4c, true);
  const numFat = fatSize >>> 3;

  const fat = new Array(numFat);
  for (let i = 0; i < numFat; i++) {
    const start = dv.getUint32(fatOff + i * 8, true);
    const end = dv.getUint32(fatOff + i * 8 + 4, true);
    fat[i] = [start, end];
  }

  const pathToId = new Map();

  function walkDir(dirIndex, prefix) {
    const entryOff = fntOff + dirIndex * 8;
    const subtableRel = dv.getUint32(entryOff, true);
    let fileId = dv.getUint16(entryOff + 4, true);
    let pos = fntOff + subtableRel;

    while (pos < fntOff + fntSize) {
      const b = romBytes[pos++];
      if (b === 0) break;
      const isDir = (b & 0x80) !== 0;
      const nameLen = b & 0x7f;
      const name = readAscii(romBytes, pos, nameLen);
      pos += nameLen;
      if (isDir) {
        const subDirId = dv.getUint16(pos, true);
        pos += 2;
        walkDir(subDirId & 0x0fff, `${prefix}${name}/`);
      } else {
        pathToId.set(`${prefix}${name}`, fileId++);
      }
    }
  }

  walkDir(0, "");
  return { fntOff, fntSize, fatOff, fatSize, fat, pathToId };
}

export function readNitroFile(romBytes, fs, path) {
  const fid = fs.pathToId.get(path);
  if (fid === undefined) {
    throw new Error(`Ruta NitroFS no encontrada en la ROM: ${path}`);
  }
  const [s, e] = fs.fat[fid];
  return romBytes.subarray(s, e);
}

// --- Parser y constructor NARC (compatible 100% con ndspy.narc.NARC) ---

export function parseNarc(narcBytes) {
  const dv = new DataView(narcBytes.buffer, narcBytes.byteOffset, narcBytes.byteLength);
  if (readAscii(narcBytes, 0, 4) !== "NARC") {
    throw new Error("Archivo NARC inválido (cabecera NARC ausente).");
  }
  const headerSize = dv.getUint16(12, true); // 0x10
  // BTAF
  const btafOff = headerSize;
  const btafSize = dv.getUint32(btafOff + 4, true);
  const numFiles = dv.getUint32(btafOff + 8, true);
  // BTNF
  const btnfOff = btafOff + btafSize;
  const btnfSize = dv.getUint32(btnfOff + 4, true);
  // GMIF
  const gmifOff = btnfOff + btnfSize;
  const dataBase = gmifOff + 8;

  const files = new Array(numFiles);
  for (let i = 0; i < numFiles; i++) {
    const s = dv.getUint32(btafOff + 12 + i * 8, true);
    const e = dv.getUint32(btafOff + 12 + i * 8 + 4, true);
    files[i] = narcBytes.subarray(dataBase + s, dataBase + e);
  }
  return files;
}

export function buildNarc(files) {
  const numFiles = files.length;
  const btafSize = 12 + numFiles * 8;
  const btnfSize = 20; // Exact ndspy.narc.NARC minimal BTNF (8 hdr + 8 root + 1 end + 3 pad)

  let gmifPayloadSize = 0;
  const offsets = new Array(numFiles);
  for (let i = 0; i < numFiles; i++) {
    const start = gmifPayloadSize;
    const end = start + files[i].length;
    offsets[i] = [start, end];
    gmifPayloadSize = alignUp(end, 4);
  }
  const gmifSize = 8 + gmifPayloadSize;
  const totalSize = 16 + btafSize + btnfSize + gmifSize;

  const out = new Uint8Array(totalSize);
  const dv = new DataView(out.buffer);

  // NARC header (16 bytes)
  out.set([0x4e, 0x41, 0x52, 0x43], 0); // "NARC"
  dv.setUint16(4, 0xfffe, true); // BOM
  dv.setUint16(6, 0x0100, true); // version
  dv.setUint32(8, totalSize, true);
  dv.setUint16(12, 16, true); // header size
  dv.setUint16(14, 3, true); // 3 chunks

  // BTAF
  const btafOff = 16;
  out.set([0x42, 0x54, 0x41, 0x46], btafOff); // "BTAF"
  dv.setUint32(btafOff + 4, btafSize, true);
  dv.setUint32(btafOff + 8, numFiles, true);
  for (let i = 0; i < numFiles; i++) {
    dv.setUint32(btafOff + 12 + i * 8, offsets[i][0], true);
    dv.setUint32(btafOff + 12 + i * 8 + 4, offsets[i][1], true);
  }

  // BTNF (exact ndspy minimal format)
  const btnfOff = btafOff + btafSize;
  out.set([0x42, 0x54, 0x4e, 0x46], btnfOff); // "BTNF"
  dv.setUint32(btnfOff + 4, btnfSize, true);
  dv.setUint32(btnfOff + 8, 8, true); // subtable offset
  dv.setUint16(btnfOff + 12, 0, true); // first file ID
  dv.setUint16(btnfOff + 14, 1, true); // total dirs = 1
  out.set([0x00, 0xff, 0xff, 0xff], btnfOff + 16);

  // GMIF (0x00 padding between 4-byte aligned subfiles)
  const gmifOff = btnfOff + btnfSize;
  out.set([0x47, 0x4d, 0x49, 0x46], gmifOff); // "GMIF"
  dv.setUint32(gmifOff + 4, gmifSize, true);
  const dataBase = gmifOff + 8;
  for (let i = 0; i < numFiles; i++) {
    out.set(files[i], dataBase + offsets[i][0]);
  }
  return out;
}

// --- Gestión de intervalos libres (réplica exacta de nds_patcher.py) ---

function mergeIntervals(intervals) {
  if (intervals.length === 0) return [];
  const sorted = intervals.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i++) {
    const [s, e] = sorted[i];
    const last = merged[merged.length - 1];
    if (s <= last[1]) {
      if (e > last[1]) last[1] = e;
    } else {
      merged.push([s, e]);
    }
  }
  return merged;
}

function getReservedIntervals(dv) {
  const u32 = (off) => dv.getUint32(off, true);
  const arm9Off = u32(0x20);
  const arm9Size = u32(0x2c);
  const arm7Off = u32(0x30);
  const arm7Size = u32(0x3c);
  const fntOff = u32(0x40);
  const fntSize = u32(0x44);
  const fatOff = u32(0x48);
  const fatSize = u32(0x4c);
  const ov9Off = u32(0x50);
  const ov9Size = u32(0x54);
  const ov7Off = u32(0x58);
  const ov7Size = u32(0x5c);
  const iconOff = u32(0x68);
  const hdrSize = Math.max(u32(0x84), 0x4000);

  const reserved = [[0, hdrSize]];
  const blocks = [
    [arm9Off, arm9Size],
    [arm7Off, arm7Size],
    [fntOff, fntSize],
    [fatOff, fatSize],
    [ov9Off, ov9Size],
    [ov7Off, ov7Size],
  ];
  for (const [off, sz] of blocks) {
    if (off > 0 && sz > 0) reserved.push([off, alignUp(off + sz)]);
  }
  if (iconOff > 0) reserved.push([iconOff, alignUp(iconOff + 0x2400)]);

  const ntrUsed = u32(0x80);
  const arm9iOff = u32(0x1c0);
  let ntrCeiling = arm9Off > 0x01000000 ? arm9Off : ntrUsed;
  if (arm9iOff > 0) ntrCeiling = Math.min(ntrCeiling, arm9iOff);

  const dsiUsed = u32(0x210);
  return { reserved, fatOff, fatSize, ntrCeiling, dsiUsed, arm9Off, arm9Size };
}

/**
 * Aplica los parches ES-ES (textos + arm9 + gráficos opcionales) directamente sobre hackRomBytes (in-place).
 *
 * @param {object} opts
 * @param {Uint8Array} opts.hackRomBytes - Bytes de Boundless Black 2 v1.0.8.nds (se modifica in-place para ahorrar RAM)
 * @param {Uint8Array|null} opts.esRomBytes - Bytes opcionales de Pokémon Edición Negra 2 (Spain)
 * @param {object} opts.manifest - Contenido de parches/manifest.json
 * @param {object} opts.rutasGraficos - Contenido de parches/rutas_graficos_es.json
 * @param {object} opts.gzPatches - { a_0_0_2: Uint8Array, a_0_0_3: Uint8Array, arm9: Uint8Array }
 * @param {function} [opts.onProgress] - Callback (percent: number, message: string)
 * @returns {Promise<{ romBytes: Uint8Array, stats: object }>}
 */
export async function patchBoundlessBlack2({
  hackRomBytes,
  esRomBytes = null,
  manifest,
  rutasGraficos,
  gzPatches,
  onProgress = () => {},
}) {
  onProgress(5, "Validando cabecera de Boundless Black 2 v1.0.8...");
  validateHackRom(hackRomBytes, manifest);

  if (esRomBytes) {
    onProgress(10, "Validando Pokémon Edición Negra 2 (España)...");
    validateSpanishRom(esRomBytes, manifest);
  }

  onProgress(15, "Leyendo sistema de archivos NitroFS...");
  const fsHack = parseNitroFS(hackRomBytes);
  const fsEs = esRomBytes ? parseNitroFS(esRomBytes) : null;

  // 1. Reconstruir a/0/0/2, a/0/0/3, a/1/2/0 (teclado ES), a/2/9/6 (DexNav ES) y arm9.bin
  const replacements = new Map(); // path -> Uint8Array

  for (const [idx, key] of ["a_0_0_2", "a_0_0_3", "a_1_2_0", "a_2_9_6"].entries()) {
    const pmeta = manifest.patches[key];
    if (!pmeta || !gzPatches[key]) continue;
    onProgress(20 + idx * 7, `Descomprimiendo y aplicando parche (${pmeta.target})...`);
    const origSlice = readNitroFile(hackRomBytes, fsHack, pmeta.target);
    const srcCrc = crc32(origSlice);
    if (srcCrc !== pmeta.src_crc32) {
      if (key === "a_2_9_6") {
        // Variante v1.0.8+ con a/2/9/6 distinto: omitir de forma segura
        continue;
      }
      throw new Error(
        `Checksum de origen inesperado en ${pmeta.target} (0x${srcCrc.toString(16)} != 0x${pmeta.src_crc32.toString(16)}).`
      );
    }
    const diffBytes = await gunzip(gzPatches[key]);
    const patchedBytes = applyXorDiff(origSlice, diffBytes);
    const dstCrc = crc32(patchedBytes);
    if (dstCrc !== pmeta.dst_crc32) {
      throw new Error(`Error de integridad al aplicar parche en ${pmeta.target}.`);
    }
    replacements.set(pmeta.target, patchedBytes);
  }

  onProgress(50, "Descomprimiendo y aplicando parche binario seguro de arm9.bin...");
  const arm9Meta = manifest.patches.arm9;
  const dvHack = new DataView(hackRomBytes.buffer, hackRomBytes.byteOffset, hackRomBytes.byteLength);
  const arm9Off0 = dvHack.getUint32(0x20, true);
  const arm9Sz0 = dvHack.getUint32(0x2c, true);
  const origArm9 = hackRomBytes.subarray(arm9Off0, arm9Off0 + arm9Sz0);
  const origArm9Crc = crc32(origArm9);
  const origArm9BodyCrc = origArm9.length > 0x800 ? crc32(origArm9.subarray(0x800)) : 0;

  let patchedArm9 = null;
  let arm9PatchedMode = "exacto";

  if (origArm9Crc === arm9Meta.src_crc32) {
    const arm9Diff = await gunzip(gzPatches.arm9);
    patchedArm9 = applyXorDiff(origArm9, arm9Diff);
    if (crc32(patchedArm9) !== arm9Meta.dst_crc32) {
      throw new Error("Error de integridad al aplicar parche en arm9.bin.");
    }
  } else if (arm9Meta.src_body_crc32 && origArm9BodyCrc === arm9Meta.src_body_crc32) {
    // Variante con Secure Area (0x000..0x800) desencriptada: preservar los primeros 0x800 B del usuario
    const arm9Diff = await gunzip(gzPatches.arm9);
    patchedArm9 = applyXorDiff(origArm9, arm9Diff);
    patchedArm9.set(origArm9.subarray(0, 0x800), 0);
    arm9PatchedMode = "secure-area-preservada";
  } else {
    // Variante con parche AP o arm9 distinto: mantener arm9.bin intacto para garantizar estabilidad 100%
    patchedArm9 = null;
    arm9PatchedMode = "omitido-compatible";
  }

  // 2. Opcional: fusionar los 27 paquetes gráficos ES compatibles desde Edición Negra 2 (Spain)
  let graphicsApplied = 0;
  if (esRomBytes && fsEs && rutasGraficos) {
    onProgress(60, "Extrayendo y fusionando gráficos en español desde Edición Negra 2...");
    const fullList = rutasGraficos.compatibles_narc_completo || [];
    for (const item of fullList) {
      const esData = readNitroFile(esRomBytes, fsEs, item.ruta);
      replacements.set(item.ruta, esData.slice());
      graphicsApplied++;
    }

    const partialList = rutasGraficos.compatibles_por_subarchivos || [];
    for (const item of partialList) {
      const safeIds = item.subarchivos_es_compatibles || [];
      if (safeIds.length === 0) continue;
      const hkNarcFiles = parseNarc(readNitroFile(hackRomBytes, fsHack, item.ruta));
      const esNarcFiles = parseNarc(readNitroFile(esRomBytes, fsEs, item.ruta));
      const mergedFiles = hkNarcFiles.slice();
      for (const sid of safeIds) {
        mergedFiles[sid] = esNarcFiles[sid];
      }
      replacements.set(item.ruta, buildNarc(mergedFiles));
      graphicsApplied++;
    }
  }

  // 3. Parcheo NitroFS DSi-seguro in-place (réplica exacta de nds_patcher.py)
  onProgress(78, "Reempaquetando NitroFS (modo DSi-seguro, 512 MiB exactos)...");
  const { reserved, fatOff, fatSize, ntrCeiling, dsiUsed, arm9Off, arm9Size } =
    getReservedIntervals(dvHack);

  const idReplacements = new Map();
  for (const [nitroPath, data] of replacements.entries()) {
    const fid = fsHack.pathToId.get(nitroPath);
    if (fid === undefined) {
      throw new Error(`Ruta NitroFS no encontrada: ${nitroPath}`);
    }
    idReplacements.set(fid, { path: nitroPath, data });
  }

  let minFatStart = 0x7fffffff;
  for (const [s, e] of fsHack.fat) {
    if (e > s && s < minFatStart) minFatStart = s;
  }
  if (minFatStart === 0x7fffffff) minFatStart = 0x4000;
  const allocFloor = Math.max(0x4000, minFatStart);

  // Construir intervalos ocupados excluyendo los archivos que vamos a reemplazar
  const occRaw = reserved.slice();
  for (let fid = 0; fid < fsHack.fat.length; fid++) {
    if (idReplacements.has(fid)) continue;
    const [s, e] = fsHack.fat[fid];
    if (e > s) occRaw.push([s, alignUp(e)]);
  }
  let occupied = mergeIntervals(occRaw);

  // Pre-limpiar huecos antiguos de los archivos reemplazados ANTES de escribir ninguno
  for (const fid of idReplacements.keys()) {
    const [os, oe] = fsHack.fat[fid];
    if (oe > os) {
      hackRomBytes.fill(0xff, os, oe);
    }
  }

  function findFreeGaps(occ, ceiling) {
    const gaps = [];
    let cursor = allocFloor;
    for (const [s, e] of occ) {
      if (s >= ceiling) break;
      if (s > cursor) gaps.push([cursor, Math.min(s, ceiling)]);
      if (e > cursor) cursor = e;
    }
    if (cursor < ceiling) gaps.push([cursor, ceiling]);
    return gaps;
  }

  // Ordenar de mayor a menor (mismo orden determinista que nds_patcher.py)
  const sortedRepls = Array.from(idReplacements.entries()).sort(
    (a, b) => b[1].data.length - a[1].data.length
  );

  let inPlaceCount = 0;
  let relocatedCount = 0;

  for (const [fid, { path, data }] of sortedRepls) {
    const [origS] = fsHack.fat[fid];
    const newLen = data.length;
    const newAlloc = alignUp(newLen);

    let canInplace = false;
    if (origS >= allocFloor && origS + newAlloc <= ntrCeiling) {
      const overlaps = occupied.some(
        ([os, oe]) => !(origS + newAlloc <= os || origS >= oe)
      );
      if (!overlaps) canInplace = true;
    }

    let newS;
    if (canInplace) {
      newS = origS;
      inPlaceCount++;
    } else {
      const gaps = findFreeGaps(occupied, ntrCeiling);
      const fitting = gaps
        .map(([gs, ge]) => [ge - gs, gs, ge])
        .filter(([sz]) => sz >= newAlloc);
      if (fitting.length === 0 && dsiUsed > 0) {
        const tailStart = alignUp(dsiUsed + 0x4000);
        if (tailStart + newAlloc <= hackRomBytes.length) {
          fitting.push([hackRomBytes.length - tailStart, tailStart, hackRomBytes.length]);
        }
      }
      if (fitting.length === 0) {
        throw new Error(`Sin espacio suficiente en la ROM para ${path} (${newLen} bytes).`);
      }
      fitting.sort((a, b) => a[0] - b[0]); // best-fit
      newS = fitting[0][1];
      relocatedCount++;
    }

    const newE = newS + newLen;
    hackRomBytes.set(data, newS);
    if (newAlloc > newLen) {
      hackRomBytes.fill(0xff, newE, newS + newAlloc);
    }

    fsHack.fat[fid] = [newS, newE];
    occupied = mergeIntervals([...occupied, [newS, newS + newAlloc]]);
  }

  // Escribir tabla FAT actualizada
  for (let i = 0; i < fsHack.fat.length; i++) {
    dvHack.setUint32(fatOff + i * 8, fsHack.fat[i][0], true);
    dvHack.setUint32(fatOff + i * 8 + 4, fsHack.fat[i][1], true);
  }

  // 4. Parchear arm9.bin in-place (si aplica) y recalcular CRC-16 de cabecera
  onProgress(92, "Actualizando arm9.bin y CRC-16 de cabecera NTR/DSi...");
  if (patchedArm9) {
    const digestNtrOff = dvHack.getUint32(0x1e0, true);
    const digestNtrSz = dvHack.getUint32(0x1e4, true);
    const arm9Ceiling =
      digestNtrOff > 0 && digestNtrOff + digestNtrSz > arm9Off
        ? digestNtrOff + digestNtrSz
        : alignUp(arm9Off + arm9Size);
    const maxArm9Slot = arm9Ceiling - arm9Off;
    if (patchedArm9.length > maxArm9Slot) {
      throw new Error(`arm9.bin parcheado excede el hueco disponible (${patchedArm9.length} > ${maxArm9Slot}).`);
    }
    hackRomBytes.set(patchedArm9, arm9Off);
    if (patchedArm9.length < arm9Size) {
      hackRomBytes.fill(0xff, arm9Off + patchedArm9.length, arm9Off + arm9Size);
    }
    dvHack.setUint32(0x2c, patchedArm9.length, true);
  }

  const newCrc = crc16Nds(hackRomBytes.subarray(0, 0x15e));
  dvHack.setUint16(0x15e, newCrc, true);

  if (patchedArm9 && newCrc !== manifest.expected_output_crc16) {
    throw new Error(
      `CRC-16 final inesperado: 0x${newCrc.toString(16)} (esperado 0x${manifest.expected_output_crc16.toString(16)}).`
    );
  }

  onProgress(100, "¡ROM traducida y verificada correctamente!");
  return {
    romBytes: hackRomBytes,
    stats: {
      size: hackRomBytes.length,
      crc16: newCrc,
      mode: esRomBytes ? "Completo (Textos + Gráficos ES)" : "Solo Texto (Textos + arm9)",
      arm9PatchedMode,
      graphicsApplied,
      inPlaceCount,
      relocatedCount,
    },
  };
}
