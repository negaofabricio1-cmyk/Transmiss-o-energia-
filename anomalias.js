const GRAVIDADES = ['Crítica', 'Alta', 'Média', 'Baixa'];
const SITUACOES = ['Aberta', 'Em correção', 'Resolvida'];
const BUCKET = 'fotos-estruturas';

let ctx = null;
let cliente = null;
let sincronizando = null;

function el(tag, texto, classe) {
  const e = document.createElement(tag);
  if (texto !== undefined) e.textContent = texto;
  if (classe) e.className = classe;
  return e;
}

const limpar = t => String(t)
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[\/\\]/g, '-');

/* ---------- fila local ---------- */

function banco() {
  return new Promise((ok, falha) => {
    const req = indexedDB.open('transmissao-anomalias', 1);
    req.onupgradeneeded = () =>
      req.result.createObjectStore('fila', { keyPath: 'id' });
    req.onsuccess = () => ok(req.result);
    req.onerror = () => falha(req.error);
  });
}

async function fila(modo, acao) {
  const db = await banco();
  return new Promise((ok, falha) => {
    const tx = db.transaction('fila', modo);
    const req = acao(tx.objectStore('fila'));
    tx.oncomplete = () => { db.close(); ok(req.result); };
    tx.onerror = tx.onabort = () => { db.close(); falha(tx.error); };
  });
}

const pendentes = () => fila('readonly', s => s.getAll());

/* ---------- envio ---------- */

async function enviar(item) {
  const supabase = cliente;
  const { foto, estrutura_numero, ...registro } = item;

  if (foto) {
    const caminho =
      `Estrutura ${limpar(estrutura_numero)}/` +
      `${limpar(item.categoria).toUpperCase()}/anomalia-${item.id}`;

    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(caminho, foto, { contentType: foto.type });

    if (error && !/already exists|duplicate/i.test(error.message)) throw error;
    registro.foto_caminho = caminho;
  }

  const { error } = await supabase.from('anomalias').upsert(registro);
  if (error) throw error;
}

function sincronizar() {
  if (!cliente || !navigator.onLine) return Promise.resolve();

  sincronizando ||= (async () => {
    try {
      for (const item of await pendentes()) {
        await enviar(item);
        await fila('readwrite', s => s.delete(item.id));
      }
    } finally {
      sincronizando = null;
    }
  })();

  return sincronizando;
}

window.addEventListener('online', async () => {
  try {
    await sincronizar();
    if (ctx) await listar();
    await atualizarSync();
  } catch (erro) {
    console.warn('Anomalias ainda pendentes:', erro);
  }
});

/* ---------- tela ---------- */

function campo(form, rotulo, controle) {
  const label = el('label', rotulo);
  label.appendChild(controle);
  form.appendChild(label);
  return controle;
}

function seletor(opcoes) {
  const s = document.createElement('select');
  s.required = true;
  s.add(new Option('Selecione', ''));
  opcoes.forEach(o => s.add(new Option(o, o)));
  return s;
}

export async function mostrarAnomalias(supabase, estrutura, categorias) {
  let area = document.getElementById('anomaliasArea');

  if (!area) {
    area = el('section');
    area.id = 'anomaliasArea';
    document.getElementById('detailPanel').appendChild(area);
  }

  const form = document.createElement('form');
  const categoria = campo(form, 'Categoria', seletor(categorias));
  const gravidade = campo(form, 'Gravidade', seletor(GRAVIDADES));
  const descricao = campo(form, 'Descrição', document.createElement('textarea'));
  descricao.required = true;
  const prazo = campo(form, 'Prazo para correção', document.createElement('input'));
  prazo.type = 'date';
  const foto = campo(form, 'Foto', document.createElement('input'));
  foto.type = 'file';
  foto.accept = 'image/*';

  const botao = el('button', 'Salvar anomalia');
  const aviso = el('p', '', 'msg');
  const lista = el('div');
  form.append(botao, aviso);
  const relatorio = el('button', 'Gerar relatório (PDF)', 'secondary');
  relatorio.type = 'button';
  relatorio.addEventListener('click', async () => {
    relatorio.disabled = true;
    try {
      await gerarRelatorio();
    } catch (erro) {
      aviso.textContent = `Não foi possível gerar: ${erro.message}`;
    } finally {
      relatorio.disabled = false;
    }
  });
  area.replaceChildren(el('h2', 'Anomalias'), form, relatorio, lista);

  cliente = supabase;
  ctx = { supabase, estrutura, lista, aviso };

  form.addEventListener('submit', async evento => {
    evento.preventDefault();
    botao.disabled = true;

    try {
      const id = crypto.randomUUID();

      await fila('readwrite', s => s.put({
        id,
        estrutura_id: estrutura.id,
        estrutura_numero: estrutura.numero,
        categoria: categoria.value,
        gravidade: gravidade.value,
        descricao: descricao.value.trim(),
        prazo: prazo.value || null,
        criado_em: new Date().toISOString(),
        foto: foto.files[0] || null
      }));

      form.reset();

      try {
        await sincronizar();
      } catch (erro) {
        console.warn('Envio adiado:', erro);
      }

      const ficou = (await pendentes()).some(p => p.id === id);
      aviso.textContent = ficou
        ? 'Anomalia salva no aparelho. Aguardando envio.'
        : 'Anomalia salva e enviada.';

      await listar();
    } catch (erro) {
      aviso.textContent = `Não foi possível salvar: ${erro.message}`;
    } finally {
      botao.disabled = false;
    }
  });

  try {
    await sincronizar();
  } catch (erro) {
    aviso.textContent = `Há anomalias sem enviar: ${erro.message}`;
  }

  await listar();
}

async function listar() {
  const { supabase, estrutura, lista, aviso } = ctx;
  const chave = `anomalias-${estrutura.id}`;
  let dados = [];

  try {
    dados = JSON.parse(localStorage.getItem(chave) || '[]');
  } catch {}

  if (navigator.onLine) {
    const resposta = await supabase
      .from('anomalias')
      .select('*')
      .eq('estrutura_id', estrutura.id);

    if (!resposta.error) {
      dados = resposta.data;
      try {
        localStorage.setItem(chave, JSON.stringify(dados));
      } catch {}
    }
  }

  const locais = (await pendentes())
    .filter(p => String(p.estrutura_id) === String(estrutura.id))
    .map(p => ({ ...p, pendente: true, status: 'Aberta' }));

  const peso = a =>
    (a.status === 'Resolvida' ? 10 : 0) + GRAVIDADES.indexOf(a.gravidade);
  const todas = [...locais, ...dados].sort((a, b) => peso(a) - peso(b));

  const cartoes = [];

  for (const a of todas) {
    const card = el('article', undefined, 'record');
    const prazo = a.prazo
      ? a.prazo.split('-').reverse().join('/')
      : 'sem prazo';

    card.append(
      el('h3', `${a.gravidade}: ${a.categoria}`),
      el('p', a.descricao),
      el('p', `Prazo: ${prazo}`)
    );

    if (a.pendente) {
      card.appendChild(el('p', 'Aguardando envio'));
    } else {
      const situacao = seletor(SITUACOES);
      situacao.value = a.status;

      situacao.addEventListener('change', async () => {
        const { error } = await supabase
          .from('anomalias')
          .update({ status: situacao.value })
          .eq('id', a.id);

        if (error || !situacao.value) {
          aviso.textContent = 'Mudar a situação exige internet.';
        }
        await listar();
      });

      card.appendChild(situacao);
      card.appendChild(await ordemServico(a));

      if (a.foto_caminho && navigator.onLine) {
        const { data } = await supabase.storage
          .from(BUCKET)
          .createSignedUrl(a.foto_caminho, 3600);

        if (data) {
          const img = document.createElement('img');
          img.src = data.signedUrl;
          img.alt = `Foto: ${a.descricao}`;
          img.style.width = '100%';
          card.appendChild(img);
        }
      }
    }

    const excluir = el('button', 'Excluir anomalia', 'danger');
    excluir.type = 'button';
    excluir.addEventListener('click', async () => {
      if (!confirm(`Excluir a anomalia "${a.descricao}"? ` +
        'Não dá para desfazer.')) return;
      excluir.disabled = true;
      try {
        await excluirAnomalia(a);
        aviso.textContent = 'Anomalia excluída.';
      } catch (erro) {
        aviso.textContent = `Não foi possível excluir: ${erro.message}`;
        alert(aviso.textContent);
      }
      await listar();
    });
    card.appendChild(excluir);

    cartoes.push(card);
  }

  lista.replaceChildren(
    ...(cartoes.length ? cartoes : [el('p', 'Nenhuma anomalia registrada.')])
  );
}

/* ---------- ordem de serviço ---------- */

async function ordemServico(a) {
  const { supabase } = ctx;
  const bloco = el('details');
  bloco.appendChild(el('summary',
    a.responsavel ? `Ordem de serviço: ${a.responsavel}` : 'Abrir ordem de serviço'));

  const form = document.createElement('form');
  const responsavel = campo(form, 'Responsável', document.createElement('input'));
  responsavel.required = true;
  responsavel.value = a.responsavel || '';
  const servico = campo(form, 'Serviço a executar', document.createElement('textarea'));
  servico.value = a.servico || '';
  const foto = campo(form, 'Foto depois do serviço', document.createElement('input'));
  foto.type = 'file';
  foto.accept = 'image/*';

  const botao = el('button', 'Salvar ordem de serviço');
  const aviso = el('p', '', 'msg');
  form.append(botao, aviso);
  bloco.appendChild(form);

  if (a.foto_depois_caminho && navigator.onLine) {
    const { data } = await supabase.storage
      .from(BUCKET)
      .createSignedUrl(a.foto_depois_caminho, 3600);

    if (data) {
      const img = document.createElement('img');
      img.src = data.signedUrl;
      img.alt = 'Foto depois do serviço';
      img.style.width = '100%';
      bloco.append(el('p', 'Depois do serviço:'), img);
    }
  }

  form.addEventListener('submit', async evento => {
    evento.preventDefault();

    if (!navigator.onLine) {
      aviso.textContent = 'Salvar a ordem de serviço exige internet.';
      return;
    }

    botao.disabled = true;

    try {
      const registro = {
        responsavel: responsavel.value.trim(),
        servico: servico.value.trim()
      };
      const arquivo = foto.files[0];

      if (arquivo) {
        const pasta =
          `Estrutura ${limpar(ctx.estrutura.numero)}/` +
          limpar(a.categoria).toUpperCase();
        const caminho = `${pasta}/anomalia-${a.id}-depois-${Date.now()}`;
        const { error } = await supabase.storage
          .from(BUCKET)
          .upload(caminho, arquivo, { contentType: arquivo.type });
        if (error) throw error;
        registro.foto_depois_caminho = caminho;
      }

      const { error } = await supabase
        .from('anomalias')
        .update(registro)
        .eq('id', a.id);
      if (error) throw error;

      await listar();
    } catch (erro) {
      aviso.textContent = `Não foi possível salvar: ${erro.message}`;
      botao.disabled = false;
    }
  });

  return bloco;
}

/* ---------- excluir anomalia ---------- */

async function excluirAnomalia(a) {
  const { supabase } = ctx;

  // espera um envio em andamento terminar
  try { await sincronizando; } catch {}

  if ((await pendentes()).some(p => p.id === a.id)) {
    await fila('readwrite', s => s.delete(a.id));
    if (!navigator.onLine) return;
  }

  if (!navigator.onLine) throw new Error('excluir exige internet');

  const { data: apagadas, error } = await supabase
    .from('anomalias')
    .delete()
    .eq('id', a.id)
    .select('foto_caminho,foto_depois_caminho');
  if (error) throw error;

  const arquivos = (apagadas || [])
    .flatMap(l => [l.foto_caminho, l.foto_depois_caminho])
    .filter(Boolean);

  if (arquivos.length) {
    const r = await supabase.storage.from(BUCKET).remove(arquivos);
    if (r.error) console.warn('Fotos não removidas:', r.error);
  } else if (!apagadas?.length && !a.pendente) {
    throw new Error('anomalia não encontrada ou sem permissão');
  }
}

/* ---------- relatório ---------- */

const data = d => d ? d.slice(0, 10).split('-').reverse().join('/') : 'sem prazo';

function estiloImpressao() {
  if (!document.getElementById('estiloRelatorio')) {
    const estilo = el('style', `
      #relatorio { display: none; }
      @media print {
        body > *:not(#relatorio) { display: none !important; }
        html, body { background: #fff !important; }
        #relatorio { display: block; font-family: sans-serif; }
        #relatorio * { color: #000 !important; }
        #relatorio article { border-top: 1px solid #999; }
        #relatorio figure { display: inline-block; width: 46%; margin: 1%;
          vertical-align: top; break-inside: avoid; }
        #relatorio img { width: 100%; max-height: 260px; object-fit: contain; }
      }`);
    estilo.id = 'estiloRelatorio';
    document.head.appendChild(estilo);
  }
}

async function gerarRelatorio() {
  const { supabase, estrutura, aviso } = ctx;

  if (!navigator.onLine) throw new Error('o relatório exige internet');
  aviso.textContent = 'Preparando relatório...';

  const resposta = await supabase
    .from('anomalias')
    .select('*')
    .eq('estrutura_id', estrutura.id)
    .order('criado_em');
  if (resposta.error) throw resposta.error;

  estiloImpressao();

  document.getElementById('relatorio')?.remove();
  const folha = el('div');
  folha.id = 'relatorio';

  const linha = estrutura.linhas_transmissao;
  folha.append(
    el('h1', `Relatório da estrutura ${estrutura.numero}`),
    el('p', `Linha: ${linha?.nome || 'Não informada'}`),
    el('p', `Tensão: ${linha?.tensao_kv ? `${linha.tensao_kv} kV` : 'Não informada'}`),
    el('p', `Tipo: ${estrutura.tipo || 'Não informado'}`),
    el('p', `Coordenadas: ${estrutura.latitude}, ${estrutura.longitude}`),
    el('p', `Emitido em: ${new Date().toLocaleString('pt-BR')}`),
    el('p', `Total de anomalias: ${resposta.data.length}`)
  );

  const naFila = (await pendentes())
    .filter(p => String(p.estrutura_id) === String(estrutura.id)).length;
  if (naFila) {
    folha.appendChild(el('p',
      `Atenção: ${naFila} anomalia(s) ainda não enviada(s) ficaram de fora.`));
  }

  for (const a of resposta.data) {
    const card = el('article');
    card.append(
      el('h3', `${a.gravidade}: ${a.categoria} (${a.status})`),
      el('p', a.descricao),
      el('p', `Prazo: ${data(a.prazo)}`)
    );
    if (a.responsavel) {
      card.append(
        el('p', `Responsável: ${a.responsavel}`),
        el('p', `Serviço: ${a.servico || 'Não informado'}`)
      );
    }

    for (const [titulo, caminho] of [
      ['Antes', a.foto_caminho],
      ['Depois', a.foto_depois_caminho]
    ]) {
      if (!caminho) continue;
      const figura = el('figure');
      const link = await supabase.storage
        .from(BUCKET)
        .createSignedUrl(caminho, 3600);

      if (link.data) {
        const img = document.createElement('img');
        img.src = link.data.signedUrl;
        figura.appendChild(img);
      }
      figura.appendChild(el('figcaption',
        link.data ? titulo : `${titulo}: foto indisponível`));
      card.appendChild(figura);
    }
    folha.appendChild(card);
  }

  document.body.appendChild(folha);
  await Promise.all(
    [...folha.querySelectorAll('img')].map(i => i.decode().catch(() => {}))
  );

  aviso.textContent = 'Na tela que abrir, escolha "Salvar como PDF".';
  window.print();
}

/* ---------- tela de Sincronização ---------- */

async function atualizarSync(falha) {
  const painel = document.getElementById('syncPanel');
  if (!painel) return;

  let caixa = document.getElementById('anomaliasSync');

  if (!caixa) {
    caixa = el('div');
    caixa.id = 'anomaliasSync';

    const texto = el('p');
    const botao = el('button', 'Enviar anomalias');
    botao.type = 'button';

    botao.addEventListener('click', async () => {
      botao.disabled = true;
      try {
        await sincronizar();
        await atualizarSync();
      } catch (erro) {
        await atualizarSync(erro.message);
      }
    });

    caixa.append(texto, botao);
    const voltar = [...painel.querySelectorAll('button')]
      .find(b => b.textContent === 'Voltar');
    painel.insertBefore(caixa, voltar || null);
  }

  const total = (await pendentes()).length;
  const [texto, botao] = caixa.children;

  texto.textContent = `Anomalias pendentes: ${total}` +
    (falha ? `. Erro no envio: ${falha}` : '');
  botao.disabled = !total || !navigator.onLine;
}

export async function iniciarAnomalias(supabase) {
  cliente = supabase;
  criarBotaoMapa();
  criarBotaoPainel();

  // atualiza quando a tela é aberta e quando a conexão cai
  new MutationObserver(mudancas => {
    if (mudancas.some(m => m.target.id === 'syncPanel' && !m.target.hidden)) {
      atualizarSync();
    }
  }).observe(document.body, { subtree: true, attributeFilter: ['hidden'] });

  window.addEventListener('offline', () => atualizarSync());

  try {
    await sincronizar();
    await atualizarSync();
  } catch (erro) {
    await atualizarSync(erro.message);
  }
}

/* ---------- mapa ---------- */

const CORES = {
  'Crítica': '#d32f2f',
  'Alta': '#f57c00',
  'Média': '#fbc02d',
  'Baixa': '#1976d2'
};
const SEM_PENDENCIA = '#2e7d32';
const LEAFLET = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/';

function carregarLeaflet() {
  if (window.L) return Promise.resolve();

  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = `${LEAFLET}leaflet.min.css`;

  const carregar = no => new Promise((ok, falha) => {
    no.onload = ok;
    no.onerror = () => {
      no.remove();
      falha(new Error('não foi possível carregar o mapa'));
    };
    document.head.appendChild(no);
  });

  const script = document.createElement('script');
  script.src = `${LEAFLET}leaflet.min.js`;

  return Promise.all([carregar(css), carregar(script)]);
}

function criarBotaoMapa() {
  const menu = document.getElementById('mainMenu');
  if (!menu || document.getElementById('mapaBtn')) return;

  const botao = el('button', '🗺️ Mapa das estruturas');
  botao.type = 'button';
  botao.id = 'mapaBtn';
  botao.addEventListener('click', async () => {
    menu.hidden = true;
    try {
      await abrirMapaGeral();
    } catch (erro) {
      alert(`Mapa: ${erro.message}`);
    }
  });
  menu.appendChild(botao);
}

async function abrirMapaGeral() {
  if (!navigator.onLine) throw new Error('o mapa exige internet');
  if (document.getElementById('mapaGeral')) return;

  await carregarLeaflet();

  const [torres, abertas] = await Promise.all([
    cliente.from('estruturas')
      .select('id,numero,latitude,longitude,linhas_transmissao(nome)'),
    cliente.from('anomalias')
      .select('estrutura_id,gravidade')
      .neq('status', 'Resolvida')
  ]);
  const erro = torres.error || abertas.error;
  if (erro) throw erro;

  const tela = el('div');
  tela.id = 'mapaGeral';
  tela.style.cssText = 'position:fixed;inset:0;z-index:10000;' +
    'display:flex;flex-direction:column;background:#fff;color:#000';

  const fechar = el('button', 'Fechar mapa');
  fechar.type = 'button';

  const legenda = el('div');
  legenda.style.cssText = 'padding:6px;text-align:center;font-size:14px';
  for (const [nome, cor] of
    [...Object.entries(CORES), ['Sem pendência', SEM_PENDENCIA]]) {
    const item = el('span', `● ${nome}  `);
    item.style.color = cor;
    legenda.appendChild(item);
  }

  const area = el('div');
  area.style.flex = '1';
  tela.append(fechar, legenda, area);
  document.body.appendChild(tela);

  const mapa = window.L.map(area).setView([-15, -50], 4);
  window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap'
  }).addTo(mapa);

  fechar.addEventListener('click', () => {
    mapa.remove();
    tela.remove();
  });

  const pontos = [];

  for (const t of torres.data) {
    const lat = Number(t.latitude);
    const lon = Number(t.longitude);
    if (t.latitude === null || t.longitude === null ||
        !Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const dela = abertas.data.filter(a => a.estrutura_id === t.id);
    const pior = GRAVIDADES.find(g => dela.some(a => a.gravidade === g));

    const balao = el('div');
    const rota = el('a', 'Traçar rota');
    rota.href =
      `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
    rota.target = '_blank';
    rota.rel = 'noopener';
    balao.append(
      el('strong', `Estrutura ${t.numero}`),
      el('p', t.linhas_transmissao?.nome || 'Linha não informada'),
      el('p', `Anomalias abertas: ${dela.length}`),
      rota
    );

    window.L.circleMarker([lat, lon], {
      radius: 11,
      color: '#000',
      weight: 1,
      fillColor: CORES[pior] || SEM_PENDENCIA,
      fillOpacity: 0.95
    }).bindPopup(balao).addTo(mapa);

    pontos.push([lat, lon]);
  }

  if (pontos.length) {
    mapa.fitBounds(pontos, { padding: [40, 40], maxZoom: 16 });
  }
}

/* ---------- painel de resumo ---------- */

function criarBotaoPainel() {
  const menu = document.getElementById('mainMenu');
  if (!menu || document.getElementById('resumoBtn')) return;

  const botao = el('button', '📊 Painel de resumo');
  botao.type = 'button';
  botao.id = 'resumoBtn';
  botao.addEventListener('click', async () => {
    menu.hidden = true;
    try {
      await abrirPainel();
    } catch (erro) {
      alert(`Painel: ${erro.message}`);
    }
  });
  menu.appendChild(botao);
}

async function abrirPainel() {
  if (document.getElementById('resumoGeral')) return;

  const chave = 'anomalias-resumo';
  let abertas = null;
  let aviso = '';

  if (navigator.onLine) {
    const resposta = await cliente
      .from('anomalias')
      .select('gravidade,categoria,descricao,prazo,status,' +
        'estruturas(numero)')
      .neq('status', 'Resolvida');

    if (!resposta.error) {
      abertas = resposta.data;
      try {
        localStorage.setItem(chave, JSON.stringify(abertas));
      } catch {}
    }
  }

  if (!abertas) {
    const salvo = localStorage.getItem(chave);
    if (!salvo) throw new Error('abra o painel com internet uma vez');
    abertas = JSON.parse(salvo);
    aviso = 'Sem conexão: mostrando os últimos dados carregados.';
  }

  const naFila = (await pendentes()).length;
  if (naFila) {
    aviso += ` ${naFila} anomalia(s) aguardando envio não entram nos números.`;
  }

  // data de hoje no horário do aparelho (AAAA-MM-DD)
  const hoje = new Date().toLocaleDateString('sv-SE');
  const vencida = a => a.prazo && a.prazo < hoje;

  const tela = el('div');
  tela.id = 'resumoGeral';
  const fundo = getComputedStyle(document.body);
  tela.style.cssText = 'position:fixed;inset:0;z-index:10000;overflow:auto;' +
    'padding:16px';
  tela.style.background = fundo.backgroundColor;
  tela.style.color = fundo.color;

  const fechar = el('button', 'Fechar painel');
  fechar.type = 'button';
  fechar.addEventListener('click', () => tela.remove());

  tela.append(fechar, el('h2', 'Resumo das anomalias'));
  if (aviso) tela.appendChild(el('p', aviso.trim()));

  tela.append(
    el('h3', `Abertas: ${abertas.length}`),
    el('h3', `Prazo vencido: ${abertas.filter(vencida).length}`)
  );

  for (const g of GRAVIDADES) {
    const linha = el('p',
      `● ${g}: ${abertas.filter(a => a.gravidade === g).length}`);
    linha.style.color = CORES[g];
    tela.appendChild(linha);
  }

  // vencidas primeiro, depois as mais graves e o prazo mais próximo
  abertas.sort((a, b) =>
    Boolean(vencida(b)) - Boolean(vencida(a)) ||
    GRAVIDADES.indexOf(a.gravidade) - GRAVIDADES.indexOf(b.gravidade) ||
    String(a.prazo || '9999').localeCompare(String(b.prazo || '9999')));

  for (const a of abertas) {
    const card = el('article', undefined, 'record');
    card.append(
      el('h3', `Estrutura ${a.estruturas?.numero ?? '?'}: ${a.gravidade}`),
      el('p', `${a.categoria}: ${a.descricao}`),
      el('p', `Prazo: ${data(a.prazo)}${vencida(a) ? ' (VENCIDO)' : ''}`),
      el('p', `Situação: ${a.status}`)
    );
    tela.appendChild(card);
  }

  document.body.appendChild(tela);

  if (navigator.onLine) {
    const linhas = await cliente
      .from('linhas_transmissao')
      .select('id,nome,tensao_kv')
      .order('nome');

    for (const linha of linhas.data || []) {
      const botao = el('button', `Relatório PDF: ${linha.nome}`, 'secondary');
      botao.type = 'button';
      botao.addEventListener('click', async () => {
        botao.disabled = true;
        try {
          await relatorioLinha(linha);
        } catch (erro) {
          alert(`Relatório: ${erro.message}`);
        } finally {
          botao.disabled = false;
        }
      });
      fechar.after(botao);
    }
  }
}

async function relatorioLinha(linha) {
  if (!navigator.onLine) throw new Error('o relatório exige internet');

  const torres = await cliente
    .from('estruturas')
    .select('id,numero,tipo,latitude,longitude')
    .eq('linha_id', linha.id);
  if (torres.error) throw torres.error;

  let anomalias = [];
  if (torres.data.length) {
    const resposta = await cliente
      .from('anomalias')
      .select('*')
      .in('estrutura_id', torres.data.map(t => t.id));
    if (resposta.error) throw resposta.error;
    anomalias = resposta.data;
  }

  torres.data.sort((a, b) =>
    String(a.numero).localeCompare(String(b.numero), 'pt-BR',
      { numeric: true }));

  const abertas = anomalias.filter(a => a.status !== 'Resolvida');

  estiloImpressao();
  document.getElementById('relatorio')?.remove();
  const folha = el('div');
  folha.id = 'relatorio';

  folha.append(
    el('h1', `Relatório da linha ${linha.nome}`),
    el('p', `Tensão: ${linha.tensao_kv ?? 'não informada'} kV`),
    el('p', `Emitido em: ${new Date().toLocaleString('pt-BR')}`),
    el('p', `Estruturas: ${torres.data.length}`),
    el('p', `Anomalias abertas: ${abertas.length} (` +
      GRAVIDADES.map(g =>
        `${g}: ${abertas.filter(a => a.gravidade === g).length}`)
        .join(', ') + ')'),
    el('p', `Anomalias resolvidas: ${anomalias.length - abertas.length}`)
  );

  const naFila = (await pendentes()).length;
  if (naFila) {
    folha.appendChild(el('p',
      `Atenção: ${naFila} anomalia(s) deste aparelho ainda não enviada(s).`));
  }

  for (const t of torres.data) {
    const card = el('article');
    card.append(
      el('h3', `Estrutura ${t.numero} (${t.tipo || 'tipo não informado'})`),
      el('p', `Coordenadas: ${t.latitude}, ${t.longitude}`)
    );

    const dela = abertas
      .filter(a => a.estrutura_id === t.id)
      .sort((a, b) =>
        GRAVIDADES.indexOf(a.gravidade) - GRAVIDADES.indexOf(b.gravidade));

    if (!dela.length) card.appendChild(el('p', 'Sem pendências abertas.'));

    for (const a of dela) {
      card.appendChild(el('p',
        `• ${a.gravidade}, ${a.categoria}: ${a.descricao}. ` +
        `Prazo: ${data(a.prazo)}. Situação: ${a.status}.` +
        (a.responsavel ? ` Responsável: ${a.responsavel}.` : '')));
    }
    folha.appendChild(card);
  }

  document.body.appendChild(folha);
  window.print();
}

/* ---------- compressão das fotos ---------- */

const LADO_MAXIMO = 4000;

async function comprimir(arquivo) {
  if (!/^image\/(jpeg|png|webp)$/.test(arquivo.type) ||
      arquivo.size < 500 * 1024) return arquivo;

  try {
    const imagem = await createImageBitmap(arquivo,
      { imageOrientation: 'from-image' });
    const escala = Math.min(1,
      LADO_MAXIMO / Math.max(imagem.width, imagem.height));
    const tela = document.createElement('canvas');
    tela.width = Math.round(imagem.width * escala);
    tela.height = Math.round(imagem.height * escala);
    tela.getContext('2d')
      .drawImage(imagem, 0, 0, tela.width, tela.height);
    imagem.close();

    const blob = await new Promise(ok =>
      tela.toBlob(ok, 'image/jpeg', 0.88));
    if (!blob || blob.size >= arquivo.size) return arquivo;

    return new File([blob], arquivo.name.replace(/\.\w+$/, '') + '.jpg',
      { type: 'image/jpeg' });
  } catch (erro) {
    console.warn('Foto mantida no tamanho original:', erro);
    return arquivo;
  }
}

const emMB = lista =>
  (lista.reduce((t, f) => t + f.size, 0) / 1048576).toFixed(1);

// vale para todos os campos de foto que estão na tela
document.addEventListener('change', async evento => {
  const campoFoto = evento.target;
  if (campoFoto?.type !== 'file' || !campoFoto.files.length) return;

  const originais = [...campoFoto.files];
  let aviso = campoFoto.nextElementSibling;

  if (!aviso?.classList.contains('aviso-foto')) {
    aviso = el('p', '', 'aviso-foto');
    campoFoto.after(aviso);
  }
  aviso.textContent = 'Reduzindo foto, aguarde...';

  const novas = [];
  for (const arquivo of originais) novas.push(await comprimir(arquivo));

  // a seleção mudou ou o formulário foi limpo enquanto reduzia
  if (campoFoto.files[0] !== originais[0]) {
    aviso.textContent = '';
    return;
  }

  const caixa = new DataTransfer();
  novas.forEach(f => caixa.items.add(f));
  campoFoto.files = caixa.files;
  aviso.textContent =
    `Pronto: ${emMB(originais)} MB → ${emMB(novas)} MB`;
}, true);

document.addEventListener('reset', evento => {
  evento.target.querySelectorAll('.aviso-foto')
    .forEach(a => a.remove());
}, true);

/* ---------- excluir estrutura ---------- */

// itens do app que ainda não foram enviados
function filaDoApp() {
  return new Promise(ok => {
    const req = indexedDB.open('transmissao-energia-fila');
    req.onerror = () => ok([]);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('pendentes')) {
        db.close();
        return ok([]);
      }
      const busca = db.transaction('pendentes')
        .objectStore('pendentes').getAll();
      busca.onsuccess = () => { db.close(); ok(busca.result); };
      busca.onerror = () => { db.close(); ok([]); };
    };
  });
}

async function excluirEstrutura(numero, linha) {
  if (!navigator.onLine) throw new Error('excluir exige internet');

  const busca = await cliente
    .from('estruturas')
    .select('id,linhas_transmissao(nome)')
    .eq('numero', numero);
  if (busca.error) throw busca.error;

  const achadas = busca.data.filter(e =>
    (e.linhas_transmissao?.nome || 'Linha não identificada') === linha);
  if (achadas.length !== 1) {
    throw new Error('não foi possível identificar a estrutura');
  }
  const id = String(achadas[0].id);

  const naFila = [...await filaDoApp(), ...await pendentes()];
  if (naFila.some(p => String(p.estrutura_id) === id)) {
    throw new Error('há itens desta estrutura aguardando envio. ' +
      'Sincronize antes de excluir');
  }

  const contar = async tabela => {
    const r = await cliente.from(tabela)
      .select('id', { count: 'exact', head: true })
      .eq('estrutura_id', id);
    if (r.error) throw r.error;
    return r.count;
  };

  const resposta = prompt(
    `EXCLUIR a estrutura ${numero}? Não dá para desfazer.\n` +
    `Inspeções: ${await contar('inspecoes')}\n` +
    `Anomalias: ${await contar('anomalias')}\n` +
    `Fotos gerais: ${await contar('fotos_estruturas')}\n\n` +
    `Para confirmar, digite ${numero}`);

  if (resposta?.trim() !== numero) return;

  const { data: caminhos, error } =
    await cliente.rpc('excluir_estrutura', { alvo: id });
  if (error) throw error;

  const arquivos = (caminhos || []).filter(Boolean);
  if (arquivos.length) {
    const r = await cliente.storage.from(BUCKET).remove(arquivos);
    if (r.error) console.warn('Fotos não removidas:', r.error);
  }

  alert(`Estrutura ${numero} excluída.`);
  location.reload();
}

function botoesExcluir() {
  for (const card of document.querySelectorAll('#records article')) {
    const botoes = [...card.querySelectorAll('button')];
    if (!botoes.some(b => b.textContent === 'Editar estrutura') ||
        card.querySelector('.excluir-estrutura')) continue;

    const numero = card.querySelector('h3').textContent
      .replace(/^Estrutura /, '');
    const linha = card.querySelector('p').textContent;

    const botao = el('button', 'Excluir estrutura',
      'danger excluir-estrutura');
    botao.type = 'button';
    botao.addEventListener('click', async () => {
      botao.disabled = true;
      try {
        await excluirEstrutura(numero, linha);
      } catch (erro) {
        alert(`Não foi possível excluir: ${erro.message}`);
      } finally {
        botao.disabled = false;
      }
    });
    card.appendChild(botao);
  }
}

const listaEstruturas = document.getElementById('records');
if (listaEstruturas) {
  new MutationObserver(botoesExcluir)
    .observe(listaEstruturas, { childList: true });
}
