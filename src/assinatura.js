// Assinatura pela Cakto: o aviso de pagamento libera a conta, estorno corta na hora e,
// sem renovação, o acesso vence sozinho na data (não depende de chegar aviso de cancelamento).
// Conta SEM o campo "assinatura" é cortesia (as contas de teste criadas pelo código): segue liberada.
const crypto = require('crypto');
const { idDoNumero } = require('./contas');

const DIA = 864e5;
const LIBERA = new Set(['purchase_approved', 'subscription_renewed', 'subscription_late_recovered', 'subscription_resumed']);
const CORTA = new Set(['refund', 'chargeback']);
const SITUACAO = { subscription_canceled: 'cancelada', subscription_renewal_refused: 'atrasada', subscription_late: 'atrasada', subscription_paused: 'pausada' };

const igual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// Confere se o aviso veio mesmo da Cakto. bruto = corpo exatamente como chegou (Buffer).
// Devolve o corpo já lido ou null. O segredo vem dentro do corpo; se a Cakto mandar a
// assinatura no cabeçalho, ela também tem que bater (e não pode ser aviso velho reenviado por terceiros).
function conferir(bruto, cabecalhos, segredo, agora = Date.now()) {
  if (!segredo) return null;
  let corpo;
  try { corpo = JSON.parse(bruto.toString('utf8')); } catch (_) { return null; }
  if (!corpo || typeof corpo !== 'object' || !igual(corpo.secret || '', segredo)) return null;
  const sig = cabecalhos['x-cakto-signature'];
  if (sig) {
    const ts = String(cabecalhos['x-cakto-timestamp'] || '');
    if (!/^\d+$/.test(ts) || Math.abs(agora / 1000 - Number(ts)) > 300) return null;
    const certo = 'v1=' + crypto.createHmac('sha256', segredo).update(Buffer.concat([Buffer.from(ts + '.'), bruto])).digest('hex');
    if (!String(sig).split(',').some(s => igual(s.trim(), certo))) return null;
  }
  return corpo;
}

function acesso(conta, agora = Date.now()) {
  if (!conta) return false;
  const a = conta.assinatura;
  if (!a) return conta.teste ? Date.parse(conta.teste.ate) > agora : true; // teste grátis vale até a data; conta sem nada é cortesia
  return !a.cortado && Date.parse(a.ate) > agora;
}

const emailDe = t => { const m = /[\w.+-]+@[\w-]+(\.[\w-]+)+/.exec(String(t || '')); return m ? m[0].toLowerCase() : ''; };
const idDoEmail = email => 'email' + crypto.createHash('sha256').update(email).digest('hex').slice(0, 16);

// Acha a conta do comprador: primeiro pelo e-mail da compra (a conta pode ter mudado de número), depois pelo telefone.
function achar(contas, email, telefone) {
  if (email) { const c = contas.todas().find(c => c.assinatura && c.assinatura.email === email); if (c) return c; }
  const id = idDoNumero(telefone);
  return id.length >= 12 ? contas.ler(id) : null;
}

// Trata um aviso já conferido. Devolve { acao, conta, primeira, para } para o servidor decidir o que avisar no WhatsApp.
// opcoes: { contas, produto (id do produto na Cakto; vazio aceita qualquer), dias (período padrão), folga (dias de tolerância), agora }
function processar(corpo, { contas, produto = '', dias = 30, folga = 3, agora = Date.now() }) {
  const ev = String(corpo.event || ''), d = corpo.data || {};
  if (!LIBERA.has(ev) && !CORTA.has(ev) && !SITUACAO[ev]) return { acao: 'ignorou' };
  const p = d.product || {};
  if (produto && p.id !== produto && p.short_id !== produto) return { acao: 'ignorou' };
  const cli = d.customer || {};
  const email = emailDe(cli.email), fone = String(cli.phone || '').replace(/\D/g, '');
  let conta = achar(contas, email, fone);

  if (LIBERA.has(ev)) {
    if (ev === 'purchase_approved' && d.status && d.status !== 'paid') return { acao: 'ignorou' };
    const pago = Date.parse(d.paidAt || '') || agora;
    const periodo = [d.subscription_period, d.subscription && d.subscription.recurrence_period].map(Number).find(n => n >= 7 && n <= 400) || dias;
    const ate = pago + (periodo + folga) * DIA;
    if (!conta) {
      const id = idDoNumero(fone);
      if (id.length < 12 && !email) return { acao: 'ignorou' };
      conta = contas.abrir(id.length >= 12 ? id : idDoEmail(email), cli.name);
    }
    const antes = conta.assinatura;
    // aviso antigo reenviado depois de um estorno não religa a conta
    if (antes && antes.cortado && pago <= Date.parse(antes.cortadoEm)) return { acao: 'ignorou' };
    const estavaLiberada = !!antes && acesso(conta, agora);
    conta.assinatura = {
      email: email || (antes && antes.email) || '',
      fone: fone || (antes && antes.fone) || '',
      situacao: 'ativa',
      desde: (antes && antes.desde) || new Date(pago).toISOString(),
      ate: new Date(Math.max(ate, antes && !antes.cortado ? Date.parse(antes.ate) || 0 : 0)).toISOString(),
      pedido: String(d.id || '')
    };
    contas.salvar(conta);
    return { acao: estavaLiberada ? 'renovou' : 'liberou', conta, primeira: !antes, para: conta.zap || fone };
  }

  if (!conta || !conta.assinatura) return { acao: 'ignorou' };
  if (CORTA.has(ev)) {
    if (conta.assinatura.cortado) return { acao: 'ignorou' };
    Object.assign(conta.assinatura, { situacao: 'estornada', cortado: true, cortadoEm: new Date(agora).toISOString() });
    contas.salvar(conta);
    return { acao: 'cortou', conta, para: conta.zap || fone };
  }
  if (conta.assinatura.situacao === SITUACAO[ev] || conta.assinatura.cortado) return { acao: 'ignorou' };
  conta.assinatura.situacao = SITUACAO[ev];
  contas.salvar(conta);
  return { acao: SITUACAO[ev], conta, para: conta.zap || fone };
}

// Comprou com um telefone e está chamando de outro: manda o e-mail da compra. Só o e-mail não basta
// (alguém pode saber o e-mail de outra pessoa): vai um código de 6 dígitos para o WhatsApp do número
// da compra, e a conta paga (ainda nunca usada) só passa para este número quando o código volta certo.
// Devolve null (silêncio), { acao: 'enviou', para, codigo }, { acao: 'semTelefone', conta } ou { acao: 'limite' }.
const hashCodigo = (codigo, id) => crypto.createHash('sha256').update(id + ':' + codigo).digest('hex');
const foneDaCompra = c => {
  let f = String((c.assinatura && c.assinatura.fone) || '').replace(/\D/g, '');
  if (f.length === 10 || f.length === 11) f = '55' + f;
  if (f.length >= 12) return f;
  return /^\d{12,13}$/.test(c.id) ? c.id : '';
};
function reivindicar(contas, idNovo, texto, agora = Date.now(), sortear = () => String(crypto.randomInt(0, 1e6)).padStart(6, '0')) {
  const email = emailDe(texto);
  if (!email || contas.ler(idNovo)) return null;
  const c = contas.todas().find(c => c.assinatura && c.assinatura.email === email);
  if (!c || c.zap || c.lancamentos.length || !acesso(c, agora)) return null;
  const para = foneDaCompra(c);
  if (!para) return { acao: 'semTelefone', conta: c };
  const enviados = ((c.reivindicacao && c.reivindicacao.enviados) || []).filter(t => agora - t < DIA);
  if (enviados.length >= 3) return { acao: 'limite' };
  const codigo = sortear();
  c.reivindicacao = { para: String(idNovo), hash: hashCodigo(codigo, c.id), ate: agora + 10 * 60e3, erros: 0, enviados: enviados.concat(agora) };
  contas.salvar(c);
  return { acao: 'enviou', para, codigo };
}

// O número novo mandou 6 dígitos: confere com o código pendente. 5 erros ou 10 minutos e o código morre.
// Devolve null (não tem nada pendente para este número), { acao: 'moveu', conta }, { acao: 'errou' } ou { acao: 'expirou' }.
function confirmarReivindicacao(contas, idNovo, texto, agora = Date.now()) {
  const m = /^\s*(\d{3})\s*-?\s*(\d{3})\s*$/.exec(String(texto || ''));
  if (!m || contas.ler(idNovo)) return null;
  const c = contas.todas().find(c => c.reivindicacao && c.reivindicacao.para === String(idNovo) && c.reivindicacao.hash);
  if (!c) return null;
  const r = c.reivindicacao;
  if (agora > r.ate || r.erros >= 5) { c.reivindicacao = { enviados: r.enviados }; contas.salvar(c); return { acao: 'expirou' }; }
  if (!igual(hashCodigo(m[1] + m[2], c.id), r.hash)) { r.erros++; contas.salvar(c); return { acao: r.erros >= 5 ? 'expirou' : 'errou' }; }
  if (c.zap || c.lancamentos.length || !acesso(c, agora)) return null;
  delete c.reivindicacao;
  contas.salvar(c);
  const conta = contas.mover(c.id, idNovo);
  return conta ? { acao: 'moveu', conta } : null;
}

const dataBR = iso => new Date(Date.parse(iso) - 3 * 36e5).toISOString().slice(0, 10).split('-').reverse().join('/');

// Texto para quem tem conta mas está sem acesso.
function avisoBloqueio(conta, checkout) {
  if (!conta.assinatura && conta.teste) {
    return 'Seu teste grátis terminou. Seus lançamentos continuam guardados 🔒\n\n' + (checkout ? `Para continuar usando, é só assinar aqui:\n${checkout}` : 'Para continuar usando, fale com o suporte.');
  }
  const motivo = conta.assinatura && conta.assinatura.cortado ? 'Sua assinatura foi encerrada.' : 'Sua assinatura venceu.';
  return `${motivo} Seus lançamentos continuam guardados 🔒\n\n` + (checkout ? `Para voltar a usar, é só renovar aqui:\n${checkout}` : 'Para voltar a usar, fale com o suporte.');
}

// Teste grátis: avisa um dia antes de acabar e no fim, já com o link para assinar. Uma vez cada, entre 8h e 21h.
// Devolve [{ id, zap, texto, marcar() }]; quem envia é o server.js. Quem já assinou não recebe nada.
function ofertasDoMomento(contas, agora = Date.now(), { checkout = '', preco = '' } = {}) {
  const hora = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }).format(new Date(agora)));
  if (hora < 8 || hora >= 21) return [];
  const saida = [];
  for (const conta of contas.todas()) {
    const t = conta.teste;
    if (!t || conta.assinatura || !conta.zap) continue;
    const falta = Date.parse(t.ate) - agora;
    const qual = falta <= 0 ? 'fim' : falta <= 864e5 ? 'vespera' : '';
    if (!qual || t[qual] || (qual === 'vespera' && t.fim)) continue;
    const nome = String(conta.nome || '').split(' ')[0], n = conta.lancamentos.length;
    const feito = n ? `Você já anotou ${n} ${n === 1 ? 'lançamento' : 'lançamentos'} por aqui. ` : '';
    const assinar = checkout ? `Para continuar${preco ? ' por ' + preco : ''}, é só assinar aqui:\n${checkout}\n\nUse este mesmo número de WhatsApp na compra, que eu libero na hora.` : 'Para continuar, fale com o suporte.';
    const texto = qual === 'vespera'
      ? `Oi${nome ? ', ' + nome : ''}! Seu teste grátis termina amanhã ⏳\n\n${feito}Se quiser continuar, nada se perde: seus lançamentos e lembretes seguem do jeito que estão.\n\n${assinar}`
      : `Seu teste grátis terminou${nome ? ', ' + nome : ''}. ${feito}Está tudo guardado 🔒\n\n${assinar}`;
    saida.push({ id: conta.id, zap: conta.zap, texto, marcar() { const c = contas.ler(conta.id); if (c && c.teste) { c.teste[qual] = true; contas.salvar(c); } } });
  }
  return saida;
}

module.exports = { ofertasDoMomento, conferir, acesso, processar, reivindicar, confirmarReivindicacao, avisoBloqueio, dataBR, emailDe };
