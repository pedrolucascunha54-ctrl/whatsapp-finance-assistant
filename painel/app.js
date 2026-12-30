// Tela do painel. Todo texto que vem do cliente (descrição, nome) passa por esc() antes de ir para a página.
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = v => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const ICONE = { 'Mercado': '🛒', 'Alimentação': '🍽️', 'Transporte': '🚗', 'Moradia': '🏠', 'Contas': '💡', 'Saúde': '💊', 'Lazer': '🎉', 'Compras': '🛍️', 'Educação': '📚', 'Assinaturas': '📺', 'Pets': '🐾', 'Fornecedores': '🚚', 'Outros': '📦', 'Salário': '💼', 'Vendas': '🤝', 'Outras entradas': '💰' };
  const ORIGEM = { whatsapp: 'WhatsApp', foto: 'foto', pdf: 'PDF', audio: 'áudio', painel: 'painel', lembrete: 'lembrete' };
  const E = { dados: null, mes: '', cat: null, busca: '', editando: null, tipo: 'gasto', categoria: '', telefone: '', perfil: '', fPerfil: 'pessoal' };
  const perfilDe = l => (l.perfil === 'empresa' ? 'empresa' : 'pessoal');

  async function api(metodo, caminho, corpo) {
    const op = { method: metodo, credentials: 'same-origin' };
    if (metodo !== 'GET') { op.headers = { 'Content-Type': 'application/json' }; op.body = JSON.stringify(corpo || {}); }
    let r;
    try { r = await fetch(caminho, op); } catch (_) { throw new Error('Sem internet. Tente de novo.'); }
    let j = {};
    try { j = await r.json(); } catch (_) {}
    if (!r.ok) { const e = new Error(j.erro || 'Algo deu errado. Tente de novo.'); e.status = r.status; e.checkout = j.checkout || ''; throw e; }
    return j;
  }

  let tAviso;
  function aviso(texto) {
    const a = $('#aviso');
    a.textContent = texto; a.classList.add('on');
    clearTimeout(tAviso); tAviso = setTimeout(() => a.classList.remove('on'), 2600);
  }

  const somaMes = (m, n) => {
    let [a, b] = m.split('-').map(Number);
    b += n;
    while (b < 1) { b += 12; a--; }
    while (b > 12) { b -= 12; a++; }
    return a + '-' + String(b).padStart(2, '0');
  };
  const nomeMes = m => MESES[Number(m.slice(5)) - 1];
  const soma = (itens, tipo) => itens.filter(l => l.tipo === tipo).reduce((s, l) => s + l.valor, 0);

  // ---------- entrada ----------
  function erroLogin(texto) { const e = $('#erroLogin'); e.textContent = texto || ''; e.hidden = !texto; }
  function passo(n) { $('#fTel').hidden = n !== 1; $('#fCod').hidden = n !== 2; erroLogin(''); (n === 1 ? $('#tel') : $('#cod')).focus(); }
  function mostrarLogin(texto) { $('#renovar').hidden = true; $('#app').hidden = true; $('#login').hidden = false; fecharFolha(); passo(1); if (texto) erroLogin(texto); }

  $('#fTel').addEventListener('submit', async e => {
    e.preventDefault();
    const botao = e.target.querySelector('button');
    botao.disabled = true;
    try { await api('POST', '/api/entrar/pedir', { telefone: $('#tel').value }); E.telefone = $('#tel').value; $('#cod').value = ''; passo(2); }
    catch (er) { erroLogin(er.message); }
    botao.disabled = false;
  });
  $('#fCod').addEventListener('submit', async e => {
    e.preventDefault();
    const botao = e.target.querySelector('button');
    botao.disabled = true;
    try { await api('POST', '/api/entrar/confirmar', { telefone: E.telefone, codigo: $('#cod').value }); await carregar(); }
    catch (er) { erroLogin(er.message); }
    botao.disabled = false;
  });
  $('#trocar').addEventListener('click', () => passo(1));
  const dSair = $('#dSair');
  const sair = async rota => { dSair.close(); try { await api('POST', rota); } catch (_) {} E.dados = null; mostrarLogin(); };
  $('#sair').addEventListener('click', () => dSair.showModal());
  $('#sairAqui').addEventListener('click', () => sair('/api/sair'));
  $('#sairTodos').addEventListener('click', () => sair('/api/sair-todos'));
  $('#sairCancela').addEventListener('click', () => dSair.close());
  dSair.addEventListener('click', e => { if (e.target === dSair) dSair.close(); });

  // assinatura vencida: mostra o aviso e o botão de renovar no lugar do painel
  function semAssinatura(e) {
    E.bloqueado = true; E.dados = null;
    mostrarLogin(e.message);
    $('#fTel').hidden = true;
    const a = $('#renovar');
    if (/^https:\/\//.test(e.checkout)) { a.href = e.checkout; a.hidden = false; }
  }

  // ---------- dados ----------
  async function carregar(quieto) {
    let d;
    try { d = await api('GET', '/api/dados'); }
    catch (e) { if (e.status === 401) return mostrarLogin(); if (e.status === 402) return semAssinatura(e); if (!quieto) aviso(e.message); return; }
    E.bloqueado = false;
    E.dados = d;
    if (!E.mes) E.mes = d.hoje.slice(0, 7);
    $('#login').hidden = true; $('#app').hidden = false;
    desenhar();
  }

  function desenhar() {
    const d = E.dados, mesAtual = d.hoje.slice(0, 7);
    // pessoal x empresa: o filtro vale para a tela inteira (saldo, gráficos, lista e contas a pagar)
    const doPerfil = l => !E.perfil || perfilDe(l) === E.perfil;
    const todos = d.lancamentos.filter(doPerfil);
    const itens = todos.filter(l => l.data.startsWith(E.mes));
    document.querySelectorAll('#perfis button').forEach(b => b.classList.toggle('on', b.dataset.p === E.perfil));
    const selo = l => (d.doisPerfis && !E.perfil ? `<span class="selo-p${perfilDe(l) === 'pessoal' ? ' pes' : ''}">${perfilDe(l)}</span>` : '');

    // contas a pagar
    const ag = (d.agenda || []).filter(doPerfil).sort((a, b) => a.vence.localeCompare(b.vence));
    const amanha = new Date(Date.parse(d.hoje + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10);
    $('#pagarTotal').textContent = ag.length ? 'R$ ' + brl(ag.reduce((s, a) => s + (a.valor || 0), 0)) : '';
    $('#pagar').innerHTML = ag.length ? ag.map(a => {
      const cls = a.vence < d.hoje ? 'atras' : a.vence <= amanha ? 'perto' : '';
      const txt = a.vence === d.hoje ? 'vence hoje' : a.vence === amanha ? 'vence amanhã' : (a.vence < d.hoje ? 'venceu em ' : 'vence em ') + a.vence.slice(8) + '/' + a.vence.slice(5, 7);
      return `<div class="conta"><span class="d">${esc(a.descricao)}</span><span class="v num">${a.valor > 0 ? 'R$ ' + brl(a.valor) : ''}</span>
        <span class="m ${cls}">${txt}${selo(a)}</span><span class="lado"><button type="button" class="ok" data-pagar="${esc(a.id)}">Paguei</button><button type="button" class="x" data-tirar="${esc(a.id)}" aria-label="Tirar da lista">×</button></span></div>`;
    }).join('') : '<p class="nada">Nenhuma conta a pagar. Mande a foto do boleto no WhatsApp ou toque abaixo, e eu te aviso um dia antes.</p>';

    const entrou = soma(itens, 'entrada'), saiu = soma(itens, 'gasto'), saldo = entrou - saiu;
    const primeiro = todos.reduce((m, l) => (l.data.slice(0, 7) < m ? l.data.slice(0, 7) : m), mesAtual);

    $('#ola').textContent = d.nome ? 'Olá, ' + d.nome.split(' ')[0] : 'WhatsApp final ' + d.final;
    $('#mesNome').textContent = nomeMes(E.mes) + (E.mes.slice(0, 4) !== mesAtual.slice(0, 4) ? ' de ' + E.mes.slice(0, 4) : '');
    $('#mesAntes').disabled = E.mes <= primeiro;
    $('#mesDepois').disabled = E.mes >= mesAtual;

    const s = $('#saldo');
    s.innerHTML = '<span class="rs">R$</span>' + (saldo < 0 ? '-' : '') + brl(Math.abs(saldo));
    s.classList.toggle('neg', saldo < 0);
    $('#entrou').textContent = 'R$ ' + brl(entrou);
    $('#saiu').textContent = 'R$ ' + brl(saiu);

    // comparação justa: no mês que está correndo, olha o mês passado só até o mesmo dia
    const antes = somaMes(E.mes, -1), corte = E.mes === mesAtual ? d.hoje.slice(8) : '31';
    const saiuAntes = soma(todos.filter(l => l.data.startsWith(antes) && l.data.slice(8) <= corte), 'gasto');
    const comp = $('#comp');
    comp.hidden = !(saiuAntes > 0 && saiu > 0);
    if (!comp.hidden) {
      const pct = Math.round((saiu - saiuAntes) / saiuAntes * 100);
      const ate = E.mes === mesAtual ? ' até o dia ' + Number(corte) : '';
      comp.className = 'comp ' + (pct <= 0 ? 'bom' : 'ruim');
      comp.textContent = pct === 0 ? `Gastou o mesmo que em ${nomeMes(antes)}${ate}`
        : `Gastou ${Math.abs(pct)}% a ${pct < 0 ? 'menos' : 'mais'} que em ${nomeMes(antes)}${ate}`;
    }

    // gastos por dia
    const nDias = new Date(Number(E.mes.slice(0, 4)), Number(E.mes.slice(5)), 0).getDate();
    const porDia = Array(nDias).fill(0);
    itens.filter(l => l.tipo === 'gasto').forEach(l => { porDia[Number(l.data.slice(8)) - 1] += l.valor; });
    const maior = Math.max(...porDia, 1), diaHoje = E.mes === mesAtual ? Number(d.hoje.slice(8)) : nDias + 1;
    $('#blocoDias').hidden = saiu <= 0;
    $('#dias').innerHTML = porDia.map((v, i) => {
      const cls = i + 1 > diaHoje ? 'futuro' : i + 1 === diaHoje ? (v ? 'hoje' : 'zero') : v ? '' : 'zero';
      const alt = cls === 'futuro' ? 2 : Math.max(3, Math.round(v / maior * 100));
      return `<i class="${cls}" style="height:${alt}%" title="dia ${i + 1}: R$ ${brl(v)}"></i>`;
    }).join('');
    $('#eixoMeio').textContent = Math.round(nDias / 2);
    $('#eixoFim').textContent = nDias;
    $('#media').textContent = saiu > 0 ? 'média R$ ' + brl(saiu / Math.min(diaHoje, nDias)) + ' por dia' : '';

    // categorias
    const porCat = {};
    itens.filter(l => l.tipo === 'gasto').forEach(l => { porCat[l.categoria] = (porCat[l.categoria] || 0) + l.valor; });
    const cats = Object.entries(porCat).sort((a, b) => b[1] - a[1]);
    $('#blocoCats').hidden = !cats.length;
    $('#cats').innerHTML = cats.map(([c, v]) => `<button type="button" class="cat${E.cat === c ? ' ativa' : ''}" data-cat="${esc(c)}">
      <span class="n">${ICONE[c] || '📦'} ${esc(c)}</span><span class="v num">R$ ${brl(v)}<span class="pct">${Math.round(v / saiu * 100)}%</span></span>
      <span class="barra"><i style="width:${Math.max(2, v / cats[0][1] * 100)}%"></i></span></button>`).join('');

    // lista
    const busca = E.busca.trim().toLowerCase();
    const vis = itens.filter(l => (!E.cat || l.categoria === E.cat) && (!busca || (l.descricao + ' ' + l.categoria).toLowerCase().includes(busca)))
      .sort((a, b) => (b.data + (b.criado || '')).localeCompare(a.data + (a.criado || '')));
    $('#qtd').textContent = itens.length ? itens.length + (itens.length === 1 ? ' anotado' : ' anotados') : '';
    $('#filtro').classList.toggle('on', !!E.cat);
    $('#filtroNome').textContent = E.cat ? 'Só ' + E.cat : '';
    let html = '', diaAtual = '';
    for (const l of vis) {
      if (l.data !== diaAtual) {
        diaAtual = l.data;
        const dt = new Date(l.data + 'T12:00:00');
        const rot = l.data === d.hoje ? 'hoje' : DIAS[dt.getDay()];
        const doDia = soma(vis.filter(x => x.data === l.data), 'gasto');
        html += `<div class="dia"><span>${rot}, ${l.data.slice(8)}/${l.data.slice(5, 7)}</span><span class="num">${doDia ? 'R$ ' + brl(doDia) : ''}</span></div>`;
      }
      const meta = [l.categoria, l.pagamento, ORIGEM[l.origem] ? 'via ' + ORIGEM[l.origem] : ''].filter(Boolean).join(' · ');
      html += `<button type="button" class="item" data-id="${esc(l.id)}"><span class="ic">${ICONE[l.categoria] || '📦'}</span>
        <span class="tx"><span class="d">${esc(l.descricao)}${selo(l)}</span><span class="m">${esc(meta)}</span></span>
        <span class="v num${l.tipo === 'entrada' ? ' mais' : ''}">${l.tipo === 'entrada' ? '+ ' : ''}R$ ${brl(l.valor)}</span></button>`;
    }
    if (!html) {
      html = itens.length ? '<div class="vazio">Nada encontrado com esse filtro.</div>'
        : `<div class="vazio"><b>Nada anotado em ${nomeMes(E.mes)}</b>Toque em Lançar ou mande o gasto pelo WhatsApp.</div>`;
    }
    $('#lista').innerHTML = html;
  }

  $('#perfis').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; E.perfil = b.dataset.p; E.cat = null; desenhar(); });
  $('#novaConta').addEventListener('click', () => abrirFolha(null, 'pagar'));
  $('#pagar').addEventListener('click', async e => {
    const pg = e.target.closest('[data-pagar]'), tr = e.target.closest('[data-tirar]');
    if (!pg && !tr) return;
    try {
      if (pg) { await api('POST', '/api/agenda/' + pg.dataset.pagar + '/pagar'); aviso('Baixa dada e gasto anotado'); }
      else { if (!tr.classList.contains('certeza')) { tr.classList.add('certeza'); tr.textContent = '?'; aviso('Toque de novo para tirar da lista'); return; } await api('DELETE', '/api/agenda/' + tr.dataset.tirar); aviso('Tirado da lista'); }
      await carregar(true);
    } catch (er) { if (er.status === 401) mostrarLogin(); else aviso(er.message); }
  });
  $('#mesAntes').addEventListener('click', () => { E.mes = somaMes(E.mes, -1); E.cat = null; desenhar(); });
  $('#mesDepois').addEventListener('click', () => { E.mes = somaMes(E.mes, 1); E.cat = null; desenhar(); });
  $('#cats').addEventListener('click', e => { const b = e.target.closest('.cat'); if (!b) return; E.cat = E.cat === b.dataset.cat ? null : b.dataset.cat; desenhar(); });
  $('#filtroTira').addEventListener('click', () => { E.cat = null; desenhar(); });
  $('#busca').addEventListener('input', e => { E.busca = e.target.value; desenhar(); });
  $('#lista').addEventListener('click', e => { const b = e.target.closest('.item'); if (!b) return; const l = E.dados.lancamentos.find(x => x.id === b.dataset.id); if (l) abrirFolha(l); });
  $('#novo').addEventListener('click', () => abrirFolha(null));

  // ---------- lançar / editar ----------
  function lerValor(txt) {
    let t = String(txt).replace(/[^\d.,]/g, '');
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
    return Math.round(Number(t) * 100) / 100;
  }
  function pintarFolha() {
    document.querySelectorAll('.tipo [data-tipo]').forEach(b => b.classList.toggle('on', b.dataset.tipo === E.tipo));
    document.querySelectorAll('#fPerfil button').forEach(b => b.classList.toggle('on', b.dataset.p === E.fPerfil));
    const pagar = E.tipo === 'pagar';
    $('#catBox').hidden = pagar; $('#notaPagar').hidden = !pagar;
    $('#rotData').textContent = pagar ? 'Vencimento' : 'Data';
    $('#folhaTitulo').textContent = E.editando ? 'Editar lançamento' : pagar ? 'Nova conta a pagar' : 'Novo lançamento';
    document.querySelector('.tipo [data-tipo="pagar"]').hidden = !!E.editando;
    const lista = E.dados.categorias[pagar ? 'gasto' : E.tipo];
    if (!lista.includes(E.categoria)) E.categoria = '';
    $('#fCats').innerHTML = lista.map(c => `<button type="button" data-c="${esc(c)}" class="${c === E.categoria ? 'on' : ''}">${ICONE[c] || ''} ${esc(c)}</button>`).join('');
    $('#pagBox').style.visibility = E.tipo === 'gasto' ? 'visible' : 'hidden';
  }
  function abrirFolha(l, tipo) {
    E.editando = l;
    E.tipo = l ? l.tipo : (tipo || 'gasto');
    E.fPerfil = l ? perfilDe(l) : (E.perfil || E.dados.perfil || 'pessoal');
    E.categoria = l ? l.categoria : '';
    $('#folhaTitulo').textContent = l ? 'Editar lançamento' : 'Novo lançamento';
    $('#fValor').value = l ? brl(l.valor) : '';
    $('#fDesc').value = l ? l.descricao : '';
    $('#fData').value = l ? l.data : E.dados.hoje;
    $('#fData').max = somaMes(E.dados.hoje.slice(0, 7), 12) + '-31';
    $('#fPag').value = l ? (l.pagamento || '') : '';
    const ap = $('#fApagar');
    ap.hidden = !l; ap.classList.remove('certeza'); ap.innerHTML = ap.dataset.icone || (ap.dataset.icone = ap.innerHTML);
    pintarFolha();
    $('#veu').classList.add('on'); $('#folha').classList.add('on');
    if (!l) setTimeout(() => $('#fValor').focus(), 250);
  }
  function fecharFolha() { $('#veu').classList.remove('on'); $('#folha').classList.remove('on'); E.editando = null; }

  document.querySelector('.tipo').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; E.tipo = b.dataset.tipo; pintarFolha(); });
  $('#fPerfil').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; E.fPerfil = b.dataset.p; pintarFolha(); });
  $('#fCats').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; E.categoria = b.dataset.c; pintarFolha(); });
  $('#veu').addEventListener('click', fecharFolha);
  $('#fCancelar').addEventListener('click', fecharFolha);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') fecharFolha(); });

  $('#folha').addEventListener('submit', async e => {
    e.preventDefault();
    const valor = lerValor($('#fValor').value);
    if (!(valor > 0)) { aviso('Digite o valor'); $('#fValor').focus(); return; }
    if (E.tipo === 'pagar') {
      const bt = $('#fSalvar'); bt.disabled = true;
      try { await api('POST', '/api/agenda', { valor, descricao: $('#fDesc').value, vence: $('#fData').value || E.dados.hoje, perfil: E.fPerfil }); fecharFolha(); aviso('Anotado. Eu te aviso um dia antes'); await carregar(true); }
      catch (er) { if (er.status === 401) mostrarLogin(); else aviso(er.message); }
      bt.disabled = false; return;
    }
    const corpo = { perfil: E.fPerfil, tipo: E.tipo, valor, descricao: $('#fDesc').value, categoria: E.categoria, data: $('#fData').value || E.dados.hoje, pagamento: E.tipo === 'gasto' ? $('#fPag').value : '' };
    const botao = $('#fSalvar');
    botao.disabled = true;
    try {
      if (E.editando) await api('PUT', '/api/lancamentos/' + E.editando.id, corpo);
      else await api('POST', '/api/lancamentos', corpo);
      const mesDoItem = corpo.data.slice(0, 7);
      if (mesDoItem <= E.dados.hoje.slice(0, 7)) E.mes = mesDoItem;
      fecharFolha();
      aviso('Anotado');
      await carregar(true);
    } catch (er) { if (er.status === 401) mostrarLogin(); else aviso(er.message); }
    botao.disabled = false;
  });
  $('#fApagar').addEventListener('click', async () => {
    const ap = $('#fApagar');
    if (!ap.classList.contains('certeza')) { ap.classList.add('certeza'); ap.textContent = 'Apagar mesmo?'; return; }
    try { await api('DELETE', '/api/lancamentos/' + E.editando.id); fecharFolha(); aviso('Apagado'); await carregar(true); }
    catch (er) { if (er.status === 401) mostrarLogin(); else aviso(er.message); }
  });

  // ---------- instalar e atualizar sozinho ----------
  let convite;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); convite = e; $('#instalar').hidden = false; });
  $('#instalar').addEventListener('click', async () => { if (!convite) return; convite.prompt(); await convite.userChoice; convite = null; $('#instalar').hidden = true; });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

  // o que chega pelo WhatsApp aparece sem precisar recarregar
  const parado = () => !E.dados || document.hidden || $('#folha').classList.contains('on') || !$('#login').hidden;
  document.addEventListener('visibilitychange', () => { if (!parado()) carregar(true); });
  setInterval(() => { if (!parado()) carregar(true); }, 20000);

  // ---------- começo ----------
  (async () => {
    const m = /[#&]t=([\w-]+)/.exec(location.hash);
    let erroLink = '';
    if (m) {
      history.replaceState(null, '', location.pathname); // tira o link de uso único da barra de endereço
      try { await api('POST', '/api/entrar/link', { t: m[1] }); } catch (e) { erroLink = e.message; }
    }
    await carregar(true);
    if (!E.dados && !E.bloqueado) mostrarLogin(erroLink);
  })();
})();
