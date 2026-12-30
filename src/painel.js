// Painel do cliente (PWA): arquivos da tela + API. Tudo que lê ou grava usa a conta da SESSÃO,
// nunca um número vindo do navegador: é isso que impede um cliente de ver o que é do outro.
const fs = require('fs');
const path = require('path');
const { idDoNumero } = require('./contas');
const { acesso } = require('./assinatura');
const { hojeSP, maisDias, categoria, CATEGORIAS, CATEGORIAS_ENTRADA } = require('./interpretar');

const RAIZ = path.join(__dirname, '..', 'painel');
const ARQUIVOS = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/app.css': ['app.css', 'text/css; charset=utf-8'],
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icons/icon-192.png': ['icons/icon-192.png', 'image/png'],
  '/icons/icon-512.png': ['icons/icon-512.png', 'image/png'],
  '/icons/apple-touch-icon.png': ['icons/apple-touch-icon.png', 'image/png']
};
const CATS = { gasto: Object.keys(CATEGORIAS).concat('Outros'), entrada: Object.keys(CATEGORIAS_ENTRADA) };
const PAGAMENTOS = ['', 'pix', 'dinheiro', 'cartão', 'boleto'];
const QUINZE = 15 * 60e3;
const SEGURANCA = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
  'Strict-Transport-Security': 'max-age=31536000',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()'
};

// Confere e limpa um lançamento vindo da tela. Devolve { erro } ou { l }.
function validar(c) {
  if (!c || typeof c !== 'object') return { erro: 'dados inválidos' };
  const tipo = c.tipo === 'entrada' ? 'entrada' : c.tipo === 'gasto' ? 'gasto' : null;
  if (!tipo) return { erro: 'tipo inválido' };
  const valor = Math.round(Number(c.valor) * 100) / 100;
  if (!(valor > 0) || valor > 1e9) return { erro: 'valor inválido' };
  const data = String(c.data || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || isNaN(Date.parse(data + 'T12:00:00Z')) || new Date(data + 'T12:00:00Z').toISOString().slice(0, 10) !== data) return { erro: 'data inválida' };
  let descricao = String(c.descricao || '').replace(/\s+/g, ' ').trim().slice(0, 140);
  if (!descricao) descricao = tipo === 'entrada' ? 'Entrada' : 'Gasto';
  const categoria = CATS[tipo].includes(c.categoria) ? c.categoria : (tipo === 'entrada' ? 'Outras entradas' : 'Outros');
  const pagamento = PAGAMENTOS.includes(c.pagamento) ? c.pagamento : '';
  return { l: { tipo, valor, descricao, categoria, data, pagamento, perfil: c.perfil === 'empresa' ? 'empresa' : 'pessoal' } };
}

const dataOk = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d + 'T12:00:00Z')) && new Date(d + 'T12:00:00Z').toISOString().slice(0, 10) === d;
// Confere uma conta a pagar vinda da tela. Devolve { erro } ou { a }.
function validarConta(c) {
  if (!c || typeof c !== 'object') return { erro: 'dados inválidos' };
  const valor = Math.round(Number(c.valor || 0) * 100) / 100;
  if (!(valor >= 0) || valor > 1e9) return { erro: 'valor inválido' };
  const vence = String(c.vence || '');
  if (!dataOk(vence)) return { erro: 'vencimento inválido' };
  const descricao = String(c.descricao || '').replace(/\s+/g, ' ').trim().slice(0, 140) || 'Conta a pagar';
  return { a: { valor, vence, descricao, perfil: c.perfil === 'empresa' ? 'empresa' : 'pessoal' } };
}

function criarPainel({ contas, sessoes, enviarCodigo, inseguro = false, raiz = RAIZ, checkout = '' }) {
  const cookie = (token, idade) => `cf_s=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${idade}${inseguro ? '' : '; Secure'}`;
  const tokenDe = req => { const m = /(?:^|;\s*)cf_s=([\w-]+)/.exec(req.headers.cookie || ''); return m ? m[1] : null; };
  // atrás do proxy, o último endereço da lista é o que o proxy viu de verdade
  const ipDe = req => String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress || '';

  function json(res, status, obj, extra) {
    res.writeHead(status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, SEGURANCA, extra));
    res.end(JSON.stringify(obj));
  }
  function corpo(req) {
    return new Promise((ok, falha) => {
      let tam = 0; const partes = [];
      req.on('data', c => { tam += c.length; if (tam > 10240) { falha(new Error('grande')); req.destroy(); } else partes.push(c); });
      req.on('end', () => { try { ok(JSON.parse(Buffer.concat(partes).toString('utf8') || '{}')); } catch (e) { falha(e); } });
      req.on('error', falha);
    });
  }

  async function api(req, res, rota) {
    const escreve = req.method !== 'GET';
    if (escreve) {
      // pedido que muda algo tem que vir da própria tela do painel (barra envio forjado de outro site)
      const origem = req.headers.origin;
      if (origem && origem.replace(/^https?:\/\//, '') !== req.headers.host) return json(res, 403, { erro: 'origem não permitida' });
      if (!/^application\/json/.test(req.headers['content-type'] || '')) return json(res, 415, { erro: 'formato inválido' });
    }
    let c = {};
    if (escreve) { try { c = await corpo(req); } catch (_) { return json(res, 400, { erro: 'dados inválidos' }); } }
    const ip = ipDe(req);

    if (rota === '/api/entrar/pedir' && req.method === 'POST') {
      if (!sessoes.limite('pedir-ip:' + ip, 8, QUINZE)) return json(res, 429, { erro: 'Muitas tentativas. Espere alguns minutos.' });
      const id = idDoNumero(c.telefone);
      if (id.length < 12) return json(res, 400, { erro: 'Confira o número, com DDD.' });
      const conta = contas.ler(id);
      // Resposta sempre igual, exista a conta ou não: ninguém descobre por aqui quem é cliente.
      if (conta && conta.zap && sessoes.limite('pedir-conta:' + id, 3, QUINZE)) {
        enviarCodigo(conta.zap, sessoes.novoCodigo(id)).catch(e => console.error(new Date().toISOString(), 'erro código painel', e.message));
      }
      return json(res, 200, { ok: true });
    }
    if (rota === '/api/entrar/confirmar' && req.method === 'POST') {
      if (!sessoes.limite('conf-ip:' + ip, 30, QUINZE)) return json(res, 429, { erro: 'Muitas tentativas. Espere alguns minutos.' });
      const id = idDoNumero(c.telefone);
      if (!sessoes.conferirCodigo(id, c.codigo) || !contas.ler(id)) return json(res, 401, { erro: 'Código errado ou vencido.' });
      return json(res, 200, { ok: true }, { 'Set-Cookie': cookie(sessoes.abrir(id), 5184000) });
    }
    if (rota === '/api/entrar/link' && req.method === 'POST') {
      if (!sessoes.limite('link-ip:' + ip, 30, QUINZE)) return json(res, 429, { erro: 'Muitas tentativas. Espere alguns minutos.' });
      const id = sessoes.usarLink(String(c.t || ''));
      if (!id || !contas.ler(id)) return json(res, 401, { erro: 'Esse link já foi usado ou venceu. Mande a palavra painel no WhatsApp para receber outro.' });
      return json(res, 200, { ok: true }, { 'Set-Cookie': cookie(sessoes.abrir(id), 5184000) });
    }
    if (rota === '/api/sair' && req.method === 'POST') {
      sessoes.fechar(tokenDe(req));
      return json(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
    }

    // Daqui para baixo, só com sessão válida.
    const id = sessoes.quem(tokenDe(req));
    const conta = id && contas.ler(id);
    if (!conta) return json(res, 401, { erro: 'entre de novo' });
    // assinatura vencida ou estornada: os dados ficam guardados, mas o painel não abre
    if (!acesso(conta)) return json(res, 402, { erro: !conta.assinatura && conta.teste ? 'Seu teste grátis terminou. Assine para voltar a ver seu painel.' : 'Sua assinatura venceu. Renove para voltar a ver seu painel.', checkout: checkout || '' });

    if (rota === '/api/sair-todos' && req.method === 'POST') {
      sessoes.fecharTodas(id);
      return json(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
    }
    if (rota === '/api/dados' && req.method === 'GET') {
      return json(res, 200, { nome: conta.nome || '', final: conta.id.slice(-4), hoje: hojeSP(), categorias: CATS, lancamentos: conta.lancamentos,
        perfil: conta.perfil === 'empresa' ? 'empresa' : 'pessoal', doisPerfis: conta.doisPerfis === true || conta.perfil === 'empresa', agenda: (conta.agenda || []).filter(a => !a.pago) });
    }
    if (rota === '/api/lancamentos' && req.method === 'POST') {
      const v = validar(c);
      if (v.erro) return json(res, 400, { erro: v.erro });
      return json(res, 200, { item: contas.lancar(id, Object.assign(v.l, { origem: 'painel' })) });
    }
    const m = /^\/api\/lancamentos\/([a-z0-9]{6,24})$/.exec(rota);
    if (m && req.method === 'PUT') {
      const v = validar(c);
      if (v.erro) return json(res, 400, { erro: v.erro });
      const item = contas.editar(id, m[1], v.l);
      return item ? json(res, 200, { item }) : json(res, 404, { erro: 'não encontrado' });
    }
    if (m && req.method === 'DELETE') {
      return contas.apagar(id, m[1]) ? json(res, 200, { ok: true }) : json(res, 404, { erro: 'não encontrado' });
    }
    // contas a pagar (o lembrete sai pelo WhatsApp um dia antes e no dia)
    if (rota === '/api/agenda' && req.method === 'POST') {
      const v = validarConta(c);
      if (v.erro) return json(res, 400, { erro: v.erro });
      if (v.a.perfil === 'empresa' && !conta.doisPerfis) contas.definir(id, { doisPerfis: true });
      const hoje = hojeSP();
      return json(res, 200, { item: contas.agendar(id, Object.assign(v.a, { origem: 'painel', avisos: v.a.vence <= hoje ? { vespera: true, dia: true } : {} })) });
    }
    const g = /^\/api\/agenda\/([a-z0-9]{6,24})(\/pagar)?$/.exec(rota);
    if (g && g[2] && req.method === 'POST') {
      const a = (conta.agenda || []).find(x => x.id === g[1] && !x.pago);
      if (!a) return json(res, 404, { erro: 'não encontrado' });
      const hoje = hojeSP();
      contas.mudarAgenda(id, a.id, { pago: true, pagoEm: hoje });
      // pagou: vira gasto de hoje, no mesmo perfil
      const item = a.valor > 0 ? contas.lancar(id, { tipo: 'gasto', valor: a.valor, descricao: a.descricao, categoria: categoria(a.descricao, 'gasto'), data: hoje, pagamento: '', perfil: a.perfil === 'empresa' ? 'empresa' : 'pessoal', origem: 'lembrete' }) : null;
      return json(res, 200, { ok: true, item });
    }
    if (g && !g[2] && req.method === 'DELETE') {
      return contas.tirarAgenda(id, g[1]) ? json(res, 200, { ok: true }) : json(res, 404, { erro: 'não encontrado' });
    }
    return json(res, 404, { erro: 'não encontrado' });
  }

  return function atender(req, res) {
    const rota = String(req.url || '/').split('?')[0];
    if (rota === '/saude') { res.writeHead(200); return res.end('ok'); }
    if (rota.startsWith('/api/')) {
      return api(req, res, rota).catch(e => { console.error(new Date().toISOString(), 'erro painel', e.message); if (!res.headersSent) json(res, 500, { erro: 'erro interno' }); });
    }
    const a = req.method === 'GET' && ARQUIVOS[rota];
    if (!a) { res.writeHead(404, SEGURANCA); return res.end('não encontrado'); }
    fs.readFile(path.join(raiz, a[0]), (erro, dados) => {
      if (erro) { res.writeHead(404, SEGURANCA); return res.end('não encontrado'); }
      res.writeHead(200, Object.assign({ 'Content-Type': a[1], 'Cache-Control': a[0].startsWith('icons/') ? 'public, max-age=604800' : 'no-cache' }, SEGURANCA));
      res.end(dados);
    });
  };
}

module.exports = { criarPainel, validar, validarConta };
