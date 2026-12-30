// Cérebro do robô: recebe (quem, texto) e devolve o texto da resposta, ou null para ficar em silêncio.
// Não sabe nada de WhatsApp: quem fala com a Evolution é o server.js.
const { interpretar, interpretarAPagar, categoria, maisDias, dataBR, hojeSP, semAcento, brl } = require('./interpretar');
const { acesso, reivindicar, confirmarReivindicacao, avisoBloqueio } = require('./assinatura');

const AJUDA = [
  'É só me mandar o que você gastou ou recebeu:',
  '',
  '• *35 mercado pix*',
  '• *paguei 120 conta de luz ontem*',
  '• *recebi 2000 salário*',
  '• 📷 foto ou PDF do comprovante',
  '• 🎤 áudio falando o gasto',
  '',
  '🏢 *Pessoal e empresa no mesmo número:*',
  '• *350 fornecedor empresa* vai para a empresa',
  '• *modo empresa* ou *modo pessoal* troca o padrão',
  '',
  '⏰ *Contas a pagar (eu aviso um dia antes):*',
  '• *lembrar 450 boleto fornecedor dia 30*',
  '• ou a foto do boleto, ou um áudio',
  '• *contas* mostra o que falta pagar',
  '• *pago* dá baixa e anota o gasto',
  '',
  'Outros comandos:',
  '• *resumo* mostra o mês',
  '• *hoje* mostra o dia',
  '• *painel* abre seu painel com os gráficos',
  '• *sair de todos* desconecta o painel de todos os aparelhos',
  '• *apagar* desfaz o último lançamento'
].join('\n');

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const soma = (itens, tipo) => itens.filter(l => l.tipo === tipo).reduce((s, l) => s + l.valor, 0);

const perfilDe = l => (l.perfil === 'empresa' ? 'empresa' : 'pessoal');
const ROTULO = { pessoal: '👤 Pessoal', empresa: '🏢 Empresa' };
const usaEmpresa = conta => !!conta && (conta.perfil === 'empresa' || conta.doisPerfis === true);

function resumoMes(contas, id, agora, perfil) {
  const mes = hojeSP(0, agora).slice(0, 7);
  let itens = contas.doMes(id, mes);
  const nomeMes = MESES[Number(mes.slice(5)) - 1];
  if (!itens.length) return `Você ainda não anotou nada em ${nomeMes}. Manda o primeiro, por exemplo: *35 mercado*`;
  if (!perfil && usaEmpresa(contas.ler(id))) {
    // quem usa os dois vê um bloco de cada, sem misturar
    const bloco = p => {
      const doP = itens.filter(l => perfilDe(l) === p), e = soma(doP, 'entrada'), g = soma(doP, 'gasto');
      return [`*${ROTULO[p]}*`, `Entrou: ${brl(e)}`, `Saiu: ${brl(g)}`, `Saldo: ${brl(e - g)}`];
    };
    return [`📊 *Resumo de ${nomeMes}*`, '', ...bloco('pessoal'), '', ...bloco('empresa'), '', 'Para ver os detalhes: *resumo pessoal* ou *resumo empresa*'].join('\n');
  }
  if (perfil) {
    itens = itens.filter(l => perfilDe(l) === perfil);
    if (!itens.length) return `Nada anotado em ${ROTULO[perfil]} em ${nomeMes} ainda.`;
  }
  const entradas = soma(itens, 'entrada'), gastos = soma(itens, 'gasto');
  const porCat = {};
  itens.filter(l => l.tipo === 'gasto').forEach(l => { porCat[l.categoria] = (porCat[l.categoria] || 0) + l.valor; });
  const top = Object.entries(porCat).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([c, v]) => `• ${c}: ${brl(v)}`);
  const linhas = [`📊 *Resumo de ${nomeMes}*${perfil ? ' · ' + ROTULO[perfil] : ''}`, '', `Entrou: ${brl(entradas)}`, `Saiu: ${brl(gastos)}`, `Saldo: ${brl(entradas - gastos)}`];
  if (top.length) linhas.push('', 'Onde mais saiu:', ...top);
  return linhas.join('\n');
}

function resumoDia(contas, id, agora) {
  const itens = contas.doDia(id, hojeSP(0, agora));
  if (!itens.length) return 'Nada anotado hoje ainda.';
  const linhas = itens.map(l => `${l.tipo === 'entrada' ? '➕' : '➖'} ${brl(l.valor)} ${l.descricao}`);
  return ['📅 *Hoje*', '', ...linhas, '', `Saiu hoje: ${brl(soma(itens, 'gasto'))}`].join('\n');
}

// Grava um lançamento já entendido e devolve a confirmação.
function registrar(id, l, origem, opts) {
  const agora = opts.agora || Date.now();
  let conta = opts.contas.ler(id);
  const perfil = l.perfil === 'empresa' || l.perfil === 'pessoal' ? l.perfil : (conta.perfil === 'empresa' ? 'empresa' : 'pessoal');
  if (perfil === 'empresa' && !conta.doisPerfis) conta = opts.contas.definir(id, { doisPerfis: true });
  const item = opts.contas.lancar(id, Object.assign({}, l, { perfil, origem }));
  const dois = usaEmpresa(conta);
  const mes = opts.contas.doMes(id, hojeSP(0, agora).slice(0, 7)).filter(x => !dois || perfilDe(x) === perfil);
  const onde = dois ? ` · ${ROTULO[perfil]}` : '';
  const pag = item.pagamento ? ` (${item.pagamento})` : '';
  const dia = item.data !== hojeSP(0, agora) ? ` em ${item.data.slice(8)}/${item.data.slice(5, 7)}` : '';
  if (item.tipo === 'entrada') {
    return `✅ Entrada anotada: ${brl(item.valor)} · ${item.descricao}${dia}\nCategoria: ${item.categoria}${onde}\nEntrou no mês: ${brl(soma(mes, 'entrada'))}`;
  }
  return `✅ Anotado: ${brl(item.valor)} · ${item.descricao}${pag}${dia}\nCategoria: ${item.categoria}${onde}\nSaiu no mês: ${brl(soma(mes, 'gasto'))}`;
}

// ---------- contas a pagar (lembrete um dia antes e no dia) ----------
const quando = (vence, hoje) => vence === hoje ? 'hoje' : vence === maisDias(hoje, 1) ? 'amanhã' : vence < hoje ? `venceu em ${dataBR(vence)}` : `dia ${dataBR(vence)}`;
const linhaConta = (a, dois) => `${a.descricao}${a.valor > 0 ? ' · ' + brl(a.valor) : ''}${dois ? ' ' + (a.perfil === 'empresa' ? '🏢' : '👤') : ''}`;

function agendarConta(id, a, origem, opts) {
  const agora = opts.agora || Date.now(), hoje = hojeSP(0, agora);
  let conta = opts.contas.ler(id);
  const perfil = a.perfil === 'empresa' || a.perfil === 'pessoal' ? a.perfil : (conta.perfil === 'empresa' ? 'empresa' : 'pessoal');
  if (perfil === 'empresa' && !conta.doisPerfis) conta = opts.contas.definir(id, { doisPerfis: true });
  // se já vence amanhã (ou hoje), o aviso da véspera é esta própria resposta
  const avisos = a.vence <= maisDias(hoje, 1) ? { vespera: true } : {};
  const item = opts.contas.agendar(id, { descricao: a.descricao, valor: a.valor || 0, vence: a.vence, perfil, origem, avisos });
  const linhas = [`⏰ Conta a pagar anotada: ${linhaConta(item, usaEmpresa(conta))}`, `Vence ${quando(item.vence, hoje)}`];
  if (item.vence < hoje) linhas.push('', 'Essa data já passou. Se já pagou, manda *pago*.');
  else if (item.vence === hoje) linhas.push('', 'Vence hoje! Quando pagar, manda *pago* que eu dou baixa e anoto o gasto.');
  else if (item.vence === maisDias(hoje, 1)) linhas.push('', 'É amanhã, e eu te aviso de novo no dia. Quando pagar, manda *pago*.');
  else linhas.push('', `Eu te aviso um dia antes (${dataBR(maisDias(item.vence, -1))}) e no dia. Quando pagar, manda *pago*.`);
  return linhas.join('\n');
}

function listarContas(contas, id, agora) {
  const hoje = hojeSP(0, agora), lista = contas.pendentes(id), dois = usaEmpresa(contas.ler(id));
  if (!lista.length) return 'Nenhuma conta a pagar anotada ✅\n\nPara eu te lembrar de uma, manda por exemplo: *lembrar 450 boleto fornecedor dia 30* (ou a foto do boleto).';
  const total = lista.reduce((s, a) => s + (a.valor || 0), 0);
  return ['⏰ *Contas a pagar*', '', ...lista.map((a, i) => `${i + 1}. ${linhaConta(a, dois)} · ${quando(a.vence, hoje)}`), '', `Total: ${brl(total)}`, '', 'Pagou alguma? Manda *pago 1* (o número da lista).'].join('\n');
}

// "pago", "paguei", "pago 2": dá baixa na conta e anota o gasto no dia de hoje.
function darBaixa(id, n, opts) {
  const { contas } = opts, agora = opts.agora || Date.now();
  const lista = contas.pendentes(id);
  if (!lista.length) return null;
  let alvo;
  if (n) alvo = lista[n - 1];
  else if (lista.length === 1) alvo = lista[0];
  else {
    const conta = contas.ler(id);
    const avisadas = lista.filter(a => (conta.ultimoAviso || []).includes(a.id));
    if (avisadas.length === 1) alvo = avisadas[0];
  }
  if (!alvo) return n ? null : 'Qual delas você pagou?\n\n' + listarContas(contas, id, agora);
  contas.mudarAgenda(id, alvo.id, { pago: true, pagoEm: hojeSP(0, agora) });
  if (!(alvo.valor > 0)) return `✅ Baixa dada: ${alvo.descricao}\n\nNão tinha valor anotado. Se quiser registrar o gasto, manda por exemplo: *120 ${alvo.descricao.toLowerCase()}*`;
  const texto = registrar(id, { tipo: 'gasto', valor: alvo.valor, descricao: alvo.descricao, categoria: categoria(alvo.descricao, 'gasto'), data: hojeSP(0, agora), pagamento: '', perfil: alvo.perfil }, 'lembrete', opts);
  const resto = contas.pendentes(id).length;
  return `✅ Baixa dada na conta a pagar.\n\n${texto}${resto ? `\n\nAinda ${resto === 1 ? 'falta 1 conta' : 'faltam ' + resto + ' contas'} a pagar (manda *contas*).` : ''}`;
}

// Lembretes do momento: um texto por conta, juntando o que vence amanhã e o que vence hoje.
// Devolve [{ id, zap, texto, marcar() }]. Quem manda é o server.js; marcar() só é chamado se o envio deu certo.
function avisosDoMomento(contas, agora = Date.now(), temAcesso = acesso) {
  const hoje = hojeSP(0, agora), amanha = maisDias(hoje, 1);
  const hora = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }).format(new Date(agora)));
  if (hora < 8 || hora >= 21) return []; // nada de mensagem de madrugada
  const saida = [];
  for (const conta of contas.todas()) {
    if (!conta.zap || !(conta.agenda || []).length || !temAcesso(conta, agora)) continue;
    const abertas = conta.agenda.filter(a => !a.pago);
    const doDia = abertas.filter(a => a.vence === hoje && !(a.avisos || {}).dia);
    const daVespera = abertas.filter(a => a.vence === amanha && !(a.avisos || {}).vespera);
    if (!doDia.length && !daVespera.length) continue;
    const dois = usaEmpresa(conta), linhas = [];
    if (doDia.length) linhas.push('🚨 *Vence hoje:*', ...doDia.map(a => '• ' + linhaConta(a, dois)));
    if (daVespera.length) linhas.push(...(linhas.length ? [''] : []), `⏰ *Vence amanhã (${dataBR(amanha)}):*`, ...daVespera.map(a => '• ' + linhaConta(a, dois)));
    linhas.push('', 'Quando pagar, me manda *pago* que eu dou baixa e anoto o gasto.');
    saida.push({
      id: conta.id, zap: conta.zap, texto: linhas.join('\n'),
      marcar() {
        doDia.forEach(a => contas.mudarAgenda(conta.id, a.id, { avisos: Object.assign({}, a.avisos, { dia: true, vespera: true }) }));
        daVespera.forEach(a => contas.mudarAgenda(conta.id, a.id, { avisos: Object.assign({}, a.avisos, { vespera: true }) }));
        contas.definir(conta.id, { ultimoAviso: doDia.concat(daVespera).map(a => a.id) });
      }
    });
  }
  return saida;
}

// Resposta para foto, PDF ou áudio, a partir do que a IA extraiu (ext) e do que foi ouvido (ouvido).
// origem: 'foto' | 'pdf' | 'audio'
function responderMidia({ id, origem, ext, ouvido }, opts) {
  const agora = opts.agora || Date.now();
  const cab = ouvido ? `🎤 Ouvi: "${ouvido.slice(0, 160)}"\n\n` : '';
  if (ext && ext.tipo === 'comando' && ext.comando) return cab + responder({ id, texto: ext.comando }, opts);
  const valor = ext ? Math.round(Number(ext.valor) * 100) / 100 : 0;
  const perfil = ext && (ext.perfil === 'empresa' || ext.perfil === 'pessoal') ? ext.perfil : '';
  if (ext && ext.tipo === 'a_pagar') {
    // boleto, fatura ou conta que ainda vai vencer: vira lembrete, não gasto
    const desc = (String(ext.descricao || '').trim().slice(0, 140) || 'Conta a pagar');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ext.vencimento || '')) {
      return cab + `Vi que é uma conta a pagar (${desc}${valor > 0 ? ', ' + brl(valor) : ''}), mas não achei o vencimento 🤔 Me manda assim: *lembrar ${valor > 0 ? String(valor).replace('.', ',') + ' ' : ''}${desc.toLowerCase()} dia 30*`;
    }
    return cab + agendarConta(id, { descricao: desc.charAt(0).toUpperCase() + desc.slice(1), valor: valor > 0 ? valor : 0, vence: ext.vencimento, perfil }, origem, opts)
      + '\n\nSe já estava pago, manda *pago* que eu anoto como gasto.';
  }
  if (!ext || !['gasto', 'entrada'].includes(ext.tipo) || !(valor > 0)) {
    return cab + (origem === 'audio'
      ? 'Não achei um valor nesse áudio 🤔 Fala assim: "gastei 35 reais no mercado".'
      : 'Não achei um valor nesse arquivo 🤔 Manda a foto do comprovante mais de perto ou escreve, por exemplo: *35 mercado*');
  }
  const data = /^\d{4}-\d{2}-\d{2}$/.test(ext.data || '') ? ext.data : hojeSP(0, agora);
  let descricao = String(ext.descricao || '').trim().slice(0, 140) || (ext.tipo === 'entrada' ? 'Entrada' : 'Gasto');
  descricao = descricao.charAt(0).toUpperCase() + descricao.slice(1);
  const categoria = ext.categoria || (ext.tipo === 'entrada' ? 'Outras entradas' : 'Outros');
  const texto = registrar(id, { tipo: ext.tipo, valor, descricao, categoria, data, pagamento: ext.pagamento || '', perfil }, origem, opts);
  return cab + texto + '\n\nSe saiu errado, manda *apagar*.';
}

// opts: { contas, codigo (palavra que libera o teste), agora }
function responder({ id, nome, texto }, opts) {
  const { contas, codigo } = opts;
  const agora = opts.agora || Date.now();
  const t = semAcento(String(texto || '').trim());
  let conta = contas.ler(id);

  if (!conta) {
    // Quem não tem conta só é atendido se mandar o código. Qualquer outra pessoa: silêncio total.
    // Exceção: comprou com outro telefone. Manda o e-mail da compra, recebe um código no número da compra
    // e, mandando o código aqui, a conta paga passa para este número.
    const conf = confirmarReivindicacao(contas, id, texto, agora);
    if (conf && conf.acao === 'moveu') return `Pronto${nome ? ', ' + nome.split(' ')[0] : ''}! Seu controle financeiro está ativo neste número ✅\n\n${AJUDA}`;
    if (conf && conf.acao === 'errou') return 'Esse código não confere 🤔 Confere no WhatsApp do número da compra e manda de novo.';
    if (conf && conf.acao === 'expirou') return 'Esse código venceu. Manda o e-mail da compra de novo que eu envio outro.';
    const rei = reivindicar(contas, id, texto, agora);
    if (rei && rei.acao === 'enviou') {
      if (opts.enviarCodigo) opts.enviarCodigo(rei.para, `🔐 Seu código do controle financeiro: *${rei.codigo}*\n\nAlguém pediu para usar a sua assinatura no WhatsApp de final ${String(id).slice(-4)}. Se foi você, mande esse código lá. Se não foi, ignore esta mensagem e não passe o código para ninguém.`);
      return `Achei sua compra! Para confirmar que é você, mandei um código de 6 dígitos no WhatsApp do número usado na compra (final ${rei.para.slice(-4)}). Manda o código aqui. Ele vale 10 minutos.`;
    }
    if (rei && rei.acao === 'limite') return 'Já mandei 3 códigos hoje para o número da compra. Tenta de novo amanhã 🙂';
    if (rei && rei.acao === 'semTelefone') {
      if (opts.avisarSuporte) opts.avisarSuporte(`Pedido para passar a assinatura de ${rei.conta.assinatura.email} para o número ${id} (a compra não tem telefone)`);
      return 'Achei sua compra, mas ela não tem telefone para eu confirmar que é você. Já avisei o suporte e a gente libera por aqui em breve 🙂';
    }
    // código especial (teste mais longo para convidados escolhidos) ou o código comum
    const longo = !!opts.codigoLongo && t.includes(semAcento(opts.codigoLongo));
    if (!longo && (!codigo || !t.includes(semAcento(codigo)))) return null;
    contas.abrir(id, nome);
    let gratis = '';
    if (longo) opts = Object.assign({}, opts, { diasTeste: opts.diasLongo || opts.diasTeste });
    if (opts.diasTeste > 0) { // teste grátis: depois da data, só continua quem assinar
      const ate = new Date(agora + opts.diasTeste * 864e5).toISOString();
      contas.definir(id, { teste: { ate } });
      gratis = `\n🎁 Você tem ${opts.diasTeste} dias grátis para testar, até ${dataBR(hojeSP(opts.diasTeste, agora))}.`;
    }
    return `Pronto${nome ? ', ' + nome.split(' ')[0] : ''}! Seu controle financeiro está ativo ✅${gratis}\n\n${AJUDA}`;
  }
  if (!acesso(conta, agora)) return avisoBloqueio(conta, opts.checkout);
  if (!t) return null;
  if ((codigo && t.includes(semAcento(codigo))) || (opts.codigoLongo && t.includes(semAcento(opts.codigoLongo)))) return `Você já está ativo ✅\n\n${AJUDA}`;
  if (/^(resumo|total|saldo|mes|quanto gastei)\b/.test(t)) return resumoMes(contas, id, agora, /\b(empresa|pj)\b/.test(t) ? 'empresa' : /\b(pessoal|pf)\b/.test(t) ? 'pessoal' : '');
  const modo = /^(modo|perfil|mudar para|trocar para|usar)\s+(a\s+|o\s+)?(empresa|pj|pessoal|pf)\b/.exec(t);
  if (modo) {
    const p = /empresa|pj/.test(modo[3]) ? 'empresa' : 'pessoal';
    contas.definir(id, p === 'empresa' ? { perfil: p, doisPerfis: true } : { perfil: p });
    return `Combinado! A partir de agora, o que você mandar sem dizer nada vai para *${ROTULO[p]}*.\n\nPara lançar no outro sem trocar o modo, é só escrever a palavra junto: *${p === 'empresa' ? '35 mercado pessoal' : '350 fornecedor empresa'}*`;
  }
  if (/^(contas?( a pagar)?|a pagar|boletos?|lembretes?|vencimentos?|pendentes?|o que (tenho|falta) (pra|para) pagar)$/.test(t)) return listarContas(contas, id, agora);
  const baixa = /^(ja )?(pago|paguei|quitei|quitado|pronto,? paguei)( (o|a|essa|esse|isso|ja|a conta|o boleto))*( (\d{1,2}))?[.! ]*$/.exec(t);
  if (baixa) {
    const r = darBaixa(id, baixa[6] ? Number(baixa[6]) : 0, opts);
    if (r) return r;
    if (!baixa[6]) return 'Não tem conta a pagar anotada para dar baixa. Para anotar um gasto, manda por exemplo: *paguei 120 luz*';
  }
  if (/^(hoje|dia)\b/.test(t)) return resumoDia(contas, id, agora);
  if (/^(apagar|desfazer|cancelar|errei)\b/.test(t)) {
    const item = contas.apagarUltimo(id);
    return item ? `🗑️ Apaguei: ${brl(item.valor)} ${item.descricao}` : 'Não tem nada para apagar.';
  }
  if (/^(sair|desconectar|deslogar)( de)? ?(todos|tudo)?( os)?( aparelhos| celulares| dispositivos)?[.! ]*$/.test(t) && t !== 'sair') {
    if (!opts.sairDeTodos) return 'Não consegui fazer isso agora. Tenta de novo daqui a pouco.';
    const n = opts.sairDeTodos(id);
    return `Pronto 🔒 Desconectei o painel de ${n === 1 ? '1 aparelho' : n + ' aparelhos'}. Para entrar de novo, manda *painel*.`;
  }
  if (/^(painel|link|site|grafico|graficos|entrar|login)\b/.test(t)) {
    return opts.painel ? opts.painel(id) : 'O painel ainda não está disponível. Enquanto isso, manda *resumo* que eu mostro o mês.';
  }
  if (/^(ajuda|menu|oi|ola|bom dia|boa tarde|boa noite|como funciona)\b/.test(t)) return AJUDA;

  const ap = interpretarAPagar(texto, agora);
  if (ap && ap.falta) return 'Para eu te lembrar, preciso do dia do vencimento 🙂 Manda assim: *lembrar 450 boleto fornecedor dia 30*';
  if (ap) return agendarConta(id, ap, 'whatsapp', opts);

  const l = interpretar(texto, agora);
  if (!l) return `Não achei o valor nessa mensagem 🤔\n\n${AJUDA}`;
  return registrar(id, l, 'whatsapp', opts);
}

module.exports = { responder, responderMidia, avisosDoMomento, AJUDA };
