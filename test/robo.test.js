const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { interpretar } = require('../src/interpretar');
const { criar } = require('../src/contas');
const { responder } = require('../src/robo');
const { extrair, idDaConta } = require('../server');

const AGORA = Date.parse('2026-11-20T15:00:00-03:00');
const novo = () => criar(fs.mkdtempSync(path.join(os.tmpdir(), 'cf-')));
const opts = contas => ({ contas, codigo: 'ativar 4821', agora: AGORA });

test('entende gasto simples com forma de pagamento', () => {
  const l = interpretar('35 mercado pix', AGORA);
  assert.deepStrictEqual([l.tipo, l.valor, l.descricao, l.categoria, l.pagamento, l.data], ['gasto', 35, 'Mercado', 'Mercado', 'pix', '2026-11-20']);
});
test('entende "paguei", "ontem" e valor com milhar', () => {
  const l = interpretar('paguei 1.200,50 de aluguel ontem', AGORA);
  assert.deepStrictEqual([l.valor, l.descricao, l.categoria, l.data], [1200.5, 'Aluguel', 'Moradia', '2026-11-19']);
});
test('entende entrada', () => {
  const l = interpretar('recebi 2 mil salário', AGORA);
  assert.deepStrictEqual([l.tipo, l.valor, l.categoria], ['entrada', 2000, 'Salário']);
});
test('data escrita e cartão', () => {
  const l = interpretar('gasto 89,90 farmácia 15/11 no cartão de crédito', AGORA);
  assert.deepStrictEqual([l.valor, l.data, l.pagamento, l.categoria, l.descricao], [89.9, '2026-11-15', 'cartão', 'Saúde', 'Farmácia']);
});
test('sem valor devolve null', () => assert.strictEqual(interpretar('mercado', AGORA), null));

test('desconhecido sem código fica em silêncio e não cria conta', () => {
  const c = novo();
  assert.strictEqual(responder({ id: '5535999990000', nome: 'Lead', texto: 'Oi, quanto custa o site? 500?' }, opts(c)), null);
  assert.strictEqual(c.ler('5535999990000'), null);
});
test('código ativa, depois anota e soma no mês', () => {
  const c = novo(), quem = { id: '553588887777', nome: 'Carlos Lima' };
  assert.match(responder({ ...quem, texto: 'Ativar 4821' }, opts(c)), /Pronto, Carlos/);
  assert.match(responder({ ...quem, texto: '35 mercado' }, opts(c)), /Anotado: R\$ 35,00 · Mercado/);
  assert.match(responder({ ...quem, texto: 'paguei 65 uber' }, opts(c)), /Saiu no mês: R\$ 100,00/);
  assert.match(responder({ ...quem, texto: 'recebi 1000 freela' }, opts(c)), /Entrada anotada/);
  const r = responder({ ...quem, texto: 'resumo' }, opts(c));
  assert.match(r, /Entrou: R\$ 1\.000,00/); assert.match(r, /Saiu: R\$ 100,00/); assert.match(r, /Saldo: R\$ 900,00/);
  assert.match(responder({ ...quem, texto: 'apagar' }, opts(c)), /Apaguei: R\$ 1\.000,00/);
  assert.match(responder({ ...quem, texto: 'hoje' }, opts(c)), /Saiu hoje: R\$ 100,00/);
});
test('uma conta não enxerga a outra', () => {
  const c = novo();
  responder({ id: 'a1', nome: 'A', texto: 'ativar 4821' }, opts(c));
  responder({ id: 'b2', nome: 'B', texto: 'ativar 4821' }, opts(c));
  responder({ id: 'a1', texto: '500 aluguel' }, opts(c));
  assert.match(responder({ id: 'b2', texto: 'resumo' }, opts(c)), /ainda não anotou nada/);
});

test('webhook: ignora minhas mensagens, grupos e o que não é texto', () => {
  const base = (key, message) => ({ event: 'messages.upsert', data: { key, message, pushName: 'X' } });
  assert.strictEqual(extrair(base({ remoteJid: '5535@s.whatsapp.net', fromMe: true, id: '1' }, { conversation: 'oi' })), null);
  assert.strictEqual(extrair(base({ remoteJid: '123@g.us', id: '2' }, { conversation: 'oi' })), null);
  assert.strictEqual(extrair(base({ remoteJid: '5535@s.whatsapp.net', id: '3' }, { videoMessage: {} })), null);
  assert.strictEqual(extrair({ event: 'connection.update', data: {} }), null);
  const ok = extrair(base({ remoteJid: '553588887777@s.whatsapp.net', id: '4' }, { extendedTextMessage: { text: '35 mercado' } }));
  assert.deepStrictEqual([ok.texto, ok.id, ok.para], ['35 mercado', '553588887777', '553588887777@s.whatsapp.net']);
});
test('webhook: reconhece foto, áudio e PDF', () => {
  const base = message => extrair({ event: 'messages.upsert', data: { key: { remoteJid: '553588887777@s.whatsapp.net', id: 'm' }, message } });
  const f = base({ imageMessage: { mimetype: 'image/jpeg', caption: 'recebi do cliente' } });
  assert.deepStrictEqual([f.tipo, f.mime, f.texto], ['foto', 'image/jpeg', 'recebi do cliente']);
  const a = base({ audioMessage: { seconds: 7, mimetype: 'audio/ogg; codecs=opus' } });
  assert.deepStrictEqual([a.tipo, a.segundos], ['audio', 7]);
  assert.strictEqual(base({ documentMessage: { mimetype: 'application/pdf' } }).tipo, 'pdf');
  assert.strictEqual(base({ documentMessage: { mimetype: 'application/zip' } }), null);
  assert.strictEqual(base({ stickerMessage: {} }), null);
});
test('mídia: anota o que a IA leu, obedece comando falado e não inventa valor', () => {
  const { responderMidia } = require('../src/robo');
  const c = novo(), id = 'x9';
  responder({ id, nome: 'Ana', texto: 'ativar 4821' }, opts(c));
  const foto = responderMidia({ id, origem: 'foto', ext: { tipo: 'gasto', valor: 87.4, descricao: 'supermercado BH', categoria: 'Mercado', data: '2026-11-18', pagamento: 'pix', comando: '' } }, opts(c));
  assert.match(foto, /Anotado: R\$ 87,40 · Supermercado BH \(pix\) em 18\/11/); assert.match(foto, /apagar/);
  assert.strictEqual(c.ler(id).lancamentos[0].origem, 'foto');
  const audio = responderMidia({ id, origem: 'audio', ouvido: 'me mostra o resumo', ext: { tipo: 'comando', comando: 'resumo', valor: 0 } }, opts(c));
  assert.match(audio, /Ouvi: "me mostra o resumo"/); assert.match(audio, /Saiu: R\$ 87,40/);
  assert.match(responderMidia({ id, origem: 'foto', ext: { tipo: 'nada', valor: 0 } }, opts(c)), /Não achei um valor/);
  assert.match(responderMidia({ id, origem: 'audio', ouvido: 'oi', ext: { tipo: 'gasto', valor: 0 } }, opts(c)), /Não achei um valor nesse áudio/);
  assert.strictEqual(c.ler(id).lancamentos.length, 1);
});
test('com ou sem o 9, e com telefone escondido (@lid), é a mesma conta', () => {
  assert.strictEqual(idDaConta('5535988887777@s.whatsapp.net'), idDaConta('553588887777@s.whatsapp.net'));
  const m = extrair({ event: 'messages.upsert', data: { key: { remoteJid: '99887766@lid', remoteJidAlt: '5535988887777@s.whatsapp.net', id: '5' }, message: { conversation: 'resumo' } } });
  assert.deepStrictEqual([m.id, m.para], ['553588887777', '99887766@lid']);
});

// ---------- etapa 3: painel ----------
const http = require('http');
const { criarSessoes } = require('../src/sessoes');
const { criarPainel } = require('../src/painel');

async function subirPainel() {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-'));
  const contas = criar(pasta), sessoes = criarSessoes(pasta), enviados = [];
  const srv = http.createServer(criarPainel({ contas, sessoes, inseguro: true, enviarCodigo: async (jid, codigo) => { enviados.push({ jid, codigo }); } }));
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const pedir = async (metodo, caminho, corpo, cabecalhos = {}) => {
    const r = await fetch(base + caminho, { method: metodo, headers: Object.assign(metodo === 'GET' ? {} : { 'Content-Type': 'application/json' }, cabecalhos), body: metodo === 'GET' ? undefined : JSON.stringify(corpo || {}) });
    return { status: r.status, cookie: (r.headers.get('set-cookie') || '').split(';')[0], corpo: await r.json().catch(() => ({})) };
  };
  return { contas, sessoes, enviados, pedir, fechar: () => srv.close() };
}
async function entrar(p, telefone) {
  await p.pedir('POST', '/api/entrar/pedir', { telefone });
  const r = await p.pedir('POST', '/api/entrar/confirmar', { telefone, codigo: p.enviados.at(-1).codigo });
  return r.cookie;
}

test('comando "painel" devolve o link só quando o painel está ligado', () => {
  const contas = novo();
  responder({ id: '553599990000', nome: 'Ana', texto: 'ativar 4821' }, opts(contas));
  assert.match(responder({ id: '553599990000', texto: 'painel' }, opts(contas)), /ainda não está disponível/);
  const r = responder({ id: '553599990000', texto: 'Painel' }, Object.assign(opts(contas), { painel: id => 'link de ' + id }));
  assert.strictEqual(r, 'link de 553599990000');
});

test('painel: entra com código do WhatsApp e só enxerga a própria conta', async () => {
  const p = await subirPainel();
  try {
    p.contas.abrir('553599990000', 'Ana'); p.contas.anotarZap('553599990000', '5535999990000@s.whatsapp.net');
    p.contas.abrir('553188887777', 'Beto'); p.contas.anotarZap('553188887777', '5531988887777@s.whatsapp.net');
    p.contas.lancar('553599990000', { tipo: 'gasto', valor: 35, descricao: 'Mercado', categoria: 'Mercado', data: '2026-11-20', pagamento: 'pix' });
    p.contas.lancar('553188887777', { tipo: 'gasto', valor: 999, descricao: 'Segredo do Beto', categoria: 'Outros', data: '2026-11-20', pagamento: '' });

    assert.strictEqual((await p.pedir('GET', '/api/dados')).status, 401); // sem sessão não vê nada
    const cookie = await entrar(p, '(35) 99999-0000'); // com o 9, cai na mesma conta
    assert.strictEqual(p.enviados[0].jid, '5535999990000@s.whatsapp.net');
    assert.match(cookie, /^cf_s=.{20,}/);
    const d = (await p.pedir('GET', '/api/dados', null, { cookie })).corpo;
    assert.strictEqual(d.nome, 'Ana');
    assert.deepStrictEqual(d.lancamentos.map(l => l.descricao), ['Mercado']);
    assert.ok(!JSON.stringify(d).includes('Segredo'));

    // lança, edita e apaga pelo painel
    const novoItem = (await p.pedir('POST', '/api/lancamentos', { tipo: 'gasto', valor: 12.5, descricao: ' Café ', categoria: 'Alimentação', data: '2026-11-19', pagamento: 'pix' }, { cookie })).corpo.item;
    assert.deepStrictEqual([novoItem.valor, novoItem.descricao, novoItem.origem], [12.5, 'Café', 'painel']);
    const ed = await p.pedir('PUT', '/api/lancamentos/' + novoItem.id, { tipo: 'gasto', valor: 15, descricao: 'Café', categoria: 'Alimentação', data: '2026-11-19', pagamento: '' }, { cookie });
    assert.strictEqual(ed.corpo.item.valor, 15);
    // o lançamento do Beto não pode ser mexido pela sessão da Ana
    const doBeto = p.contas.ler('553188887777').lancamentos[0].id;
    assert.strictEqual((await p.pedir('DELETE', '/api/lancamentos/' + doBeto, {}, { cookie })).status, 404);
    assert.strictEqual(p.contas.ler('553188887777').lancamentos.length, 1);
    assert.strictEqual((await p.pedir('DELETE', '/api/lancamentos/' + novoItem.id, {}, { cookie })).status, 200);
    assert.strictEqual(p.contas.ler('553599990000').lancamentos.length, 1);

    // dado ruim é recusado; pedido forjado de outro site também
    assert.strictEqual((await p.pedir('POST', '/api/lancamentos', { tipo: 'gasto', valor: -5, data: '2026-11-19' }, { cookie })).status, 400);
    assert.strictEqual((await p.pedir('POST', '/api/lancamentos', { tipo: 'gasto', valor: 5, data: '2026-02-31' }, { cookie })).status, 400);
    assert.strictEqual((await p.pedir('POST', '/api/lancamentos', { tipo: 'gasto', valor: 5, data: '2026-11-19' }, { cookie, origin: 'https://site-do-mal.com' })).status, 403);

    // sair derruba a sessão
    await p.pedir('POST', '/api/sair', {}, { cookie });
    assert.strictEqual((await p.pedir('GET', '/api/dados', null, { cookie })).status, 401);
  } finally { p.fechar(); }
});

test('painel: código errado não entra, 5 erros matam o código, número sem conta não recebe nada', async () => {
  const p = await subirPainel();
  try {
    p.contas.abrir('553599990000', 'Ana'); p.contas.anotarZap('553599990000', '5535999990000@s.whatsapp.net');
    const semConta = await p.pedir('POST', '/api/entrar/pedir', { telefone: '11 91234-5678' });
    assert.deepStrictEqual([semConta.status, semConta.corpo.ok, p.enviados.length], [200, true, 0]); // mesma resposta, nenhum envio
    await p.pedir('POST', '/api/entrar/pedir', { telefone: '35999990000' });
    const certo = p.enviados[0].codigo, errado = certo === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) assert.strictEqual((await p.pedir('POST', '/api/entrar/confirmar', { telefone: '35999990000', codigo: errado })).status, 401);
    assert.strictEqual((await p.pedir('POST', '/api/entrar/confirmar', { telefone: '35999990000', codigo: certo })).status, 401);
    // só 3 códigos a cada 15 minutos por conta
    for (let i = 0; i < 5; i++) await p.pedir('POST', '/api/entrar/pedir', { telefone: '35999990000' });
    assert.strictEqual(p.enviados.length, 3);
  } finally { p.fechar(); }
});

test('painel: link do robô entra uma vez só', async () => {
  const p = await subirPainel();
  try {
    p.contas.abrir('553599990000', 'Ana');
    const t = p.sessoes.novoLink('553599990000');
    const r = await p.pedir('POST', '/api/entrar/link', { t });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await p.pedir('GET', '/api/dados', null, { cookie: r.cookie })).corpo.nome, 'Ana');
    assert.strictEqual((await p.pedir('POST', '/api/entrar/link', { t })).status, 401);
    assert.strictEqual((await p.pedir('POST', '/api/entrar/link', { t: 'inventado' })).status, 401);
  } finally { p.fechar(); }
});

// ---------- etapa 4: assinatura (Cakto) ----------
const crypto = require('crypto');
const assin = require('../src/assinatura');
const DIA = 864e5;
const aviso = (event, extra) => ({ secret: 's3', event, data: Object.assign({ id: 'ped1', status: 'paid', paidAt: new Date(AGORA).toISOString(), product: { id: 'prod-1' }, customer: { name: 'Ana Lima', email: 'Ana@Exemplo.com', phone: '5535999990000' } }, extra) });

test('aviso da Cakto só vale com o segredo certo (e assinatura do cabeçalho, se vier)', () => {
  const bruto = Buffer.from(JSON.stringify(aviso('purchase_approved')));
  assert.ok(assin.conferir(bruto, {}, 's3', AGORA));
  assert.strictEqual(assin.conferir(bruto, {}, 'outro', AGORA), null);
  assert.strictEqual(assin.conferir(bruto, {}, '', AGORA), null);
  const ts = String(Math.floor(AGORA / 1000));
  const sig = 'v1=' + crypto.createHmac('sha256', 's3').update(ts + '.' + bruto).digest('hex');
  assert.ok(assin.conferir(bruto, { 'x-cakto-signature': sig, 'x-cakto-timestamp': ts }, 's3', AGORA));
  assert.strictEqual(assin.conferir(bruto, { 'x-cakto-signature': 'v1=00', 'x-cakto-timestamp': ts }, 's3', AGORA), null);
  assert.strictEqual(assin.conferir(bruto, { 'x-cakto-signature': sig, 'x-cakto-timestamp': ts }, 's3', AGORA + 3600e3), null);
});
test('pagou: cria a conta, libera por 30 dias + folga e depois vence sozinha', () => {
  const contas = novo();
  const r = assin.processar(aviso('purchase_approved'), { contas, produto: 'prod-1', agora: AGORA });
  assert.deepStrictEqual([r.acao, r.primeira, r.conta.id, r.para], ['liberou', true, '553599990000', '5535999990000']);
  assert.strictEqual(r.conta.assinatura.email, 'ana@exemplo.com');
  assert.match(responder({ id: '553599990000', texto: '35 mercado' }, opts(contas)), /Anotado/);
  const depois = Object.assign(opts(contas), { agora: AGORA + 34 * DIA, checkout: 'https://pay.exemplo/x' });
  assert.match(responder({ id: '553599990000', texto: '20 padaria' }, depois), /venceu[\s\S]*pay\.exemplo/);
  assert.strictEqual(contas.ler('553599990000').lancamentos.length, 1);
});
test('produto diferente, evento desconhecido e compra não paga são ignorados', () => {
  const contas = novo();
  assert.strictEqual(assin.processar(aviso('purchase_approved'), { contas, produto: 'outro', agora: AGORA }).acao, 'ignorou');
  assert.strictEqual(assin.processar(aviso('pix_gerado'), { contas, agora: AGORA }).acao, 'ignorou');
  assert.strictEqual(assin.processar(aviso('purchase_approved', { status: 'waiting_payment' }), { contas, agora: AGORA }).acao, 'ignorou');
  assert.strictEqual(contas.todas().length, 0);
});
test('renovação estende, cancelamento mantém até a data, estorno corta e aviso velho não religa', () => {
  const contas = novo();
  assin.processar(aviso('purchase_approved'), { contas, agora: AGORA });
  const r2 = assin.processar(aviso('subscription_renewed', { paidAt: new Date(AGORA + 30 * DIA).toISOString() }), { contas, agora: AGORA + 30 * DIA });
  assert.strictEqual(r2.acao, 'renovou');
  assert.strictEqual(Date.parse(r2.conta.assinatura.ate), AGORA + 63 * DIA);
  assert.strictEqual(assin.processar(aviso('subscription_canceled'), { contas, agora: AGORA + 31 * DIA }).acao, 'cancelada');
  assert.ok(assin.acesso(contas.ler('553599990000'), AGORA + 60 * DIA));
  assert.ok(!assin.acesso(contas.ler('553599990000'), AGORA + 64 * DIA));
  assert.strictEqual(assin.processar(aviso('refund'), { contas, agora: AGORA + 32 * DIA }).acao, 'cortou');
  assert.ok(!assin.acesso(contas.ler('553599990000'), AGORA + 33 * DIA));
  assert.strictEqual(assin.processar(aviso('purchase_approved'), { contas, agora: AGORA + 33 * DIA }).acao, 'ignorou');
  const nova = assin.processar(aviso('purchase_approved', { paidAt: new Date(AGORA + 40 * DIA).toISOString() }), { contas, agora: AGORA + 40 * DIA });
  assert.strictEqual(nova.acao, 'liberou');
});
test('conta de teste (sem assinatura) segue liberada e ganha assinatura ao pagar, sem perder lançamentos', () => {
  const contas = novo();
  responder({ id: '553599990000', nome: 'Ana', texto: 'ativar 4821' }, opts(contas));
  responder({ id: '553599990000', texto: '35 mercado' }, opts(contas));
  assert.ok(assin.acesso(contas.ler('553599990000'), AGORA + 999 * DIA));
  const r = assin.processar(aviso('purchase_approved'), { contas, agora: AGORA });
  assert.deepStrictEqual([r.acao, r.conta.lancamentos.length], ['liberou', 1]);
});
test('comprou com outro telefone: mandar o e-mail da compra passa a conta para o número novo, uma vez só', () => {
  const contas = novo();
  assin.processar(aviso('purchase_approved'), { contas, agora: AGORA });
  assert.strictEqual(responder({ id: '553188887777', texto: 'oi' }, opts(contas)), null);
  assert.strictEqual(responder({ id: '553188887777', texto: 'meu email é errado@exemplo.com' }, opts(contas)), null);
  const enviados = [];
  const o = () => Object.assign(opts(contas), { enviarCodigo: (para, t) => enviados.push([para, t]) });
  assert.match(responder({ id: '553188887777', nome: 'Ana', texto: 'ana@exemplo.com' }, o()), /mandei um código/);
  assert.ok(contas.ler('553599990000'), 'só o e-mail não move a conta');
  assert.strictEqual(enviados.length, 1);
  const codigo = /\*(\d{6})\*/.exec(enviados[0][1])[1];
  assert.match(enviados[0][0], /^55\d+$/);
  const errado = codigo === '000000' ? '111111' : '000000';
  assert.match(responder({ id: '553188887777', texto: errado }, o()), /não confere/);
  assert.strictEqual(responder({ id: '553100000000', texto: codigo }, o()), null, 'outro número não usa o código');
  assert.match(responder({ id: '553188887777', nome: 'Ana', texto: codigo.slice(0, 3) + ' ' + codigo.slice(3) }, o()), /ativo neste número/);
  assert.strictEqual(contas.ler('553599990000'), null);
  assert.ok(!contas.ler('553188887777').reivindicacao);
  contas.anotarZap('553188887777', '553188887777@s.whatsapp.net');
  assert.strictEqual(responder({ id: '553177776666', texto: 'ana@exemplo.com' }, opts(contas)), null);
  const r = assin.processar(aviso('subscription_renewed', { paidAt: new Date(AGORA + 30 * DIA).toISOString() }), { contas, agora: AGORA + 30 * DIA });
  assert.deepStrictEqual([r.acao, r.conta.id, r.para], ['renovou', '553188887777', '553188887777@s.whatsapp.net']);
});

// ---------- pessoal x empresa e contas a pagar ----------
const { interpretarAPagar } = require('../src/interpretar');
const { responderMidia: midia2, avisosDoMomento } = require('../src/robo');
const DEZ = Date.parse('2026-12-10T15:00:00-03:00');
const ativo = () => { const c = novo(), id = '553588887777'; responder({ id, nome: 'Ana', texto: 'ativar 4821' }, { contas: c, codigo: 'ativar 4821', agora: DEZ }); c.anotarZap(id, '5535@s.whatsapp.net'); return { c, id, o: agora => ({ contas: c, codigo: 'ativar 4821', agora: agora || DEZ }) }; };

test('palavra "empresa" separa o lançamento, sem ela vale o modo da conta', () => {
  const { c, id, o } = ativo();
  assert.doesNotMatch(responder({ id, texto: '35 mercado' }, o()), /Pessoal|Empresa/); // quem não usa empresa nem vê o rótulo
  assert.match(responder({ id, texto: 'gastei 350 fornecedor da empresa' }, o()), /Fornecedor\nCategoria: Fornecedores · 🏢 Empresa\nSaiu no mês: R\$ 350,00/);
  assert.deepStrictEqual(c.ler(id).lancamentos.map(l => [l.descricao, l.perfil]), [['Mercado', 'pessoal'], ['Fornecedor', 'empresa']]);
  assert.match(responder({ id, texto: 'resumo' }, o()), /Pessoal\*\nEntrou: R\$ 0,00\nSaiu: R\$ 35,00[\s\S]*Empresa\*\nEntrou: R\$ 0,00\nSaiu: R\$ 350,00/);
  assert.match(responder({ id, texto: 'modo empresa' }, o()), /Empresa/);
  responder({ id, texto: '80 gasolina' }, o());
  responder({ id, texto: '20 padaria pessoal' }, o());
  assert.deepStrictEqual(c.ler(id).lancamentos.slice(-2).map(l => l.perfil), ['empresa', 'pessoal']);
  assert.match(responder({ id, texto: 'resumo empresa' }, o()), /Saiu: R\$ 430,00/);
});

test('entende o vencimento: dia do mês, data, amanhã, fim do mês; sem data pede a data', () => {
  assert.deepStrictEqual(interpretarAPagar('lembrar 450 boleto fornecedor dia 30', DEZ), { valor: 450, descricao: 'Boleto fornecedor', vence: '2026-12-30', perfil: '' });
  assert.deepStrictEqual(interpretarAPagar('me avisa do aluguel 1200 dia 5 empresa', DEZ), { valor: 1200, descricao: 'Aluguel', vence: '2027-01-05', perfil: 'empresa' });
  assert.strictEqual(interpretarAPagar('conta de luz 180 vence amanhã', DEZ).vence, '2026-12-11');
  assert.strictEqual(interpretarAPagar('conta de luz 180 vence amanhã', DEZ).descricao, 'Conta de luz');
  assert.strictEqual(interpretarAPagar('tenho que pagar 900 de internet no fim do mês', DEZ).vence, '2026-12-31');
  assert.deepStrictEqual(interpretarAPagar('lembrar de pagar a luz', DEZ), { falta: 'data' });
  assert.strictEqual(interpretarAPagar('paguei 120 luz ontem', DEZ), null);
  assert.strictEqual(interpretarAPagar('35 mercado', DEZ), null);
});

test('lembrete: avisa um dia antes e no dia, uma vez só, nunca de madrugada, e "pago" vira gasto', () => {
  const { c, id, o } = ativo();
  assert.match(responder({ id, texto: 'lembrar 450 boleto fornecedor dia 12 empresa' }, o()), /Conta a pagar anotada: Boleto fornecedor · R\$ 450,00 🏢\nVence dia 12\/12\n\nEu te aviso um dia antes \(11\/12\)/);
  assert.strictEqual(c.ler(id).lancamentos.length, 0); // ainda não é gasto
  assert.strictEqual(avisosDoMomento(c, DEZ).length, 0); // faltam 2 dias
  assert.strictEqual(avisosDoMomento(c, Date.parse('2026-12-11T03:00:00-03:00')).length, 0); // madrugada
  const vespera = Date.parse('2026-12-11T09:00:00-03:00');
  const [a] = avisosDoMomento(c, vespera);
  assert.match(a.texto, /Vence amanhã \(12\/12\):\*\n• Boleto fornecedor · R\$ 450,00/);
  assert.strictEqual(a.zap, '5535@s.whatsapp.net');
  assert.strictEqual(avisosDoMomento(c, vespera).length, 1); // envio falhou (não marcou): tenta de novo
  a.marcar();
  assert.strictEqual(avisosDoMomento(c, vespera).length, 0);
  const noDia = Date.parse('2026-12-12T09:00:00-03:00');
  const [b] = avisosDoMomento(c, noDia);
  assert.match(b.texto, /Vence hoje/);
  b.marcar();
  assert.strictEqual(avisosDoMomento(c, noDia).length, 0);
  assert.match(responder({ id, texto: 'pago' }, o(noDia)), /Baixa dada[\s\S]*Anotado: R\$ 450,00 · Boleto fornecedor[\s\S]*Empresa/);
  assert.deepStrictEqual(c.ler(id).lancamentos.map(l => [l.valor, l.perfil, l.data, l.origem]), [[450, 'empresa', '2026-12-12', 'lembrete']]);
  assert.strictEqual(c.pendentes(id).length, 0);
  assert.strictEqual(avisosDoMomento(c, noDia).length, 0);
});

test('"paguei 120 luz" continua sendo gasto comum; "pago 2" dá baixa pela lista; conta sem acesso não recebe lembrete', () => {
  const { c, id, o } = ativo();
  responder({ id, texto: 'lembrar 100 internet dia 20' }, o());
  responder({ id, texto: 'lembrar 200 contador dia 15' }, o());
  assert.match(responder({ id, texto: 'paguei 120 luz' }, o()), /Anotado: R\$ 120,00 · Luz/);
  assert.strictEqual(c.pendentes(id).length, 2);
  assert.match(responder({ id, texto: 'contas' }, o()), /1\. Contador · R\$ 200,00 · dia 15\/12\n2\. Internet · R\$ 100,00 · dia 20\/12\n\nTotal: R\$ 300,00/);
  assert.match(responder({ id, texto: 'pago' }, o()), /Qual delas/);
  assert.match(responder({ id, texto: 'pago 2' }, o()), /Anotado: R\$ 100,00 · Internet/);
  assert.deepStrictEqual(c.pendentes(id).map(a => a.descricao), ['Contador']);
  assert.strictEqual(avisosDoMomento(c, Date.parse('2026-12-14T10:00:00-03:00'), () => false).length, 0);
  assert.strictEqual(avisosDoMomento(c, Date.parse('2026-12-14T10:00:00-03:00')).length, 1);
});

test('foto de boleto a vencer vira lembrete; sem vencimento pede a data; perfil falado no áudio é respeitado', () => {
  const { c, id, o } = ativo();
  const boleto = { tipo: 'a_pagar', valor: 320.5, descricao: 'Boleto Contabilidade Silva', categoria: 'Contas', data: '', vencimento: '2026-12-30', perfil: 'empresa', pagamento: 'boleto', comando: '' };
  assert.match(midia2({ id, origem: 'foto', ext: boleto }, o()), /Conta a pagar anotada: Boleto Contabilidade Silva · R\$ 320,50 🏢\nVence dia 30\/12/);
  assert.strictEqual(c.ler(id).lancamentos.length, 0);
  assert.deepStrictEqual(c.pendentes(id).map(a => [a.valor, a.vence, a.perfil, a.origem]), [[320.5, '2026-12-30', 'empresa', 'foto']]);
  assert.match(midia2({ id, origem: 'foto', ext: { ...boleto, vencimento: '' } }, o()), /não achei o vencimento/);
  assert.strictEqual(c.pendentes(id).length, 1);
  midia2({ id, origem: 'audio', ouvido: 'gastei 90 de frete da empresa', ext: { tipo: 'gasto', valor: 90, descricao: 'Frete', categoria: 'Outros', data: '', vencimento: '', perfil: 'empresa', pagamento: '', comando: '' } }, o());
  assert.strictEqual(c.ler(id).lancamentos[0].perfil, 'empresa');
});

test('painel: conta a pagar entra, "Paguei" vira gasto no mesmo perfil, e uma conta não mexe na agenda da outra', async () => {
  const p = await subirPainel();
  try {
    p.contas.abrir('553599990000', 'Ana'); p.contas.anotarZap('553599990000', '5535999990000@s.whatsapp.net');
    p.contas.abrir('553188887777', 'Beto');
    const doBeto = p.contas.agendar('553188887777', { descricao: 'Segredo', valor: 9, vence: '2030-01-01', perfil: 'pessoal' });
    const cookie = await entrar(p, '(35) 99999-0000');
    assert.strictEqual((await p.pedir('POST', '/api/agenda', { valor: 450, descricao: 'Boleto fornecedor', vence: '30/12', perfil: 'empresa' }, { cookie })).status, 400);
    const a = (await p.pedir('POST', '/api/agenda', { valor: 450, descricao: ' Boleto fornecedor ', vence: '2030-12-30', perfil: 'empresa' }, { cookie })).corpo.item;
    assert.deepStrictEqual([a.valor, a.descricao, a.perfil, a.pago], [450, 'Boleto fornecedor', 'empresa', false]);
    let d = (await p.pedir('GET', '/api/dados', null, { cookie })).corpo;
    assert.deepStrictEqual([d.agenda.length, d.doisPerfis], [1, true]);
    assert.ok(!JSON.stringify(d).includes('Segredo'));
    assert.strictEqual((await p.pedir('POST', '/api/agenda/' + doBeto.id + '/pagar', {}, { cookie })).status, 404);
    assert.strictEqual((await p.pedir('DELETE', '/api/agenda/' + doBeto.id, {}, { cookie })).status, 404);
    const pg = await p.pedir('POST', '/api/agenda/' + a.id + '/pagar', {}, { cookie });
    assert.deepStrictEqual([pg.corpo.item.valor, pg.corpo.item.perfil, pg.corpo.item.tipo], [450, 'empresa', 'gasto']);
    assert.strictEqual((await p.pedir('POST', '/api/agenda/' + a.id + '/pagar', {}, { cookie })).status, 404); // não paga duas vezes
    d = (await p.pedir('GET', '/api/dados', null, { cookie })).corpo;
    assert.deepStrictEqual([d.agenda.length, d.lancamentos.length], [0, 1]);
    const l = (await p.pedir('POST', '/api/lancamentos', { tipo: 'gasto', valor: 10, descricao: 'Café', categoria: 'Alimentação', data: '2026-11-19', pagamento: '', perfil: 'empresa' }, { cookie })).corpo.item;
    assert.strictEqual(l.perfil, 'empresa');
  } finally { await p.fechar(); }
});

test('teste grátis: 7 dias, oferta na véspera e no fim (uma vez cada), bloqueia depois e volta ao assinar; conta antiga segue cortesia', () => {
  const { ofertasDoMomento, acesso } = require('../src/assinatura');
  const c = novo(), id = '553577776666', D = 864e5;
  const o = agora => ({ contas: c, codigo: 'ativar 4821', agora, diasTeste: 7, checkout: 'https://pay.exemplo/x' });
  assert.match(responder({ id, nome: 'Rui Lima', texto: 'ativar 4821' }, o(DEZ)), /7 dias grátis para testar, até 17\/12/);
  c.anotarZap(id, '5535@s.whatsapp.net');
  responder({ id, texto: '35 mercado' }, o(DEZ + D));
  const of = t => ofertasDoMomento(c, t, { checkout: 'https://pay.exemplo/x', preco: 'R$ 29,90 por mês' });
  assert.strictEqual(of(DEZ + 5 * D).length, 0);
  const [v] = of(DEZ + 6 * D + 36e5);
  assert.match(v.texto, /Oi, Rui! Seu teste grátis termina amanhã[\s\S]*1 lançamento[\s\S]*por R\$ 29,90 por mês[\s\S]*pay\.exemplo/);
  v.marcar();
  assert.strictEqual(of(DEZ + 6 * D + 2 * 36e5).length, 0);
  assert.match(responder({ id, texto: '10 pão' }, o(DEZ + 6 * D + 36e5)), /Anotado/); // ainda dentro do teste
  const depois = DEZ + 7 * D + 36e5;
  assert.strictEqual(acesso(c.ler(id), depois), false);
  assert.match(responder({ id, texto: '10 pão' }, o(depois)), /teste grátis terminou[\s\S]*pay\.exemplo/);
  const [f] = of(depois);
  assert.match(f.texto, /Seu teste grátis terminou, Rui/);
  f.marcar();
  assert.strictEqual(of(depois + D).length, 0);
  assert.strictEqual(of(DEZ + 7 * D - 12 * 36e5).length, 0); // 3h da manhã: nada
  const conta = c.ler(id); conta.assinatura = { ate: new Date(depois + 30 * D).toISOString(), situacao: 'ativa' }; c.salvar(conta);
  assert.strictEqual(acesso(c.ler(id), depois + D), true);
  assert.strictEqual(of(depois + D).length, 0);
  const velha = novo(); responder({ id, nome: 'Ana', texto: 'ativar 4821' }, { contas: velha, codigo: 'ativar 4821', agora: DEZ });
  assert.strictEqual(acesso(velha.ler(id), DEZ + 400 * D), true);
});

test('código especial dá teste mais longo (14 dias); o comum segue 7; desconhecido continua em silêncio', () => {
  const c = novo(), o = { contas: c, codigo: 'ativar 4821', codigoLongo: 'ativar 1414', diasTeste: 7, diasLongo: 14, agora: DEZ };
  assert.strictEqual(responder({ id: '553511110000', texto: 'oi, quanto custa?' }, o), null);
  assert.match(responder({ id: '553511110000', nome: 'Bruno', texto: 'Ativar 1414' }, o), /14 dias grátis para testar, até 24\/12/);
  assert.match(responder({ id: '553522220000', texto: 'ativar 4821' }, o), /7 dias grátis para testar, até 17\/12/);
  assert.strictEqual(c.ler('553511110000').teste.ate.slice(0, 10), '2026-12-24');
  assert.match(responder({ id: '553511110000', texto: 'ativar 1414' }, o), /já está ativo/);
});

test('código de confirmação: vence em 10 min, morre com 5 erros e no máximo 3 por dia', () => {
  const contas = novo();
  assin.processar(aviso('purchase_approved'), { contas, agora: AGORA });
  const id = '553188887777';
  let r = assin.reivindicar(contas, id, 'ana@exemplo.com', AGORA, () => '123456');
  assert.strictEqual(r.acao, 'enviou');
  assert.strictEqual(assin.confirmarReivindicacao(contas, id, '123456', AGORA + 11 * 60e3).acao, 'expirou');
  r = assin.reivindicar(contas, id, 'ana@exemplo.com', AGORA, () => '123456');
  for (let i = 0; i < 4; i++) assert.strictEqual(assin.confirmarReivindicacao(contas, id, '999999', AGORA).acao, 'errou');
  assert.strictEqual(assin.confirmarReivindicacao(contas, id, '999999', AGORA).acao, 'expirou');
  assert.strictEqual(assin.confirmarReivindicacao(contas, id, '123456', AGORA).acao, 'expirou', 'depois de 5 erros nem o certo vale');
  assert.strictEqual(assin.reivindicar(contas, id, 'ana@exemplo.com', AGORA, () => '123456').acao, 'enviou');
  assert.strictEqual(assin.reivindicar(contas, id, 'ana@exemplo.com', AGORA).acao, 'limite');
  assert.strictEqual(assin.reivindicar(contas, id, 'ana@exemplo.com', AGORA + 25 * 36e5, () => '654321').acao, 'enviou');
  assert.strictEqual(assin.confirmarReivindicacao(contas, id, '654321', AGORA + 25 * 36e5).acao, 'moveu');
});

test('sair de todos os aparelhos: derruba as sessões da conta, as dos outros continuam', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const { criarSessoes } = require('../src/sessoes');
  const s = criarSessoes(fs.mkdtempSync(path.join(os.tmpdir(), 'ses-')));
  const a1 = s.abrir('111'), a2 = s.abrir('111'), b = s.abrir('222');
  const link = s.novoLink('111');
  assert.strictEqual(s.fecharTodas('111'), 2);
  assert.strictEqual(s.quem(a1), null); assert.strictEqual(s.quem(a2), null);
  assert.strictEqual(s.usarLink(link), null, 'link ainda não usado também morre');
  assert.strictEqual(s.quem(b), '222');
  const c = novo(); responder({ id: '553599990000', nome: 'Ana', texto: 'ativar 4821' }, opts(c));
  let pediu = '';
  const r = responder({ id: '553599990000', texto: 'Sair de todos os aparelhos' }, Object.assign(opts(c), { sairDeTodos: id => { pediu = id; return 3; } }));
  assert.match(r, /3 aparelhos/); assert.strictEqual(pediu, '553599990000');
});
