// Entrada no painel sem senha: código de 6 dígitos ou link de uso único, os dois entregues pelo WhatsApp da própria conta.
// Do token da sessão só fica guardado o hash: quem copiar o arquivo não consegue entrar na conta de ninguém.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MIN = 60e3, DIA = 864e5;
const hash = s => crypto.createHash('sha256').update(String(s)).digest('hex');

function criarSessoes(pasta, { agora = () => Date.now() } = {}) {
  const arq = path.join(pasta, 'sessoes.json');
  let sessoes = {};            // hash do token -> { conta, expira }
  try { sessoes = JSON.parse(fs.readFileSync(arq, 'utf8')); } catch (_) {}
  const codigos = new Map();   // conta -> { codigo, expira, erros }
  const links = new Map();     // hash do link -> { conta, expira }
  const pedidos = new Map();   // chave -> [horários], para limitar tentativas

  function gravar() {
    for (const [h, s] of Object.entries(sessoes)) if (s.expira < agora()) delete sessoes[h];
    fs.mkdirSync(pasta, { recursive: true });
    fs.writeFileSync(arq + '.tmp', JSON.stringify(sessoes), { mode: 0o600 });
    fs.renameSync(arq + '.tmp', arq);
  }

  // true se ainda pode; conta a tentativa.
  function limite(chave, max, janelaMs) {
    const t = agora();
    const lista = (pedidos.get(chave) || []).filter(x => t - x < janelaMs);
    if (lista.length >= max) { pedidos.set(chave, lista); return false; }
    lista.push(t);
    pedidos.set(chave, lista);
    if (pedidos.size > 20000) pedidos.delete(pedidos.keys().next().value);
    return true;
  }

  function novoCodigo(conta) {
    const codigo = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    codigos.set(String(conta), { codigo, expira: agora() + 10 * MIN, erros: 0 });
    return codigo;
  }
  function conferirCodigo(conta, codigo) {
    const c = codigos.get(String(conta));
    if (!c || c.expira < agora()) { codigos.delete(String(conta)); return false; }
    const a = Buffer.from(hash(c.codigo)), b = Buffer.from(hash(String(codigo || '').replace(/\D/g, '')));
    if (crypto.timingSafeEqual(a, b)) { codigos.delete(String(conta)); return true; }
    if (++c.erros >= 5) codigos.delete(String(conta)); // 5 erros: o código morre, tem que pedir outro
    return false;
  }

  function novoLink(conta) {
    const token = crypto.randomBytes(18).toString('base64url');
    for (const [h, l] of links) if (l.expira < agora()) links.delete(h);
    links.set(hash(token), { conta: String(conta), expira: agora() + 15 * MIN });
    return token;
  }
  function usarLink(token) {
    const h = hash(token), l = links.get(h);
    links.delete(h); // uso único
    return l && l.expira >= agora() ? l.conta : null;
  }

  function abrir(conta) {
    const token = crypto.randomBytes(32).toString('base64url');
    sessoes[hash(token)] = { conta: String(conta), expira: agora() + 60 * DIA };
    gravar();
    return token;
  }
  function quem(token) {
    const s = token && sessoes[hash(token)];
    return s && s.expira >= agora() ? s.conta : null;
  }
  function fechar(token) {
    if (token && sessoes[hash(token)]) { delete sessoes[hash(token)]; gravar(); }
  }

  // "Sair de todos os aparelhos": derruba todas as sessões da conta e os códigos e links ainda não usados.
  // Devolve quantas sessões estavam abertas.
  function fecharTodas(conta) {
    conta = String(conta);
    let n = 0;
    for (const [h, s] of Object.entries(sessoes)) if (s.conta === conta) { delete sessoes[h]; n++; }
    for (const [h, l] of links) if (l.conta === conta) links.delete(h);
    codigos.delete(conta);
    gravar();
    return n;
  }

  return { limite, novoCodigo, conferirCodigo, novoLink, usarLink, abrir, quem, fechar, fecharTodas };
}

module.exports = { criarSessoes };
