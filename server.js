// Recebe as mensagens da Evolution (webhook interno do Docker, nada exposto na internet),
// passa pelo robô e devolve a resposta pelo mesmo número.
const http = require('http');
const path = require('path');
const { criar, idDoNumero } = require('./src/contas');
const { criarSessoes } = require('./src/sessoes');
const { criarPainel } = require('./src/painel');
const { responder, responderMidia, avisosDoMomento } = require('./src/robo');
const assinatura = require('./src/assinatura');

const PORTA = Number(process.env.PORTA || 3200);
const SEGREDO = process.env.SEGREDO_WEBHOOK || '';
const EVO_URL = (process.env.EVOLUTION_URL || 'http://evolution-api:8080').replace(/\/$/, '');
const EVO_KEY = process.env.EVOLUTION_KEY || '';
const INSTANCIA = process.env.EVOLUTION_INSTANCIA || 'sdr';
const CODIGO = process.env.CODIGO_TESTE || '';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'dados');
const contas = criar(DATA_DIR);
const sessoes = criarSessoes(DATA_DIR);
const PORTA_PAINEL = Number(process.env.PORTA_PAINEL || 3201);
const PAINEL_URL = (process.env.PAINEL_URL || '').replace(/\/$/, '');
// Assinatura (Cakto). Sem CAKTO_SECRET a rota do aviso nem existe.
const CAKTO_SECRET = process.env.CAKTO_SECRET || '';
const CAKTO_PRODUTO = process.env.CAKTO_PRODUTO || '';
const CAKTO_DIAS = Number(process.env.CAKTO_DIAS || 30);
const CHECKOUT_URL = process.env.CHECKOUT_URL || '';
// Teste grátis de quem ativa pelo código: dias de uso e o preço que aparece na oferta do fim do teste.
const DIAS_TESTE = Number(process.env.DIAS_TESTE || 7);
const CODIGO_LONGO = process.env.CODIGO_TESTE_LONGO || ''; // convidados com teste maior
const DIAS_TESTE_LONGO = Number(process.env.DIAS_TESTE_LONGO || 14);
const PRECO_TEXTO = process.env.PRECO_TEXTO || 'R$ 29,90 por mês';
// Texto que o robô manda quando a pessoa pede "painel": link de uso único, só para a conta dela.
const linkDoPainel = !PAINEL_URL ? null : id =>
  `📊 Seu painel:\n${PAINEL_URL}/#t=${sessoes.novoLink(id)}\n\nEsse link é só seu e vale 15 minutos. Depois de entrar, dá para instalar na tela do celular e abrir quando quiser.`;

// Erros: dados/erros.json guarda os últimos 300 (um processo externo pode ler e avisar). O mesmo erro entra no máximo 1 vez por hora.
const fs = require('fs');
const ultimoErro = new Map();
function registrarErro(origem, e) {
  const msg = String((e && e.message) || e).slice(0, 300);
  console.error(new Date().toISOString(), 'ERRO', origem, msg);
  const chave = origem + '|' + msg;
  if (Date.now() - (ultimoErro.get(chave) || 0) < 36e5) return;
  ultimoErro.set(chave, Date.now());
  try {
    const arq = path.join(DATA_DIR, 'erros.json');
    let lista = []; try { lista = JSON.parse(fs.readFileSync(arq, 'utf8')); } catch (_) {}
    lista.push({ em: new Date().toISOString(), origem, msg });
    fs.writeFileSync(arq + '.tmp', JSON.stringify(lista.slice(-300)), { mode: 0o600 });
    fs.renameSync(arq + '.tmp', arq);
  } catch (_) {}
}
process.on('unhandledRejection', e => registrarErro('promessa sem tratamento', e));
process.on('uncaughtException', e => { registrarErro('processo caiu', e); setTimeout(() => process.exit(1), 300); }); // o Docker sobe de novo

// Teto de IA: cada conta lê no máximo MIDIAS_DIA fotos/PDFs/áudios por dia (texto não usa IA e não conta).
const MIDIAS_DIA = Number(process.env.MIDIAS_DIA || 40);
const midiasHoje = new Map(); // id -> [dia, contagem]
function passouDoTeto(id, dia) {
  const [d, n] = midiasHoje.get(id) || [dia, 0];
  const atual = d === dia ? n + 1 : 1;
  midiasHoje.set(id, [dia, atual]);
  if (midiasHoje.size > 5000) midiasHoje.delete(midiasHoje.keys().next().value);
  return atual > MIDIAS_DIA;
}

const vistos = new Set(); // ids de mensagem já tratados (a Evolution pode repetir o aviso)
function jaVi(id) {
  if (!id) return false;
  if (vistos.has(id)) return true;
  vistos.add(id);
  if (vistos.size > 5000) vistos.delete(vistos.values().next().value);
  return false;
}

// Mesmo cliente com ou sem o 9 na frente vira a mesma conta: DDI + DDD + últimos 8 dígitos.
function idDaConta(jid) {
  const [num, dominio] = String(jid || '').split('@');
  const d = num.replace(/\D/g, '');
  if (dominio === 's.whatsapp.net' && d.startsWith('55') && d.length >= 12) return idDoNumero(d);
  return (dominio === 'lid' ? 'lid' : '') + d;
}

function extrair(corpo) {
  if (!corpo || corpo.event !== 'messages.upsert') return null;
  const d = corpo.data || {};
  const k = d.key || {};
  if (k.fromMe || !k.remoteJid) return null;
  if (/@(g\.us|broadcast|newsletter)$/.test(k.remoteJid)) return null;
  const m = d.message || {};
  const doc = m.documentMessage || (m.documentWithCaptionMessage && m.documentWithCaptionMessage.message && m.documentWithCaptionMessage.message.documentMessage);
  let tipo = 'texto', mime = '', segundos = 0;
  let texto = m.conversation || (m.extendedTextMessage && m.extendedTextMessage.text) || '';
  if (m.imageMessage) { tipo = 'foto'; mime = String(m.imageMessage.mimetype || 'image/jpeg').split(';')[0]; texto = m.imageMessage.caption || ''; }
  else if (m.audioMessage) { tipo = 'audio'; segundos = Number(m.audioMessage.seconds) || 0; }
  else if (doc && /pdf/i.test(doc.mimetype || '')) { tipo = 'pdf'; texto = doc.caption || ''; }
  else if (!texto) return null; // figurinha, vídeo, localização etc.
  // quando o WhatsApp esconde o telefone (@lid), o número real vem nos campos alternativos
  const telefone = [k.remoteJid, k.remoteJidAlt, k.senderPn, d.senderPn].find(j => /@s\.whatsapp\.net$/.test(j || ''));
  return { msgId: k.id, para: k.remoteJid, id: idDaConta(telefone || k.remoteJid), nome: d.pushName || '', tipo, texto, mime, segundos };
}

async function baixarMidia(msgId) {
  const r = await fetch(`${EVO_URL}/chat/getBase64FromMediaMessage/${INSTANCIA}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: EVO_KEY },
    body: JSON.stringify({ message: { key: { id: msgId } }, convertToMp4: false })
  });
  if (!r.ok) throw new Error('Evolution mídia ' + r.status);
  const j = await r.json();
  if (!j.base64) throw new Error('mídia veio vazia');
  if (j.base64.length > 14e6) throw new Error('arquivo grande demais'); // ~10 MB
  return j.base64;
}

// Foto, PDF ou áudio de quem JÁ tem conta: baixa, entende com a IA e anota.
async function tratarMidia(msg) {
  const { extrair: lerComIA, Anthropic } = require('./src/ia');
  const { hojeSP } = require('./src/interpretar');
  const hoje = hojeSP();
  if (passouDoTeto(msg.id, hoje)) return `Você já mandou ${MIDIAS_DIA} fotos, PDFs e áudios hoje, que é o limite do dia 🙂 Manda escrito que eu anoto, por exemplo: *35 mercado*`;
  try {
    if (msg.tipo === 'audio' && msg.segundos > 120) return 'Esse áudio passou de 2 minutos. Manda um mais curto, só com o gasto 🙂';
    const b64 = await baixarMidia(msg.msgId);
    let ext, ouvido;
    if (msg.tipo === 'audio') {
      ouvido = await require('./src/audio').transcrever(b64);
      if (!ouvido) return 'Não consegui ouvir esse áudio 🤔 Tenta de novo ou manda escrito.';
      ext = await lerComIA({ texto: ouvido, hoje });
    } else if (msg.tipo === 'pdf') {
      ext = await lerComIA({ texto: msg.texto, pdf: { b64 }, hoje });
    } else {
      const mime = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(msg.mime) ? msg.mime : 'image/jpeg';
      ext = await lerComIA({ texto: msg.texto, imagem: { mime, b64 }, hoje });
    }
    return responderMidia({ id: msg.id, origem: msg.tipo, ext, ouvido }, { contas, codigo: CODIGO, painel: linkDoPainel, checkout: CHECKOUT_URL, diasTeste: DIAS_TESTE, codigoLongo: CODIGO_LONGO, diasLongo: DIAS_TESTE_LONGO });
  } catch (e) {
    const tipoErro = e instanceof Anthropic.RateLimitError ? 'IA ocupada'
      : e instanceof Anthropic.AuthenticationError ? 'chave da IA inválida'
      : e instanceof Anthropic.APIError ? 'IA ' + e.status : 'falha';
    if (tipoErro === 'falha' && /fila de áudio cheia/.test(e.message)) return 'Estou ouvindo muitos áudios agora 😅 Manda de novo daqui a pouco, ou escrito.';
    registrarErro('mídia ' + msg.tipo + ' (' + tipoErro + ')', e);
    return 'Não consegui ler isso agora 😕 Manda escrito que eu anoto, por exemplo: *35 mercado*';
  }
}

// Código de confirmação para o número da compra (quem pede a assinatura em outro número).
const enviarCodigo = (para, texto) => enviar(para, texto).catch(e => registrarErro('envio do código de confirmação', e));

async function enviar(para, texto) {
  const r = await fetch(`${EVO_URL}/message/sendText/${INSTANCIA}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: EVO_KEY },
    body: JSON.stringify({ number: para, text: texto })
  });
  if (!r.ok) throw new Error('Evolution ' + r.status + ' ' + (await r.text()).slice(0, 200));
}

// Boas-vindas de quem acabou de ativar: a mensagem vai como legenda do vídeo que mostra como usar.
// Se o vídeo não existir ou o envio falhar, a pessoa recebe a mensagem em texto do mesmo jeito.
const VIDEO_BOAS_VINDAS = process.env.VIDEO_BOAS_VINDAS || path.join(__dirname, 'midia', 'boas-vindas.mp4');
let videoB64;
async function enviarBoasVindas(para, texto) {
  try {
    videoB64 = videoB64 || require('fs').readFileSync(VIDEO_BOAS_VINDAS).toString('base64');
    const r = await fetch(`${EVO_URL}/message/sendMedia/${INSTANCIA}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: EVO_KEY },
      body: JSON.stringify({ number: para, mediatype: 'video', mimetype: 'video/mp4', fileName: 'como-funciona.mp4', caption: texto, media: videoB64 })
    });
    if (!r.ok) throw new Error('Evolution ' + r.status + ' ' + (await r.text()).slice(0, 200));
  } catch (e) {
    registrarErro('vídeo de boas-vindas', e);
    await enviar(para, texto);
  }
}

async function tratar(corpo) {
  const msg = extrair(corpo);
  if (!msg || jaVi(msg.msgId)) return;
  let resposta;
  const semConta = !contas.ler(msg.id);
  if (msg.tipo === 'texto') resposta = responder(msg, { contas, enviarCodigo, sairDeTodos: id => sessoes.fecharTodas(id), avisarSuporte: t => registrarErro('suporte', new Error(t)), codigo: CODIGO, painel: linkDoPainel, checkout: CHECKOUT_URL, diasTeste: DIAS_TESTE, codigoLongo: CODIGO_LONGO, diasLongo: DIAS_TESTE_LONGO });
  else if (!contas.ler(msg.id)) return; // mídia de quem não tem conta: nem baixa
  else if (!assinatura.acesso(contas.ler(msg.id))) resposta = assinatura.avisoBloqueio(contas.ler(msg.id), CHECKOUT_URL); // sem assinatura: não gasta IA
  else resposta = await tratarMidia(msg);
  contas.anotarZap(msg.id, msg.para); // só grava se a conta existe
  if (!resposta) return; // desconhecido sem código: silêncio (o número também recebe leads do SDR)
  console.log(new Date().toISOString(), 'conta', msg.id.slice(-4), 'respondeu');
  if (semConta && contas.ler(msg.id)) return enviarBoasVindas(msg.para, resposta); // acabou de ativar
  await enviar(msg.para, resposta);
}

const servidor = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/saude') { res.writeHead(200); return res.end('ok'); }
  if (req.method !== 'POST' || !SEGREDO || !req.url.startsWith('/webhook/' + SEGREDO)) { res.writeHead(404); return res.end(); }
  let tam = 0; const partes = [];
  req.on('data', c => { tam += c.length; if (tam > 1e6) req.destroy(); else partes.push(c); }); // aviso da Evolution é pequeno: a mídia vem à parte
  req.on('error', () => {});
  req.on('end', () => {
    res.writeHead(200); res.end('ok'); // responde logo; o trabalho segue depois
    let corpo;
    try { corpo = JSON.parse(Buffer.concat(partes).toString('utf8')); } catch (_) { return; }
    tratar(corpo).catch(e => registrarErro('mensagem do WhatsApp', e));
  });
});

// Aviso da Cakto (pagou, renovou, cancelou, estornou). Chega pela porta pública, então só vale com o segredo certo.
const AJUDA_CURTA = 'É só me mandar o que gastou ou recebeu, por exemplo: *35 mercado pix*. Também entendo foto do comprovante e áudio 🎤\n\nMande *ajuda* para ver tudo e *painel* para abrir seus gráficos.';
function textoDaAssinatura(r) {
  const nome = String(r.conta.nome || '').split(' ')[0];
  const ate = assinatura.dataBR(r.conta.assinatura.ate);
  if (r.acao === 'liberou') return `Pagamento confirmado${nome ? ', ' + nome : ''}! Seu controle financeiro está ativo ✅\n\n${AJUDA_CURTA}`;
  if (r.acao === 'cancelada') return `Sua assinatura foi cancelada. Você continua usando normalmente até ${ate}.`;
  if (r.acao === 'atrasada') return `Não consegui confirmar o pagamento da sua assinatura 😕 Seu acesso continua até ${ate}.` + (CHECKOUT_URL ? `\n\nPara não perder, regularize aqui:\n${CHECKOUT_URL}` : '');
  if (r.acao === 'cortou') return 'Seu pagamento foi estornado e a assinatura foi encerrada. Seus lançamentos continuam guardados.';
  return null; // renovou, pausada: sem mensagem
}
function avisoCakto(req, res) {
  let tam = 0; const partes = [];
  req.on('data', c => { tam += c.length; if (tam > 3e5) req.destroy(); else partes.push(c); });
  req.on('error', () => {});
  req.on('end', () => {
    const corpo = assinatura.conferir(Buffer.concat(partes), req.headers, CAKTO_SECRET);
    if (!corpo) { res.writeHead(401); return res.end(); }
    let r;
    try { r = assinatura.processar(corpo, { contas, produto: CAKTO_PRODUTO, dias: CAKTO_DIAS }); }
    catch (e) { registrarErro('aviso da Cakto', e); res.writeHead(500); return res.end(); }
    res.writeHead(200); res.end('ok');
    console.log(new Date().toISOString(), 'cakto', String(corpo.event), r.acao, r.conta ? r.conta.id.slice(-4) : '');
    const texto = r.conta && textoDaAssinatura(r);
    const para = String(r.para || '');
    if (texto && (para.includes('@') || para.length >= 12)) (r.acao === 'liberou' && r.primeira ? enviarBoasVindas(para, texto) : enviar(para, texto)).catch(e => registrarErro('aviso de assinatura', e));
  });
}

// Painel: OUTRA porta. Só ela é publicada na internet; o webhook acima continua interno.
const atenderPainel = criarPainel({
  contas, sessoes,
  enviarCodigo: (jid, codigo) => enviar(jid, `🔐 Seu código do painel: *${codigo}*\n\nVale 10 minutos. Se não foi você que pediu, é só ignorar.`),
  inseguro: process.env.PAINEL_HTTP === '1',
  checkout: CHECKOUT_URL
});
const painel = http.createServer((req, res) => {
  if (CAKTO_SECRET && req.method === 'POST' && String(req.url).split('?')[0] === '/cakto') return avisoCakto(req, res);
  atenderPainel(req, res);
});

// Lembretes de conta a pagar: confere a cada 10 minutos e avisa um dia antes e no dia (entre 8h e 21h).
// Só marca como avisado depois que o WhatsApp aceitou a mensagem; se falhar, tenta de novo na próxima volta.
async function mandarLembretes() {
  for (const a of avisosDoMomento(contas).concat(assinatura.ofertasDoMomento(contas, Date.now(), { checkout: CHECKOUT_URL, preco: PRECO_TEXTO }))) {
    try { await enviar(a.zap, a.texto); a.marcar(); console.log(new Date().toISOString(), 'conta', a.id.slice(-4), 'lembrete enviado'); }
    catch (e) { console.error(new Date().toISOString(), 'erro lembrete', a.id.slice(-4), String(e.message).slice(0, 200)); }
  }
}

if (require.main === module) {
  setTimeout(() => mandarLembretes().catch(() => {}), 60e3);
  setInterval(() => mandarLembretes().catch(() => {}), 10 * 60e3);
  servidor.listen(PORTA, () => console.log('robô financeiro na porta', PORTA));
  painel.listen(PORTA_PAINEL, () => console.log('painel na porta', PORTA_PAINEL));
}
module.exports = { extrair, idDaConta, textoDaAssinatura };
