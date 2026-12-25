import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';
import * as offlineDB from './offline-db.js';

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false
  },
  global: {
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY }
  }
});

const BUCKET = 'fotos-estruturas';
const $ = id => document.getElementById(id);
const CATEGORIAS = ['Acesso', 'Aterramento', 'Fundação', 'Estrutura', 'Cabos', 'Acessórios'];

let usuarioAtual = null;
let estruturaAtual = null;
let estruturaEditando = null;
let inspecaoEditando = null;
let estruturas = [];
let servidorDisponivelCache = false;
let ultimaVerificacaoServidor = 0;
let verificandoServidor = null;

const DB_FILA = 'transmissao-energia-fila';
const STORE_FILA = 'pendentes';

function administrador() {
  return usuarioAtual?.app_metadata?.role === 'admin';
}

function mensagem(id, texto, erro = false) {
  const el = $(id);
  if (!el) return;
  el.textContent = texto || '';
  el.classList.toggle('error', Boolean(erro));
}

function ordenarEstruturas(lista) {
  return [...lista].sort((a, b) =>
    String(a.numero).localeCompare(String(b.numero), 'pt-BR', { numeric: true })
  );
}

async function verificarConexaoServidor(forcar = false) {
  const agora = Date.now();
  if (!forcar && agora - ultimaVerificacaoServidor < 5000) return servidorDisponivelCache;
  if (verificandoServidor) return verificandoServidor;

  verificandoServidor = (async () => {
    const controlador = new AbortController();
    const limite = setTimeout(() => controlador.abort(), 10000);
    try {
      const resposta = await fetch(`${SUPABASE_URL}/auth/v1/health`, {
        method: 'GET',
        headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
        cache: 'no-store',
        signal: controlador.signal
      });
      servidorDisponivelCache = resposta.ok;
    } catch (erro) {
      console.warn('Falha ao verificar conexão com Supabase:', erro);
      servidorDisponivelCache = false;
    } finally {
      clearTimeout(limite);
      ultimaVerificacaoServidor = Date.now();
      verificandoServidor = null;
      atualizarEstadoConexao();
    }
    return servidorDisponivelCache;
  })();

  return verificandoServidor;
}

function atualizarEstadoConexao() {
  const el = $('connectionStatus');
  if (!el) return;
  el.textContent = servidorDisponivelCache ? 'CONECTADO' : 'MODO OFFLINE';
  el.classList.toggle('offline', !servidorDisponivelCache);
}

function abrirBancoFila() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('Armazenamento local não disponível neste navegador.'));
      return;
    }
    const request = indexedDB.open(DB_FILA, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_FILA)) {
        db.createObjectStore(STORE_FILA, { keyPath: 'localId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Não foi possível abrir a fila local.'));
  });
}

async function salvarPendente(registro) {
  const db = await abrirBancoFila();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILA, 'readwrite');
    tx.objectStore(STORE_FILA).put(registro);
    tx.oncomplete = () => { db.close(); resolve(true); };
    tx.onerror = () => { const e = tx.error; db.close(); reject(e); };
    tx.onabort = () => { const e = tx.error; db.close(); reject(e); };
  });
}

async function buscarPendentes() {
  const db = await abrirBancoFila();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILA, 'readonly');
    const req = tx.objectStore(STORE_FILA).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
    tx.onerror = () => db.close();
  });
}

async function excluirPendente(localId) {
  const db = await abrirBancoFila();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILA, 'readwrite');
    tx.objectStore(STORE_FILA).delete(localId);
    tx.oncomplete = () => { db.close(); resolve(true); };
    tx.onerror = () => { const e = tx.error; db.close(); reject(e); };
    tx.onabort = () => { const e = tx.error; db.close(); reject(e); };
  });
}

async function buscarEstruturasLocais() {
  try {
    if (offlineDB.buscarEstruturasOffline) return await offlineDB.buscarEstruturasOffline();
    return await offlineDB.buscarTodosOffline('estruturas');
  } catch (e) {
    console.warn('Erro ao buscar estruturas locais:', e);
    return [];
  }
}

async function salvarEstruturasLocais(lista) {
  try {
    if (offlineDB.salvarEstruturasOffline) return await offlineDB.salvarEstruturasOffline(lista);
    for (const item of lista) await offlineDB.salvarOffline('estruturas', item);
  } catch (e) {
    console.warn('Erro ao salvar estruturas localmente:', e);
  }
}

function mostrarLogin() {
  if ($('menuAppArea')) $('menuAppArea').hidden = true;
  if ($('login')) $('login').hidden = false;
  if ($('app')) $('app').hidden = true;
  if ($('detailPanel')) $('detailPanel').hidden = true;
  if ($('session')) $('session').textContent = 'Não conectado';
}

function mostrarAplicacao() {
  if ($('menuAppArea')) $('menuAppArea').hidden = false;
  $('login').hidden = true;
  $('app').hidden = false;
  $('detailPanel').hidden = true;
  $('session').textContent = `${usuarioAtual?.email || 'Usuário'} — ${
    administrador() ? 'Administrador conectado' : 'Usuário conectado'
  }`;
  configurarPermissoes();
}

function configurarPermissoes() {
  const admin = administrador();
  if ($('photoAdmin')) $('photoAdmin').hidden = !admin;
  if ($('inspectionAdmin')) $('inspectionAdmin').hidden = !admin;
  mensagem('photoAccessMsg', admin
    ? 'Você pode cadastrar e excluir fotografias.'
    : 'Acesso às fotografias restrito ao administrador.');
  configurarCadastroLinhas();
  atualizarEstadoConexao();
}

async function entrar() {
  const email = $('email')?.value.trim();
  const senha = $('password')?.value;
  if (!email || !senha) {
    mensagem('loginMsg', 'Informe o e-mail e a senha.', true);
    return;
  }

  const botao = $('loginBtn');
  if (botao) { botao.disabled = true; botao.textContent = 'Entrando...'; }

  // Autenticação e carregamento são tratados separadamente:
  // uma falha na sincronização não deve ser apresentada como falha de login.
  let usuario;
  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password: senha });
    if (error) throw error;
    usuario = data.user;
    if (!usuario) throw new Error('O servidor não retornou os dados do usuário.');
  } catch (erro) {
    console.error('Erro na autenticação:', erro);
    mensagem('loginMsg', `Não foi possível entrar: ${erro.message || 'Falha de autenticação.'}`, true);
    if (botao) { botao.disabled = false; botao.textContent = 'Entrar'; }
    return;
  }

  usuarioAtual = usuario;
  mostrarAplicacao();
  mensagem('loginMsg', '');
  mensagem('formMsg', '');
  try {
    await carregarEstruturas();
    await atualizarPainelSincronizacao();
  } catch (erro) {
    console.error('Erro após o login:', erro);
    mensagem('loginMsg', `Login realizado. Falha ao carregar os dados: ${erro.message}`, true);
  } finally {
    if (botao) { botao.disabled = false; botao.textContent = 'Entrar'; }
  }
}

async function sair() {
  const conectado = await verificarConexaoServidor(true);
  if (!conectado) {
    alert('Sem conexão com o servidor. Conecte-se à internet para encerrar a sessão.');
    return;
  }
  const { error } = await supabase.auth.signOut();
  if (error) { alert(error.message); return; }
  usuarioAtual = null;
  estruturaAtual = null;
  estruturaEditando = null;
  mostrarLogin();
}

async function carregarEstruturas() {
  const area = $('records');
  if (area) area.textContent = 'Carregando estruturas...';

  const conectado = await verificarConexaoServidor(true);
  if (conectado) {
    const { data, error } = await supabase.from('estruturas').select(`
      id, numero, tipo, latitude, longitude, linha_id, created_at,      linhas_transmissao ( nome, tensao_kv )
    `).order('numero');

    if (!error) {
      estruturas = ordenarEstruturas(data || []);
      await salvarEstruturasLocais(estruturas);
      renderizarEstruturas();
      return;
    }
    console.error('Erro ao consultar estruturas:', error);
    mensagem('formMsg', `Falha ao consultar estruturas: ${error.message}`, true);
  }

  estruturas = ordenarEstruturas(await buscarEstruturasLocais());
  renderizarEstruturas();
  if (area && estruturas.length) {
    const aviso = document.createElement('p');
    aviso.className = 'muted-dark';
    aviso.textContent = 'Modo offline: exibindo estruturas salvas neste aparelho.';
    area.prepend(aviso);
  } else if (area && !estruturas.length) {
    area.textContent = 'Nenhuma estrutura disponível neste aparelho.';
  }
}

function renderizarEstruturas() {
  const area = $('records');
  if (!area) return;
  area.replaceChildren();
  if (!estruturas.length) {
    area.textContent = 'Nenhuma estrutura cadastrada.';
    return;
  }

  for (const estrutura of estruturas) {
    const card = document.createElement('article');
    card.className = 'record';
    const titulo = document.createElement('h3');
    titulo.textContent = `Estrutura ${estrutura.numero}`;
    const linha = document.createElement('p');
    linha.textContent = estrutura.linhas_transmissao?.nome || 'Linha não identificada';
    const tipo = document.createElement('p');
    tipo.textContent = estrutura.tipo || '';
    const abrir = document.createElement('button');
    abrir.type = 'button';
    abrir.textContent = 'Abrir ficha da estrutura';
    abrir.addEventListener('click', () => abrirFicha(estrutura));
    card.append(titulo, linha, tipo, abrir);

    if (administrador()) {
      const editar = document.createElement('button');
      editar.type = 'button';
      editar.className = 'secondary';
      editar.textContent = 'Editar estrutura';
      editar.addEventListener('click', () => iniciarEdicaoEstrutura(estrutura));
      card.appendChild(editar);
    }
    area.appendChild(card);
  }
}

function abrirFicha(estrutura) {
  estruturaAtual = estrutura;
  $('app').hidden = true;
  $('detailPanel').hidden = false;
  $('detailInfo').replaceChildren();

  const dados = [
    `Estrutura: ${estrutura.numero}`,
    `Linha: ${estrutura.linhas_transmissao?.nome || 'Não identificada'}`,
    `Tensão: ${estrutura.linhas_transmissao?.tensao_kv ? `${estrutura.linhas_transmissao.tensao_kv} kV` : 'Não informada'}`,
    `Tipo: ${estrutura.tipo || 'Não informado'}`,
    `Latitude: ${estrutura.latitude ?? 'Não informada'}`,
    `Longitude: ${estrutura.longitude ?? 'Não informada'}`
  ];
  for (const texto of dados) {
    const p = document.createElement('p');
    p.textContent = texto;
    $('detailInfo').appendChild(p);
  }

  $('photoGallery')?.replaceChildren();
  if ($('inspectionHistory')) $('inspectionHistory').textContent = '';
  if (administrador()) {
    carregarFotografias();
    carregarInspecoes();
  }
}

function voltarLista() {
  $('detailPanel').hidden = true;
  $('app').hidden = false;
  estruturaAtual = null;
  inspecaoEditando = null;
  limparFormularioInspecao();
}

function abrirMapa() {
  if (!estruturaAtual) return;
  const lat = Number(estruturaAtual.latitude);
  const lon = Number(estruturaAtual.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    alert('Coordenadas inválidas.');
    return;
  }
  window.open(`https://www.google.com/maps?q=${lat},${lon}`, '_blank', 'noopener');
}

function configurarCadastroLinhas() {
  const campoLinha = $('linha');
  if (!campoLinha) return;

  let caixa = $('lineAdminBox');
  if (!caixa) {
    caixa = document.createElement('div');
    caixa.id = 'lineAdminBox';
    caixa.className = 'line-admin-box';

    const titulo = document.createElement('h3');
    titulo.textContent = 'Cadastrar nova linha de transmissão';
    const labelNome = document.createElement('label');
    labelNome.textContent = 'Nome da linha';
    const nome = document.createElement('input');
    nome.id = 'novaLinhaNome';
    nome.placeholder = 'Ex.: LT 230 kV LV3–SM3 C1';
    const labelTensao = document.createElement('label');
    labelTensao.textContent = 'Tensão nominal (kV)';
    const tensao = document.createElement('input');
    tensao.id = 'novaLinhaTensao';
    tensao.type = 'number';
    tensao.min = '1';
    tensao.step = 'any';
    tensao.placeholder = 'Ex.: 230';
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.textContent = 'Cadastrar linha';
    botao.addEventListener('click', cadastrarLinha);
    const retorno = document.createElement('p');
    retorno.id = 'novaLinhaMsg';
    retorno.className = 'msg';
    caixa.append(titulo, labelNome, nome, labelTensao, tensao, botao, retorno);
    campoLinha.parentElement?.appendChild(caixa);
  }
  caixa.hidden = !administrador();
}

async function cadastrarLinha() {
  const nome = $('novaLinhaNome')?.value.trim();
  const tensao = Number($('novaLinhaTensao')?.value);
  if (!nome || !Number.isFinite(tensao) || tensao <= 0) {
    mensagem('novaLinhaMsg', 'Informe o nome e a tensão nominal da linha.', true);
    return;
  }
  if (!administrador()) {
    mensagem('novaLinhaMsg', 'Somente o administrador pode cadastrar linhas.', true);
    return;
  }
  if (!(await verificarConexaoServidor(true))) {
    mensagem('novaLinhaMsg', 'Sem conexão com o servidor Supabase.', true);
    return;
  }

  const { data: existente, error: erroBusca } = await supabase
    .from('linhas_transmissao').select('id,nome').eq('nome', nome).maybeSingle();
  if (erroBusca) {
    mensagem('novaLinhaMsg', erroBusca.message, true);
    return;
  }
  if (existente) {
    $('linha').value = existente.nome;
    mensagem('novaLinhaMsg', 'Esta linha já está cadastrada.');
    return;
  }

  const { data, error } = await supabase.from('linhas_transmissao')
    .insert({ nome, tensao_kv: tensao }).select('id,nome,tensao_kv').single();
  if (error) {
    mensagem('novaLinhaMsg', error.message, true);
    return;
  }
  $('linha').value = data.nome;
  $('novaLinhaNome').value = '';
  $('novaLinhaTensao').value = '';
  mensagem('novaLinhaMsg', 'Linha cadastrada com sucesso.');
}

function limparFormularioEstrutura() {
  $('towerForm')?.reset();
  estruturaEditando = null;
  if ($('towerFormTitle')) $('towerFormTitle').textContent = 'Cadastrar estrutura';
  if ($('saveTowerBtn')) $('saveTowerBtn').textContent = 'Salvar estrutura';
  if ($('cancelTowerEditBtn')) $('cancelTowerEditBtn').hidden = true;
}

async function iniciarEdicaoEstrutura(estrutura) {
  if (!administrador()) return;
  if (!(await verificarConexaoServidor(true))) {
    alert('É necessário estar conectado ao servidor para editar estruturas.');
    return;
  }
  estruturaEditando = estrutura;
  $('towerFormTitle').textContent = `Editar estrutura ${estrutura.numero}`;
  $('numero').value = estrutura.numero ?? '';
  $('linha').value = estrutura.linhas_transmissao?.nome || '';
  $('tipo').value = estrutura.tipo || '';
  $('lat').value = estrutura.latitude ?? '';
  $('lon').value = estrutura.longitude ?? '';
  $('saveTowerBtn').textContent = 'Salvar alterações';
  $('cancelTowerEditBtn').hidden = false;
  $('detailPanel').hidden = true;
  $('app').hidden = false;
  $('towerForm').scrollIntoView({ behavior: 'smooth' });
}

async function salvarEstrutura(evento) {
  evento.preventDefault();
  if (!administrador()) {
    mensagem('formMsg', 'Somente o administrador pode cadastrar ou editar estruturas.', true);
    return;
  }

  const numero = $('numero').value.trim();
  const nomeLinha = $('linha').value.trim();
  const tipo = $('tipo').value;
  const latitude = Number($('lat').value);
  const longitude = Number($('lon').value);

  if (!numero || !nomeLinha || !tipo || $('lat').value === '' || $('lon').value === '') {
    mensagem('formMsg', 'Preencha número, linha, tipo, latitude e longitude.', true);
    return;
  }
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    mensagem('formMsg', 'Coordenadas inválidas. Confira latitude e longitude.', true);
    return;
  }
  if (!(await verificarConexaoServidor(true))) {
    mensagem('formMsg', 'Sem conexão com o servidor. Não é possível salvar estruturas offline.', true);
    return;
  }

  const { data: linha, error: erroLinha } = await supabase.from('linhas_transmissao')
    .select('id').eq('nome', nomeLinha).maybeSingle();
  if (erroLinha) { mensagem('formMsg', erroLinha.message, true); return; }
  if (!linha) {
    mensagem('formMsg', 'Linha não cadastrada. Cadastre a linha antes de salvar a estrutura.', true);
    return;
  }

  const registro = { numero, tipo, latitude, longitude, linha_id: linha.id };      caminho_arquivo: caminho
    });
    if (erroRegistro) return erroRegistro.message;
  }
  return null;
}

async function sincronizarPendentes() {
  if (!(await verificarConexaoServidor(true))) {
    return { erro: 'Servidor indisponível.' };
  }

  let pendentes;
  try {
    pendentes = await buscarPendentes();
  } catch (erro) {
    return { erro: erro.message };
  }

  for (const item of pendentes) {
    try {
      const { data: inspecao, error: erroInspecao } = await supabase
        .from('inspecoes').insert(item.registro).select('id').single();
      if (erroInspecao) throw erroInspecao;

      const inspecaoId = inspecao.id;
      for (const categoria of item.itens || []) {
        const { error: erroItem } = await supabase.from('itens_inspecao')
          .insert({ inspecao_id: inspecaoId, ...categoria });
        if (erroItem) throw erroItem;
      }

      for (const foto of item.fotos || []) {
        const nomeSeguro = String(foto.arquivo.name || 'fotografia')
          .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_');
        const categoriaSegura = String(foto.categoria || 'Outros')
          .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-zA-Z0-9_-]/g, '_');
        const caminho = `inspecoes/${inspecaoId}/${categoriaSegura}/${Date.now()}-${crypto.randomUUID()}-${nomeSeguro}`;
        const { error: erroUpload } = await supabase.storage.from(BUCKET)
          .upload(caminho, foto.arquivo);
        if (erroUpload) throw erroUpload;

        const { error: erroFoto } = await supabase.from('fotos_inspecoes').insert({
          inspecao_id: inspecaoId,
          categoria: foto.categoria,
          nome_arquivo: foto.arquivo.name,
          caminho_arquivo: caminho
        });
        if (erroFoto) throw erroFoto;
      }

      await excluirPendente(item.localId);
    } catch (erro) {
      console.error('Erro ao sincronizar inspeção:', erro);
      return { erro: `Registro ${item.localId}: ${erro.message}` };
    }
  }

  return { erro: null };
}

async function atualizarPainelSincronizacao() {
  const painel = $('syncPanel');
  if (!painel) return;

  let pendentes = [];
  try {
    pendentes = await buscarPendentes();
  } catch (erro) {
    mensagem('syncMsg', `Erro ao consultar fila local: ${erro.message}`, true);
    return;
  }

  const conectado = await verificarConexaoServidor();
  const status = $('syncStatus');
  const quantidade = $('syncCount');
  const ultima = $('syncLast');

  if (status) status.textContent = conectado ? 'Servidor conectado' : 'Sem conexão com o servidor';
  if (quantidade) quantidade.textContent = `${pendentes.length} itens pendentes`;

  const ultimaSincronizacao = localStorage.getItem('ultimaSincronizacao');
  if (ultima) ultima.textContent = ultimaSincronizacao
    ? `Última sincronização: ${new Date(ultimaSincronizacao).toLocaleString('pt-BR')}`
    : 'Ainda não houve sincronização.';

  mensagem('syncMsg', '');
}

async function sincronizarAgora() {
  if (!(await verificarConexaoServidor(true))) {
    mensagem('syncMsg', 'Sem conexão com o servidor.', true);
    await atualizarPainelSincronizacao();
    return;
  }

  mensagem('syncMsg', 'Sincronizando dados...');
  const resultado = await sincronizarPendentes();
  if (resultado.erro) {
    mensagem('syncMsg', `Erro na sincronização: ${resultado.erro}`, true);
  } else {
    localStorage.setItem('ultimaSincronizacao', new Date().toISOString());
    mensagem('syncMsg', 'Sincronização concluída.');
  }

  await atualizarPainelSincronizacao();
  if (estruturaAtual) await carregarInspecoes();
}

async function carregarInspecoes() {
  if (!administrador() || !estruturaAtual) return;
  if (!(await verificarConexaoServidor())) {
    mensagem('inspectionHistory', 'Histórico de inspeções disponível somente com conexão.');
    return;
  }

  const { data, error } = await supabase.from('inspecoes').select(`
    id, estrutura_id, data_inspecao, responsavel, condicao_geral,
    anomalias, servicos_executados, observacoes, created_at,
    itens_inspecao ( id, categoria, condicao, descricao, anomalia ),
    fotos_inspecoes ( id, categoria, nome_arquivo, caminho_arquivo )
  `).eq('estrutura_id', estruturaAtual.id).order('data_inspecao', { ascending: false });

  if (error) {
    mensagem('inspectionHistory', error.message, true);
    return;
  }

  const area = $('inspectionHistory');
  area.replaceChildren();
  if (!data?.length) {
    area.textContent = 'Nenhuma inspeção registrada.';
    return;
  }

  for (const inspecao of data) {
    const card = document.createElement('article');
    card.className = 'inspection-card';

    const titulo = document.createElement('h3');
    titulo.textContent = `Inspeção — ${inspecao.data_inspecao || 'Data não informada'}`;

    const responsavel = document.createElement('p');
    responsavel.textContent = `Responsável: ${inspecao.responsavel || 'Não informado'}`;

    const condicao = document.createElement('p');
    condicao.textContent = `Condição geral: ${inspecao.condicao_geral || 'Não informada'}`;

    const anomalias = document.createElement('p');
    anomalias.textContent = `Anomalias: ${inspecao.anomalias || 'Nenhuma informada'}`;

    const servicos = document.createElement('p');
    servicos.textContent = `Serviços executados: ${inspecao.servicos_executados || 'Não informado'}`;

    const observacoes = document.createElement('p');
    observacoes.textContent = `Observações: ${inspecao.observacoes || 'Nenhuma'}`;

    card.append(titulo, responsavel, condicao, anomalias, servicos, observacoes);

    for (const item of inspecao.itens_inspecao || []) {
      const bloco = document.createElement('div');
      bloco.className = 'inspection-category';
      const cabecalho = document.createElement('h4');
      cabecalho.textContent = item.categoria;
      const situacao = document.createElement('p');
      situacao.textContent = `Condição: ${item.condicao || 'Não informada'}`;
      const descricao = document.createElement('p');
      descricao.textContent = `Descrição: ${item.descricao || 'Não informada'}`;
      const anomalia = document.createElement('p');
      anomalia.textContent = `Anomalia: ${item.anomalia || 'Nenhuma'}`;
      bloco.append(cabecalho, situacao, descricao, anomalia);
      card.appendChild(bloco);
    }

    const galeria = document.createElement('div');
    galeria.className = 'inspection-photo-gallery';
    for (const foto of inspecao.fotos_inspecoes || []) {
      const { data: urlData, error: erroUrl } = await supabase.storage.from(BUCKET)
        .createSignedUrl(foto.caminho_arquivo, 3600);
      if (erroUrl) continue;
      const imagem = document.createElement('img');
      imagem.src = urlData.signedUrl;
      imagem.alt = `${foto.categoria || 'Inspeção'} — ${foto.nome_arquivo || 'Fotografia'}`;
      imagem.loading = 'lazy';
      galeria.appendChild(imagem);
    }
    if (galeria.childElementCount) card.appendChild(galeria);

    const botoes = document.createElement('div');
    botoes.className = 'inspection-actions';

    const editar = document.createElement('button');
    editar.type = 'button';
    editar.textContent = 'Editar inspeção';
    editar.addEventListener('click', () => iniciarEdicaoInspecao(inspecao));

    const excluir = document.createElement('button');
    excluir.type = 'button';
    excluir.className = 'danger';
    excluir.textContent = 'Excluir inspeção';
    excluir.addEventListener('click', () => excluirInspecao(inspecao));

    botoes.append(editar, excluir);
    card.appendChild(botoes);
    area.appendChild(card);
  }
}

async function iniciarEdicaoInspecao(inspecao) {
  if (!administrador()) return;
  inspecaoEditando = inspecao;
  $('inspectionFormTitle').textContent = 'Editar inspeção';
  $('inspectionDate').value = inspecao.data_inspecao || '';
  $('inspectionResponsible').value = inspecao.responsavel || '';
  $('inspectionCondition').value = inspecao.condicao_geral || '';
  $('inspectionAnomalies').value = inspecao.anomalias || '';
  $('inspectionServices').value = inspecao.servicos_executados || '';
  $('inspectionNotes').value = inspecao.observacoes || '';

  for (const item of inspecao.itens_inspecao || []) {
    const categoria = item.categoria;
    if ($(`condicao_${categoria}`)) $(`condicao_${categoria}`).value = item.condicao || '';
    if ($(`descricao_${categoria}`)) $(`descricao_${categoria}`).value = item.descricao || '';
    if ($(`anomalia_${categoria}`)) $(`anomalia_${categoria}`).value = item.anomalia || '';
  }

  $('saveInspectionBtn').textContent = 'Salvar alterações';
  $('cancelInspectionBtn').hidden = false;
  $('inspectionForm').scrollIntoView({ behavior: 'smooth' });
}

async function excluirInspecao(inspecao) {
  if (!administrador() || !confirm('Deseja excluir esta inspeção e suas fotografias?')) return;
  if (!(await verificarConexaoServidor(true))) {
    alert('Sem conexão com o servidor.');
    return;
  }

  for (const foto of inspecao.fotos_inspecoes || []) {
    const { error } = await supabase.storage.from(BUCKET).remove([foto.caminho_arquivo]);
    if (error) { alert(error.message); return; }
  }

  const { error } = await supabase.from('inspecoes').delete().eq('id', inspecao.id);
  if (error) { alert(error.message); return; }

  await carregarInspecoes();
}      caminho_arquivo: caminho
    });
    if (erroRegistro) return erroRegistro.message;
  }
  return null;
}

async function enviarPendente(pendente) {
  let inspecaoId = pendente.inspecaoId;
  if (!inspecaoId) {
    const { data, error } = await supabase.from('inspecoes')
      .insert(pendente.registro).select('id').single();
    if (error) throw error;
    inspecaoId = data.id;
    pendente.inspecaoId = inspecaoId;
    await salvarPendente(pendente);
  }

  for (const item of pendente.itens || []) {
    const { error } = await supabase.from('itens_inspecao')
      .upsert({ inspecao_id: inspecaoId, ...item }, { onConflict: 'inspecao_id,categoria' });
    if (error) throw error;
  }

  // Remove as fotos da fila somente depois que todos os uploads e registros terminarem.
  const fotosRestantes = pendente.fotos || [];
  for (let i = 0; i < fotosRestantes.length; i++) {
    const foto = fotosRestantes[i];
    const caminho = `inspecoes/${inspecaoId}/${Date.now()}-${crypto.randomUUID()}-${foto.arquivo.name}`;
    const { error: erroUpload } = await supabase.storage.from(BUCKET).upload(caminho, foto.arquivo);
    if (erroUpload) throw erroUpload;
    const { error: erroRegistro } = await supabase.from('fotos_inspecoes').insert({
      inspecao_id: inspecaoId,
      categoria: foto.categoria,
      nome_arquivo: foto.arquivo.name,
      caminho_arquivo: caminho
    });
    if (erroRegistro) throw erroRegistro;
    pendente.fotos = fotosRestantes.slice(i + 1);
    await salvarPendente(pendente);
  }
  await excluirPendente(pendente.localId);
}

async function sincronizarPendentes() {
  if (!(await verificarConexaoServidor(true))) return { enviadas: 0, erro: 'Sem conexão com o servidor.' };
  if (!administrador()) return { enviadas: 0, erro: 'A sincronização exige acesso de administrador.' };

  let pendentes;
  try {
    pendentes = await buscarPendentes();
  } catch (erro) {
    return { enviadas: 0, erro: erro.message };
  }

  let enviadas = 0;
  for (const pendente of pendentes) {
    try {
      await enviarPendente(pendente);
      enviadas++;
    } catch (erro) {
      return { enviadas, erro: erro.message || 'Falha ao sincronizar inspeção.' };
    }
  }
  return { enviadas, erro: null };
}

async function carregarInspecoes() {
  if (!administrador() || !estruturaAtual) return;
  const area = $('inspectionHistory');
  area.textContent = 'Carregando histórico...';

  const pendentes = await buscarPendentes().catch(() => []);
  let registros = [];
  if (await verificarConexaoServidor()) {
    const { data, error } = await supabase.from('inspecoes').select('*')
      .eq('estrutura_id', estruturaAtual.id).order('data_inspecao', { ascending: false });
    if (error) mensagem('inspectionMsg', error.message, true);
    else registros = data || [];
  }

  area.replaceChildren();
  registros.forEach(registro => criarCartaoInspecao(registro, false));
  pendentes.filter(p => p.registro?.estrutura_id === estruturaAtual.id)
    .forEach(p => criarCartaoInspecao(p.registro, true));
  if (!registros.length && !pendentes.some(p => p.registro?.estrutura_id === estruturaAtual.id)) {
    area.textContent = 'Nenhuma inspeção registrada.';
  }
}

function criarCartaoInspecao(registro, pendente) {
  const area = $('inspectionHistory');
  const card = document.createElement('article');
  card.className = 'record';
  const titulo = document.createElement('h3');
  titulo.textContent = `Inspeção — ${registro.data_inspecao || 'Sem data'}`;
  const responsavel = document.createElement('p');
  responsavel.textContent = `Responsável: ${registro.responsavel || 'Não informado'}`;
  const status = document.createElement('p');
  status.textContent = pendente ? 'Aguardando sincronização' :
    `Condição geral: ${registro.condicao_geral || 'Não informada'}`;
  card.append(titulo, responsavel, status);

  if (!pendente && registro.id) {
    const editar = document.createElement('button');
    editar.type = 'button';
    editar.className = 'secondary';
    editar.textContent = 'Editar inspeção';
    editar.addEventListener('click', () => editarInspecao(registro));
    const excluir = document.createElement('button');
    excluir.type = 'button';
    excluir.className = 'danger';
    excluir.textContent = 'Excluir inspeção';
    excluir.addEventListener('click', () => excluirInspecao(registro));
    card.append(editar, excluir);
  }
  area.appendChild(card);
}

async function editarInspecao(registro) {
  if (!(await verificarConexaoServidor(true))) {
    alert('É necessário estar conectado para editar inspeções.');
    return;
  }
  const { data: itens, error } = await supabase.from('itens_inspecao')
    .select('*').eq('inspecao_id', registro.id);
  if (error) { alert(error.message); return; }

  inspecaoEditando = registro;
  $('inspectionDate').value = registro.data_inspecao || '';
  $('inspectionResponsible').value = registro.responsavel || '';
  $('inspectionCondition').value = registro.condicao_geral || '';
  $('inspectionAnomalies').value = registro.anomalias || '';
  $('inspectionServices').value = registro.servicos_executados || '';
  $('inspectionNotes').value = registro.observacoes || '';

  for (const item of itens || []) {
    if (CATEGORIAS.includes(item.categoria)) {
      $(`condicao_${item.categoria}`).value = item.condicao || '';
      $(`descricao_${item.categoria}`).value = item.descricao || '';
      $(`anomalia_${item.categoria}`).value = item.anomalia || '';
    }
  }
  $('inspectionFormTitle').textContent = 'Editar inspeção';
  $('saveInspectionBtn').textContent = 'Salvar alterações';
  $('cancelInspectionBtn').hidden = false;
  $('inspectionForm').scrollIntoView({ behavior: 'smooth' });
}

async function excluirInspecao(registro) {
  if (!confirm('Deseja excluir esta inspeção e seus registros relacionados?')) return;
  if (!(await verificarConexaoServidor(true))) { alert('Sem conexão com o servidor.'); return; }

  const { data: fotos, error: erroBusca } = await supabase.from('fotos_inspecoes')
    .select('id,caminho_arquivo').eq('inspecao_id', registro.id);
  if (erroBusca) { alert(erroBusca.message); return; }

  if (fotos?.length) {
    const { error: erroStorage } = await supabase.storage.from(BUCKET)
      .remove(fotos.map(f => f.caminho_arquivo));
    if (erroStorage) { alert(erroStorage.message); return; }
  }
  const { error: erroFotos } = await supabase.from('fotos_inspecoes').delete().eq('inspecao_id', registro.id);
  if (erroFotos) { alert(erroFotos.message); return; }
  const { error: erroItens } = await supabase.from('itens_inspecao').delete().eq('inspecao_id', registro.id);
  if (erroItens) { alert(erroItens.message); return; }
  const { error } = await supabase.from('inspecoes').delete().eq('id', registro.id);
  if (error) { alert(error.message); return; }
  await carregarInspecoes();
}

function criarPainelSincronizacao() {
  if (!$('app') || $('syncPanel')) return;
  const painel = document.createElement('section');
  painel.id = 'syncPanel';
  painel.className = 'panel';
  const titulo = document.createElement('h2');
  titulo.textContent = 'Sincronização';
  const texto = document.createElement('p');
  texto.id = 'syncStatus';
  texto.textContent = 'Verificando registros pendentes...';
  const botao = document.createElement('button');
  botao.type = 'button';
  botao.id = 'syncBtn';
  botao.textContent = 'Sincronizar agora';
  botao.addEventListener('click', sincronizarAgora);
  painel.append(titulo, texto, botao);
  $('app').appendChild(painel);
}

async function atualizarPainelSincronizacao() {
  if (!$('syncStatus')) return;
  const pendentes = await buscarPendentes().catch(() => []);
  $('syncStatus').textContent = pendentes.length
    ? `${pendentes.length} inspeção(ões) aguardando sincronização.`
    : 'Nenhuma inspeção pendente.';
}

async function sincronizarAgora() {
  mensagem('syncStatus', 'Sincronizando...');
  const resultado = await sincronizarPendentes();
  if (resultado.erro) {
    mensagem('syncStatus', `Sincronizadas: ${resultado.enviadas}. Erro: ${resultado.erro}`, true);
  } else {
    mensagem('syncStatus', `${resultado.enviadas} inspeção(ões) sincronizada(s).`);
  }
  await atualizarPainelSincronizacao();
  if (estruturaAtual) await carregarInspecoes();
}



/* MENU SUPERIOR DO APLICATIVO */
function instalarEstilosMenu() {
  if ($('menuAppStyles')) return;
  const estilo = document.createElement('style');
  estilo.id = 'menuAppStyles';
  estilo.textContent = `
    #menuAppArea{position:fixed;top:10px;right:12px;z-index:10000;font-family:inherit}
    #menuAppBotao{width:42px;height:42px;border:1px solid #cbd5e1;border-radius:12px;background:#fff;color:#172033;font-size:27px;line-height:1;cursor:pointer;box-shadow:0 2px 8px #0002}
    #menuAppLista{position:absolute;right:0;top:48px;width:min(270px,calc(100vw - 28px));padding:7px;background:#fff;color:#172033;border:1px solid #dbe2ea;border-radius:14px;box-shadow:0 10px 30px #0003}
    #menuAppLista[hidden]{display:none}
    .menuAppItem{display:flex;align-items:center;gap:12px;width:100%;padding:13px 12px;border:0;border-radius:9px;background:transparent;color:inherit;text-align:left;font:inherit;font-size:15px;cursor:pointer}
    .menuAppItem:active,.menuAppItem:hover{background:#eef2f7}
    .menuAppIcone{width:22px;text-align:center;font-size:18px}
    #menuAppFundo{position:fixed;inset:0;z-index:10001;background:#0008;display:flex;align-items:center;justify-content:center;padding:18px}
    #menuAppFundo[hidden]{display:none}
    #menuAppDialogo{width:min(420px,100%);max-height:85vh;overflow:auto;background:#fff;color:#172033;border-radius:16px;padding:20px;box-shadow:0 15px 45px #0004}
    #menuAppDialogo h2{margin:0 0 16px;font-size:20px}
    #menuAppDialogo p{overflow-wrap:anywhere}
    .menuAppAcao{width:100%;padding:12px;margin-top:10px;border:1px solid #cbd5e1;border-radius:10px;background:#f8fafc;color:#172033;font:inherit;cursor:pointer}
    .menuAppFechar{background:#172033;color:#fff;border-color:#172033}
    body.tema-escuro{background:#111827!important;color:#e5e7eb!important}
    body.tema-escuro #app,body.tema-escuro #detailPanel,body.tema-escuro .panel,body.tema-escuro .record,body.tema-escuro form{background:#1f2937!important;color:#e5e7eb!important}
    body.tema-escuro input,body.tema-escuro select,body.tema-escuro textarea{background:#111827!important;color:#f9fafb!important;border-color:#4b5563!important}
    body.tema-escuro #menuAppBotao{background:#1f2937;color:#fff;border-color:#4b5563}
    body.tema-escuro #menuAppLista,body.tema-escuro #menuAppDialogo{background:#1f2937;color:#f9fafb;border-color:#4b5563}
    body.tema-escuro .menuAppItem:hover{background:#374151}
    body.tema-escuro .menuAppAcao{background:#374151;color:#fff;border-color:#6b7280}
  `;
  document.head.appendChild(estilo);
}

function abrirJanelaMenu(titulo, conteudo) {
  let fundo = $('menuAppFundo');
  if (!fundo) {
    fundo = document.createElement('div');
    fundo.id = 'menuAppFundo';
    fundo.hidden = true;
    fundo.innerHTML = '<section id="menuAppDialogo" role="dialog" aria-modal="true" aria-labelledby="menuAppTitulo"><h2 id="menuAppTitulo"></h2><div id="menuAppConteudo"></div><button type="button" class="menuAppAcao menuAppFechar" id="menuAppFechar">Fechar</button></section>';
