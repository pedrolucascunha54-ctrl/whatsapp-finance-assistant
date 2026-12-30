// Entende a mensagem de texto do cliente: "35 mercado pix", "paguei 120 luz ontem", "recebi 2000 salario".
const CATEGORIAS = {
  'Mercado': ['mercado', 'supermercado', 'feira', 'acougue', 'padaria', 'hortifruti', 'sacolao', 'atacadao'],
  'Alimentação': ['almoco', 'janta', 'jantar', 'lanche', 'restaurante', 'ifood', 'pizza', 'hamburguer', 'cafe', 'marmita', 'comida', 'acai', 'bar', 'cerveja'],
  'Transporte': ['uber', '99', 'gasolina', 'combustivel', 'onibus', 'passagem', 'estacionamento', 'pedagio', 'mecanico', 'oficina', 'ipva', 'carro', 'moto', 'etanol', 'alcool'],
  'Moradia': ['aluguel', 'condominio', 'iptu', 'reforma', 'faxina', 'diarista', 'moveis', 'casa'],
  'Contas': ['luz', 'energia', 'agua', 'internet', 'celular', 'telefone', 'gas', 'boleto', 'fatura', 'conta'],
  'Saúde': ['farmacia', 'remedio', 'medico', 'consulta', 'exame', 'dentista', 'plano de saude', 'academia', 'psicologo', 'terapia'],
  'Lazer': ['cinema', 'show', 'festa', 'viagem', 'passeio', 'ingresso', 'jogo', 'hotel', 'pousada', 'balada'],
  'Compras': ['roupa', 'tenis', 'sapato', 'shopee', 'mercado livre', 'amazon', 'presente', 'loja', 'shein', 'eletronico'],
  'Educação': ['curso', 'faculdade', 'escola', 'mensalidade', 'livro', 'material escolar'],
  'Assinaturas': ['netflix', 'spotify', 'assinatura', 'youtube', 'disney', 'hbo', 'prime', 'icloud', 'chatgpt', 'claude'],
  'Fornecedores': ['fornecedor', 'fornecedores', 'fornecedora', 'estoque', 'mercadoria', 'mercadorias', 'materia prima', 'embalagem', 'embalagens', 'distribuidora', 'atacado'],
  'Pets': ['racao', 'veterinario', 'pet', 'petshop', 'cachorro', 'gato']
};
const CATEGORIAS_ENTRADA = {
  'Salário': ['salario', 'pagamento', 'holerite', 'adiantamento', 'decimo'],
  'Vendas': ['venda', 'vendi', 'cliente', 'servico', 'freela', 'freelance', 'comissao'],
  'Outras entradas': []
};

const semAcento = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function hojeSP(deslocDias = 0, agora = Date.now()) {
  const d = new Date(agora + deslocDias * 864e5);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
}

function categoria(texto, tipo) {
  const t = ' ' + semAcento(texto).replace(/[^a-z0-9 ]/g, ' ') + ' ';
  const mapa = tipo === 'entrada' ? CATEGORIAS_ENTRADA : CATEGORIAS;
  for (const [cat, chaves] of Object.entries(mapa)) {
    if (chaves.some(k => t.includes(' ' + k + ' '))) return cat;
  }
  return tipo === 'entrada' ? 'Outras entradas' : 'Outros';
}

function lerValor(txt) {
  // 1.200,50 | 1200,50 | 1200.50 | 350 | 2 mil | 2k
  const m = txt.match(/(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(mil|k)?\b(?:\s*reais)?/i);
  if (!m) return null;
  let n = m[1];
  if (/^\d{1,3}(\.\d{3})+/.test(n)) n = n.replace(/\./g, '');
  n = Number(n.replace(',', '.'));
  if (m[2]) n *= 1000;
  return { valor: Math.round(n * 100) / 100, trecho: m[0] };
}

// Pessoal x empresa no mesmo número: a palavra "empresa" (ou pj, cnpj, firma, negócio) na mensagem manda o
// lançamento para a empresa; "pessoal" (ou pf) manda para o pessoal. Sem nenhuma, vale o modo da conta.
const P_EMPRESA = /(^|\s)((d[ao]|n[ao]|pr[ao]|para [ao]|pela|pelo)\s+)?(empresa|pj|cnpj|firma|neg[oó]cio)(?=[\s,.]|$)/i;
const P_PESSOAL = /(^|\s)((d[ao]|n[ao]|pr[ao]|para [ao])\s+)?(pessoal|pf)(?=[\s,.]|$)/i;
function tirarPerfil(txt) {
  let t = String(txt || ''), perfil = '';
  if (P_EMPRESA.test(t)) { perfil = 'empresa'; t = t.replace(P_EMPRESA, ' '); }
  else if (P_PESSOAL.test(t)) { perfil = 'pessoal'; t = t.replace(P_PESSOAL, ' '); }
  return { perfil, texto: t.replace(/\s+/g, ' ').trim() };
}

// Datas no fuso de São Paulo, sempre como texto AAAA-MM-DD.
const maisDias = (dia, n) => new Date(Date.parse(dia + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const fimDoMes = dia => new Date(Date.UTC(Number(dia.slice(0, 4)), Number(dia.slice(5, 7)), 0, 12)).toISOString().slice(0, 10);
const dataBR = dia => dia.slice(8) + '/' + dia.slice(5, 7);

// Acha o vencimento no texto ("dia 30", "30/12", "amanhã", "fim do mês") e devolve { vence, texto sem a data }.
function lerVencimento(txt, agora = Date.now()) {
  const hoje = hojeSP(0, agora);
  let t = String(txt || ''), vence = '';
  const corta = re => { t = t.replace(re, ' '); };
  const ts = semAcento(t);
  const dm = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  const dia = ts.match(/\b(?:no |todo )?dia (\d{1,2})\b/);
  if (dm && Number(dm[1]) >= 1 && Number(dm[1]) <= 31 && Number(dm[2]) >= 1 && Number(dm[2]) <= 12) {
    let ano = dm[3] ? (dm[3].length === 2 ? '20' + dm[3] : dm[3]) : hoje.slice(0, 4);
    vence = `${ano}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`;
    if (!dm[3] && vence < hoje) vence = `${Number(ano) + 1}${vence.slice(4)}`; // data que já passou este ano: é do ano que vem
    corta(dm[0]);
  } else if (/\bdepois de amanha\b/.test(ts)) { vence = maisDias(hoje, 2); corta(/\bdepois de amanh[aã](?=[\s,.]|$)/i); }
  else if (/\bamanha\b/.test(ts)) { vence = maisDias(hoje, 1); corta(/\bamanh[aã](?=[\s,.]|$)/i); }
  else if (/\b(fim|final|ultimo dia) do mes\b/.test(ts)) { vence = fimDoMes(hoje); corta(/\b(no |at[eé] o? ?)?(fim|final|[uú]ltimo dia) do m[eê]s\b/i); }
  else if (dia && Number(dia[1]) >= 1 && Number(dia[1]) <= 31) {
    const n = Number(dia[1]);
    const noMes = base => { const fim = fimDoMes(base); return base.slice(0, 8) + String(Math.min(n, Number(fim.slice(8)))).padStart(2, '0'); };
    vence = noMes(hoje);
    if (vence < hoje) vence = noMes(maisDias(fimDoMes(hoje), 1)); // esse dia já passou: é o do mês que vem
    corta(/\b(no |todo )?dia \d{1,2}\b/i);
  } else if (/\bhoje\b/.test(ts)) { vence = hoje; corta(/\bhoje\b/i); }
  return { vence, texto: t.replace(/\s+/g, ' ').trim() };
}

// Conta a pagar: "lembrar 450 boleto fornecedor dia 30", "conta de luz 180 vence amanhã", "me avisa do aluguel 1200 dia 5 empresa".
// Devolve null (não é lembrete), { falta: 'data' } ou { valor, descricao, vence, perfil }.
const GATILHO_INICIO = /^(me\s+)?(lembr\w*|avis\w*|agend\w*|a pagar|contas? a pagar|tenho (que|de) pagar|preciso pagar|vou pagar)\b[\s:,-]*(de\s+|que\s+)?(tenho (que|de)\s+)?(pagar\s+)?/i;
const GATILHO_MEIO = /\b(venc\w+|pr[ao] pagar|para pagar|(me\s+)?(lembr\w+|avis\w+)( um dia antes| antes)?)\b/gi;
function interpretarAPagar(msg, agora = Date.now()) {
  let t = String(msg || '').replace(/\s+/g, ' ').trim();
  const ts = semAcento(t);
  if (!GATILHO_INICIO.test(ts) && !/\b(vence|vencimento|vencendo|venc)\b/.test(ts)) return null;
  t = t.replace(/^(me\s+)?(lembr\w*|avis\w*|agend\w*|a pagar|contas? a pagar|tenho (que|de) pagar|preciso pagar|vou pagar)(?=\s|$)[\s:,-]*((de|que|do|da|o|a)\s+)?(tenho (que|de)\s+)?(pagar\s+)?((o|a|do|da)\s+)?/i, '');
  const pf = tirarPerfil(t);
  const dv = lerVencimento(pf.texto, agora);
  if (!dv.vence) return { falta: 'data' };
  t = dv.texto.replace(GATILHO_MEIO, ' ').replace(/\b(um dia antes|por favor|pfv)\b/gi, ' ');
  const v = lerValor(t);
  if (v && v.valor > 0) t = t.replace(v.trecho, ' ');
  let descricao = t.replace(/\s+/g, ' ').replace(/^[\s,.:\-]+|[\s,.:\-]+$/g, '')
    .replace(/^(de|do|da|com|em|no|na|o|a|que)\s+/i, '').replace(/\s+(de|do|da|em|no|na|que|e)$/i, '').trim();
  if (!descricao) descricao = 'Conta a pagar';
  descricao = (descricao.charAt(0).toUpperCase() + descricao.slice(1)).slice(0, 140);
  return { valor: v && v.valor > 0 ? v.valor : 0, descricao, vence: dv.vence, perfil: pf.perfil };
}

const INICIO_ENTRADA = /^(recebi|entrada|entrou|ganhei|receita|caiu)\b\s*(de\s+)?[:\-]?\s*/i;
const INICIO_GASTO = /^(gastos?|gastei|pagamentos?|paguei|pago|comprei|compra|sa[ií]da)\b\s*(de\s+|com\s+)?[:\-]?\s*/i;

// Devolve { tipo, valor, descricao, categoria, data, pagamento } ou null se não achou valor.
function interpretar(msg, agora = Date.now()) {
  let t = String(msg || '').replace(/\s+/g, ' ').trim();
  let tipo = 'gasto';
  if (INICIO_ENTRADA.test(t)) { tipo = 'entrada'; t = t.replace(INICIO_ENTRADA, ''); }
  else t = t.replace(INICIO_GASTO, '');

  const pf = tirarPerfil(t);
  t = pf.texto;

  let data = hojeSP(0, agora);
  const ts = semAcento(t);
  if (/\banteontem\b/.test(ts)) data = hojeSP(-2, agora);
  else if (/\bontem\b/.test(ts)) data = hojeSP(-1, agora);
  t = t.replace(/\b(anteontem|ontem|hoje)\b/gi, ' ');
  const dm = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (dm && Number(dm[1]) <= 31 && Number(dm[2]) <= 12) {
    const ano = dm[3] ? (dm[3].length === 2 ? '20' + dm[3] : dm[3]) : hojeSP(0, agora).slice(0, 4);
    data = `${ano}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`;
    t = t.replace(dm[0], ' ');
  }

  let pagamento = '';
  const pg = semAcento(t).match(/\b(pix|dinheiro|especie|cartao|credito|debito|boleto)\b/);
  if (pg) {
    pagamento = { especie: 'dinheiro', credito: 'cartão', debito: 'cartão', cartao: 'cartão' }[pg[1]] || pg[1];
    t = t.replace(/(^|\s)(no |na |em |via |por )?(pix|dinheiro|esp[eé]cie|cart[aã]o( de)?|cr[eé]dito|d[eé]bito)(?=\s|$)/gi, ' ');
  }

  const v = lerValor(t);
  if (!v || !(v.valor > 0)) return null;
  let descricao = t.replace(v.trecho, ' ').replace(/\s+/g, ' ')
    .replace(/^[\s,.:\-]+|[\s,.:\-]+$/g, '').replace(/^(de|do|da|com|em|no|na)\s+/i, '').trim();
  if (!descricao) descricao = tipo === 'entrada' ? 'Entrada' : 'Gasto';
  descricao = (descricao.charAt(0).toUpperCase() + descricao.slice(1)).slice(0, 140);
  return { tipo, valor: v.valor, descricao, categoria: categoria(descricao, tipo), data, pagamento, perfil: pf.perfil };
}

const brl = v => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

module.exports = { interpretar, interpretarAPagar, lerVencimento, tirarPerfil, categoria, maisDias, dataBR, hojeSP, semAcento, brl, CATEGORIAS, CATEGORIAS_ENTRADA };
