const dzHack = document.getElementById("dz-hack");
const inputHack = document.getElementById("input-hack");
const statusHack = document.getElementById("status-hack");

const dzEs = document.getElementById("dz-es");
const inputEs = document.getElementById("input-es");
const statusEs = document.getElementById("status-es");

const btnPatch = document.getElementById("btn-patch");
const progressWrap = document.getElementById("progress-wrap");
const progressLabel = document.getElementById("progress-label");
const progressPct = document.getElementById("progress-pct");
const progressFill = document.getElementById("progress-fill");
const alertBox = document.getElementById("alert-box");

let hackFile = null;
let esFile = null;
let manifest = null;
let isWorking = false;

async function loadManifest() {
  try {
    const res = await fetch("./parches/manifest.json?v=6");
    if (!res.ok) throw new Error("No se encontró parches/manifest.json");
    manifest = await res.json();
  } catch (err) {
    showAlert(
      "error",
      "No se pudo cargar la configuración de parches. Abre esta página mediante un servidor HTTP local (no como archivo file://)."
    );
  }
}

function showAlert(kind, text) {
  alertBox.className = `alert ${kind}`;
  alertBox.textContent = text;
}

function clearAlert() {
  alertBox.className = "alert hidden";
  alertBox.textContent = "";
}

function setProgress(percent, text) {
  progressWrap.classList.remove("hidden");
  progressFill.style.width = `${percent}%`;
  progressPct.textContent = `${Math.round(percent)} %`;
  progressLabel.textContent = text;
}

function readAscii(bytes, off, len) {
  let s = "";
  for (let i = 0; i < len; i++) {
    const c = bytes[off + i];
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}

async function quickValidateHeader(file, role) {
  const headBuf = await file.slice(0, 0x200).arrayBuffer();
  const b = new Uint8Array(headBuf);
  if (b.length >= 4) {
    if (b[0] === 0x50 && b[1] === 0x4b) {
      return { ok: false, msg: "Has subido un archivo .zip. Descomprímelo primero para sacar el .nds." };
    }
    if (b[0] === 0x52 && b[1] === 0x61 && b[2] === 0x72) {
      return { ok: false, msg: "Has subido un archivo .rar. Descomprímelo primero para sacar el .nds." };
    }
    if (b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc) {
      return { ok: false, msg: "Has subido un archivo .7z. Descomprímelo primero para sacar el .nds." };
    }
  }
  if (!manifest) return { ok: true, msg: `${file.name} (${(file.size / 1048576).toFixed(1)} MB)` };

  const dv = new DataView(headBuf);
  const code = readAscii(b, 12, 4);

  if (role === "hack") {
    const exp = manifest.expected_hack_rom;
    if (file.size !== exp.size) {
      return {
        ok: false,
        msg: `Tamaño incorrecto (${(file.size / 1048576).toFixed(1)} MB). Se esperaba Boundless Black 2 v1.0.8.nds (512,0 MB).`,
      };
    }
    if (code === manifest.expected_es_rom.game_code) {
      return {
        ok: false,
        msg: "Esta es Pokémon Edición Negra 2 (España). Ponla en el selector 2 (abajo), no aquí.",
      };
    }
    const arm9Off = dv.getUint32(0x20, true);
    const arm9Sz = dv.getUint32(0x2c, true);
    const crc = dv.getUint16(0x15e, true);
    if (code !== exp.game_code || arm9Off !== exp.arm9_off || arm9Sz !== exp.arm9_size || crc !== exp.header_crc16) {
      return {
        ok: false,
        msg: `ROM no reconocida como Boundless Black 2 v1.0.8 inglesa limpia (código ${code || "?"}).`,
      };
    }
    return { ok: true, msg: `Verificada: ${file.name} (512,0 MB · Boundless Black 2 v1.0.8)` };
  } else {
    const exp = manifest.expected_es_rom;
    if (file.size !== exp.size) {
      return {
        ok: false,
        msg: `Tamaño incorrecto (${(file.size / 1048576).toFixed(1)} MB). Se esperaba Edición Negra 2 (España) de 512,0 MB.`,
      };
    }
    if (code === manifest.expected_hack_rom.game_code) {
      return {
        ok: false,
        msg: "Esta es Boundless Black 2. Pon aquí Pokémon Edición Negra 2 (España) (código IRES).",
      };
    }
    if (code !== exp.game_code) {
      return {
        ok: false,
        msg: `Esta ROM no es Pokémon Edición Negra 2 (España) (código detectado: ${code || "?"}).`,
      };
    }
    return { ok: true, msg: `Verificada: ${file.name} (512,0 MB · Edición Negra 2 ES)` };
  }
}

function updateButtonState() {
  btnPatch.disabled = !hackFile || !esFile || isWorking || !manifest;
  if (hackFile && esFile) {
    btnPatch.textContent = "Traducir ROM al Español (Textos + Gráficos ES)";
  } else if (hackFile && !esFile) {
    btnPatch.textContent = "Falta cargar Pokémon Edición Negra 2 (España)";
  } else if (!hackFile && esFile) {
    btnPatch.textContent = "Falta cargar Boundless Black 2 v1.0.8 (Inglés)";
  } else {
    btnPatch.textContent = "Carga ambas ROMs para traducir";
  }
}

async function handleSelect(file, role) {
  if (!file) return;
  clearAlert();
  const check = await quickValidateHeader(file, role);
  if (role === "hack") {
    dzHack.classList.remove("valid", "invalid");
    if (check.ok) {
      hackFile = file;
      dzHack.classList.add("valid");
    } else {
      hackFile = null;
      dzHack.classList.add("invalid");
    }
    statusHack.textContent = check.msg;
  } else {
    dzEs.classList.remove("valid", "invalid");
    if (check.ok) {
      esFile = file;
      dzEs.classList.add("valid");
    } else {
      esFile = null;
      dzEs.classList.add("invalid");
    }
    statusEs.textContent = check.msg;
  }
  updateButtonState();
}

function bindDropzone(dz, input, role) {
  dz.addEventListener("click", () => {
    if (isWorking) return;
    input.click();
  });
  input.addEventListener("change", () => {
    if (input.files && input.files[0]) {
      handleSelect(input.files[0], role);
    }
  });
  dz.addEventListener("dragover", (e) => {
    e.preventDefault();
    if (!isWorking) dz.classList.add("dragover");
  });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    if (!isWorking && e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleSelect(e.dataTransfer.files[0], role);
    }
  });
}

bindDropzone(dzHack, inputHack, "hack");
bindDropzone(dzEs, inputEs, "es");

btnPatch.addEventListener("click", async () => {
  if (!hackFile || !esFile || isWorking) return;
  isWorking = true;
  clearAlert();
  updateButtonState();

  try {
    setProgress(1, "Leyendo ROMs en memoria local...");
    const hackBuffer = await hackFile.arrayBuffer();
    const esBuffer = esFile ? await esFile.arrayBuffer() : null;

    const worker = new Worker("./worker.js?v=6", { type: "module" });
    const transfers = esBuffer ? [hackBuffer, esBuffer] : [hackBuffer];

    worker.onmessage = (e) => {
      const msg = e.data;
      if (msg.type === "progress") {
        setProgress(msg.percent, msg.message);
      } else if (msg.type === "done") {
        worker.terminate();
        const blob = new Blob([msg.romBuffer], { type: "application/octet-stream" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = msg.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);

        const s = msg.stats;
        showAlert(
          "success",
          `¡Listo! Se ha descargado ${msg.filename} (${(s.size / 1048576).toFixed(1)} MB · ` +
            `${s.mode} · CRC16 0x${s.crc16.toString(16).toUpperCase()}).`
        );
        isWorking = false;
        updateButtonState();
      } else if (msg.type === "error") {
        worker.terminate();
        showAlert("error", `Error al parchear: ${msg.message}`);
        isWorking = false;
        updateButtonState();
      }
    };

    worker.onerror = (err) => {
      worker.terminate();
      showAlert("error", `Error interno en el Web Worker: ${err.message || err}`);
      isWorking = false;
      updateButtonState();
    };

    worker.postMessage({ hackBuffer, esBuffer }, transfers);
  } catch (err) {
    showAlert("error", `Error al leer los archivos: ${err.message || err}`);
    isWorking = false;
    updateButtonState();
  }
});

loadManifest();
