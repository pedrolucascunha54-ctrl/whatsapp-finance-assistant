// Uma conta por cliente, um arquivo JSON por conta (DATA_DIR/contas/<id>.json).
// Nenhuma função aceita ler dado sem informar a conta: é assim que um cliente nunca vê o do outro.
const fs = require('fs');
const path = require('path');

function criar(pasta) {
  const dir = path.join(pasta, 'contas');
  fs.mkdirSync(dir, { recursive: true });
  const arq = id => path.join(dir, String(id).replace(/[^a-z0-9]/gi, '') + '.json');

  function ler(id) {
    try { return JSON.parse(fs.readFileSync(arq(id), 'utf8')); } catch (_) { return null; }
  }
  function salvar(conta) {
    const f = arq(conta.id);
    fs.writeFileSync(f + '.tmp', JSON.stringify(conta), { mode: 0o600 });
    fs.renameSync(f + '.tmp', f);
    return conta;
  }
  function abrir(id, nome) {
    return ler(id) || salvar({ id: String(id), nome: String(nome || '').slice(0, 40), criado: new Date().toISOString(), lancamentos: [] });
  }
  function lancar(id, l) {
    const conta = ler(id);
    if (!conta) throw new Error('conta não existe');
    const item = Object.assign({}, l, {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      criado: new Date().toISOString()
    });
    conta.lancamentos.push(item);
    salvar(conta);
    return item;
  }
  function apagarUltimo(id) {
    const conta = ler(id);
    if (!conta || !conta.lancamentos.length) return null;
    const item = conta.lancamentos.pop();
    salvar(conta);
    return item;
  }
  function doMes(id, mes) { // mes = "2026-11"
    const conta = ler(id);
    return conta ? conta.lancamentos.filter(l => l.data.startsWith(mes)) : [];
  }
  function doDia(id, dia) {
    const conta = ler(id);
    return conta ? conta.lancamentos.filter(l => l.data === dia) : [];
  }
  // Painel: mexe em UM lançamento da própria conta (o id da conta vem sempre da sessão, nunca do navegador).
  function editar(id, lancId, campos) {
    const conta = ler(id);
    const item = conta && conta.lancamentos.find(l => l.id === lancId);
    if (!item) return null;
    Object.assign(item, campos, { editado: new Date().toISOString() });
    salvar(conta);
    return item;
  }
  function apagar(id, lancId) {
    const conta = ler(id);
    const i = conta ? conta.lancamentos.findIndex(l => l.id === lancId) : -1;
    if (i < 0) return null;
    const [item] = conta.lancamentos.splice(i, 1);
    salvar(conta);
    return item;
  }
  // Guarda por onde responder no WhatsApp (para mandar o código de entrada do painel).
  function anotarZap(id, jid) {
    const conta = ler(id);
    if (!conta || !jid || conta.zap === jid) return;
    conta.zap = jid;
    salvar(conta);
  }
  // Ajustes da conta (ex.: modo pessoal/empresa).
  function definir(id, campos) {
    const conta = ler(id);
    if (!conta) return null;
    Object.assign(conta, campos);
    return salvar(conta);
  }
  // Contas a pagar com lembrete (boleto, fornecedor, fatura). Ficam em conta.agenda.
  function agendar(id, a) {
    const conta = ler(id);
    if (!conta) throw new Error('conta não existe');
    const item = Object.assign({}, a, {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      criado: new Date().toISOString(), pago: false, avisos: a.avisos || {}
    });
    (conta.agenda = conta.agenda || []).push(item);
    salvar(conta);
    return item;
  }
  const pendentes = id => { const c = ler(id); return ((c && c.agenda) || []).filter(a => !a.pago).sort((x, y) => x.vence.localeCompare(y.vence)); };
  function mudarAgenda(id, agId, campos) {
    const conta = ler(id);
    const item = conta && (conta.agenda || []).find(a => a.id === agId);
    if (!item) return null;
    Object.assign(item, campos);
    salvar(conta);
    return item;
  }
  function tirarAgenda(id, agId) {
    const conta = ler(id);
    const i = conta && conta.agenda ? conta.agenda.findIndex(a => a.id === agId) : -1;
    if (i < 0) return null;
    const [item] = conta.agenda.splice(i, 1);
    salvar(conta);
    return item;
  }
  // Assinatura: lista todas as contas (para achar pelo e-mail da compra) e troca o número de uma conta.
  function todas() {
    return fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => ler(f.slice(0, -5))).filter(Boolean);
  }
  function mover(de, para) {
    const conta = ler(de);
    if (!conta || ler(para)) return null;
    conta.id = String(para);
    salvar(conta);
    fs.unlinkSync(arq(de));
    return conta;
  }
  return { ler, salvar, abrir, lancar, apagarUltimo, doMes, doDia, editar, apagar, anotarZap, todas, mover, definir, agendar, pendentes, mudarAgenda, tirarAgenda };
}

// Mesmo cliente com ou sem o 9 na frente vira a mesma conta: DDI + DDD + últimos 8 dígitos.
function idDoNumero(numero) {
  let d = String(numero || '').replace(/\D/g, '');
  if (d.length === 10 || d.length === 11) d = '55' + d; // digitou só DDD + número
  if (d.startsWith('55') && d.length >= 12) return d.slice(0, 4) + d.slice(-8);
  return d;
}

module.exports = { criar, idDoNumero };
