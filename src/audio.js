// Áudio do WhatsApp (ogg/opus em base64) → texto, com ffmpeg + whisper rodando no próprio servidor.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const MODELO = process.env.WHISPER_MODELO || '/modelos/ggml-small-q5_1.bin';
const rodar = (cmd, args, ms) => new Promise((ok, erro) => {
  execFile(cmd, args, { timeout: ms, maxBuffer: 4 * 1024 * 1024 }, (e, saida) => e ? erro(e) : ok(saida));
});

let fila = Promise.resolve(); // um áudio por vez: o servidor tem 2 núcleos
let naFila = 0; // no máximo 6 esperando, para uma enxurrada de áudios não travar o servidor
function transcrever(b64) {
  if (naFila >= 6) return Promise.reject(new Error('fila de áudio cheia'));
  naFila++;
  const tarefa = fila.then(async () => {
    const base = path.join(os.tmpdir(), 'audio-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
    try {
      fs.writeFileSync(base + '.ogg', Buffer.from(b64, 'base64'));
      await rodar('ffmpeg', ['-loglevel', 'error', '-y', '-i', base + '.ogg', '-ar', '16000', '-ac', '1', '-t', '120', base + '.wav'], 30000);
      const saida = await rodar('whisper-cli', ['-m', MODELO, '-l', 'pt', '-nt', '-np', '-t', '2', '-f', base + '.wav'], 120000);
      return saida.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
    } finally {
      for (const ext of ['.ogg', '.wav']) fs.rmSync(base + ext, { force: true });
    }
  });
  tarefa.then(() => naFila--, () => naFila--);
  fila = tarefa.catch(() => {});
  return tarefa;
}

module.exports = { transcrever };
