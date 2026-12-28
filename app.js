import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY
} from './config.js';
import * as offlineDB from './offline-db.js';import { mostrarAnomalias, iniciarAnomalias } from './anomalias.js';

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

const BUCKET = 'fotos-estruturas';iniciarAnomalias(supabase);
const VERSAO_APP = '2.1.0';
const CHAVE_ULTIMA_SINCRONIZACAO = 'transmissao-ultima-sincronizacao';
const CHAVE_TEMA = 'transmissao-tema';

const $ = id => document.getElementById(id);

const CATEGORIAS = [
  'Acesso',
  'Fundação',
  'Aterramento',
  'Estrutura',
  'Vão',
  'Cadeias de isoladores',
  'Cabo condutor',
  'Acessórios',
  'Cabo para-raios'
];

// nomes de pasta sem acentos, aceitos pelo Storage
function semAcentos(texto) {
  return String(texto).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function pastaEstrutura(id, numero) {
  const estrutura = estruturas.find(e => String(e.id) === String(id));
  const nome = numero ?? estrutura?.numero ?? id;

  return `Estrutura ${semAcentos(nome).replace(/[\/\\]/g, '-')}`;
}

function pastaCategoria(id, categoria, numero) {
  return `${pastaEstrutura(id, numero)}/${semAcentos(categoria).toUpperCase()}`;
}

let usuarioAtual = null;
let estruturaAtual = null;
let estruturaEditando = null;
let inspecaoEditando = null;
let estruturas = [];
let telaAnterior = 'records';

let servidorDisponivelCache = false;
let ultimaVerificacaoServidor = 0;
let verificandoServidor = null;

const DB_FILA = 'transmissao-energia-fila';
const STORE_FILA = 'pendentes';

/* =====================================================
   UTILITÁRIOS
===================================================== */

function administrador() {
  return usuarioAtual?.app_metadata?.role === 'admin';
}

function nomeUsuario() {
  const metadata = usuarioAtual?.user_metadata || {};

  return (
    metadata.full_name ||
    metadata.name ||
    metadata.nome ||
    metadata.nome_completo ||
    metadata.user_name ||
    usuarioAtual?.email?.split('@')[0] ||
    'Usuário'
  );
}

function formatarDataHora(valor) {
  if (!valor) return 'Ainda não realizada';

  const data = new Date(valor);

  if (Number.isNaN(data.getTime())) {
    return 'Data indisponível';
  }

  return data.toLocaleString('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'medium'
  });
}

function registrarSincronizacao() {
  const agora = new Date().toISOString();

  try {
    localStorage.setItem(
      CHAVE_ULTIMA_SINCRONIZACAO,
      agora
    );
  } catch (erro) {
    console.warn('Não foi possível registrar a sincronização:', erro);
  }

  atualizarDataUltimaSincronizacao();

  return agora;
}

function obterUltimaSincronizacao() {
  try {
    return localStorage.getItem(CHAVE_ULTIMA_SINCRONIZACAO);
  } catch {
    return null;
  }
}

function mensagem(id, texto, erro = false) {
  const el = $(id);
  if (!el) return;

  el.textContent = texto || '';
  el.classList.toggle('error', Boolean(erro));
}

function ordenarEstruturas(lista) {
  return [...lista].sort((a, b) =>
    String(a.numero).localeCompare(
      String(b.numero),
      'pt-BR',
      { numeric: true }
    )
  );
}

function escaparHTML(valor) {
  return String(valor).replace(/[&<>"']/g, caractere => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[caractere]);
}

function criarElemento(tag, texto, classe) {
  const el = document.createElement(tag);

  if (texto !== undefined) {
    el.textContent = texto;
  }

  if (classe) {
    el.className = classe;
  }

  return el;
}

/* =====================================================
   CONEXÃO
===================================================== */

async function verificarConexaoServidor(forcar = false) {
  if (!navigator.onLine) {
    servidorDisponivelCache = false;
    atualizarEstadoConexao();
    return false;
  }

  const agora = Date.now();

  if (!forcar && agora - ultimaVerificacaoServidor < 5000) {
    return servidorDisponivelCache;
  }

  if (verificandoServidor) return verificandoServidor;

  verificandoServidor = (async () => {
    const controlador = new AbortController();

    const limite = setTimeout(
      () => controlador.abort(),
      10000
    );

    try {
      const resposta = await fetch(
        `${SUPABASE_URL}/auth/v1/health?t=${Date.now()}`,
        {
          method: 'GET',
          headers: {
            apikey: SUPABASE_PUBLISHABLE_KEY
          },
          cache: 'no-store',
          signal: controlador.signal
        }
      );

      servidorDisponivelCache = resposta.ok;

    } catch (erro) {
      console.warn('Falha ao verificar conexão com Supabase:', erro);
      servidorDisponivelCache = false;

    } finally {
      clearTimeout(limite);
      ultimaVerificacaoServidor = Date.now();
      verificandoServidor = null;

      atualizarEstadoConexao();
      atualizarInformacoesConfiguracoes();
      atualizarPerfil();
    }

    return servidorDisponivelCache;
  })();

  return verificandoServidor;
}

function atualizarEstadoConexao() {
  const el = $('connectionStatus');

  if (el) {
    el.textContent = servidorDisponivelCache
      ? 'CONECTADO'
      : 'MODO OFFLINE';

    el.classList.toggle(
      'is-offline',
      !servidorDisponivelCache
    );
  }

  const texto = servidorDisponivelCache
    ? 'Conectado ao servidor'
    : 'Sem conexão com o servidor';

  const status = $('settingsConnection');

  if (status) {
    status.textContent = texto;
  }

  const perfilStatus = $('profileConnection');

  if (perfilStatus) {
    perfilStatus.textContent = usuarioAtual
      ? 'Conectado à conta'
      : 'Não conectado';
  }

  const syncStatus = $('syncConnectionStatus');

  if (syncStatus) {
    syncStatus.textContent = texto;
  }
}

/* =====================================================
   BANCO LOCAL E FILA OFFLINE
===================================================== */

function abrirBancoFila() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(
        new Error('Armazenamento local não disponível neste navegador.')
      );
      return;
    }

    const request = indexedDB.open(DB_FILA, 1);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE_FILA)) {
        db.createObjectStore(STORE_FILA, {
          keyPath: 'localId'
        });
      }
    };

    request.onsuccess = () => resolve(request.result);

    request.onerror = () => reject(
      request.error ||
      new Error('Não foi possível abrir a fila local.')
    );
  });
}

async function salvarPendente(registro) {
  const db = await abrirBancoFila();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILA, 'readwrite');

    tx.objectStore(STORE_FILA).put(registro);

    tx.oncomplete = () => {
      db.close();
      resolve(true);
    };

    tx.onerror = () => {
      const erro = tx.error;
      db.close();
      reject(erro);
    };

    tx.onabort = () => {
      const erro = tx.error;
      db.close();
      reject(erro);
    };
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

    tx.oncomplete = () => {
      db.close();
      resolve(true);
    };

    tx.onerror = () => {
      const erro = tx.error;
      db.close();
      reject(erro);
    };
  });
}

async function buscarEstruturasLocais() {
  try {
    if (offlineDB.buscarEstruturasOffline) {
      return await offlineDB.buscarEstruturasOffline();
    }

    return await offlineDB.buscarTodosOffline('estruturas');

  } catch (erro) {
    console.warn('Erro ao buscar estruturas locais:', erro);
    return [];
  }
}

async function salvarEstruturasLocais(lista) {
  try {
    if (offlineDB.salvarEstruturasOffline) {
      return await offlineDB.salvarEstruturasOffline(lista);
    }

    for (const item of lista) {
      await offlineDB.salvarOffline('estruturas', item);
    }

  } catch (erro) {
    console.warn('Erro ao salvar estruturas localmente:', erro);
  }
}

/* =====================================================
   NAVEGAÇÃO E MENU
===================================================== */

function fecharMenu() {
  const menu = $('mainMenu');
  const botao = $('menuBtn');

  if (menu) menu.hidden = true;

  if (botao) {
    botao.setAttribute('aria-expanded', 'false');
  }
}

function alternarMenu() {
  const menu = $('mainMenu');
  const botao = $('menuBtn');

  if (!menu) return;

  menu.hidden = !menu.hidden;

  if (botao) {
    botao.setAttribute(
      'aria-expanded',
      String(!menu.hidden)
    );
  }
}

function adicionarOpcaoMenuPerfil() {
  const menu = $('mainMenu');

  if (!menu || $('profileBtn')) return;

  const botao = document.createElement('button');

  botao.type = 'button';
  botao.id = 'profileBtn';

  const icone = criarElemento('span', '👤');
  const texto = document.createTextNode('Meu perfil');

  botao.append(icone, texto);

  botao.addEventListener('click', mostrarPerfil);

  menu.appendChild(botao);
}

function ocultarTelasInternas() {
  [
    'towerFormPanel',
    'recordsPanel',
    'settingsPanel',
    'syncPanel',
    'profilePanel'
  ].forEach(id => {
    if ($(id)) $(id).hidden = true;
  });
}

function mostrarTelaPrincipal() {
  $('app').hidden = false;
  $('detailPanel').hidden = true;

  ocultarTelasInternas();

  $('towerFormPanel').hidden = false;

  estruturaAtual = null;
}

function mostrarEstruturasCadastradas() {
  fecharMenu();

  if (!usuarioAtual) return;

  $('detailPanel').hidden = true;
  $('app').hidden = false;

  ocultarTelasInternas();

  $('recordsPanel').hidden = false;

  estruturaAtual = null;

  carregarEstruturas();

  $('recordsPanel').scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  });
}

function mostrarSincronizacao() {
  fecharMenu();

  if (!usuarioAtual) return;

  $('detailPanel').hidden = true;
  $('app').hidden = false;

  ocultarTelasInternas();

  criarPainelSincronizacao();

  $('syncPanel').hidden = false;

  atualizarPainelSincronizacao();

  $('syncPanel').scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  });
}

function mostrarConfiguracoes() {
  fecharMenu();

  if (!usuarioAtual) return;

  $('detailPanel').hidden = true;
  $('app').hidden = false;

  ocultarTelasInternas();

  criarPainelConfiguracoes();

  $('settingsPanel').hidden = false;

  atualizarInformacoesConfiguracoes();

  $('settingsPanel').scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  });
}

function mostrarPerfil() {
  fecharMenu();

  if (!usuarioAtual) return;

  $('detailPanel').hidden = true;
  $('app').hidden = false;

  ocultarTelasInternas();

  criarPainelPerfil();

  $('profilePanel').hidden = false;

  atualizarPerfil();

  $('profilePanel').scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  });
}

function voltarParaCadastro() {
  fecharMenu();

  $('detailPanel').hidden = true;
  $('app').hidden = false;

  ocultarTelasInternas();

  $('towerFormPanel').hidden = false;

  estruturaAtual = null;
}

function mostrarLogin() {
  fecharMenu();

  $('login').hidden = false;
  $('app').hidden = true;
  $('detailPanel').hidden = true;

  if ($('session')) {
    $('session').textContent = 'Não conectado';
  }
}

function mostrarAplicacao() {
  $('login').hidden = true;
  $('app').hidden = false;
  $('detailPanel').hidden = true;

  mostrarTelaPrincipal();

  if ($('session')) {
    $('session').textContent = administrador()
      ? 'Administrador conectado'
      : 'Usuário conectado';
  }

  adicionarOpcaoMenuPerfil();
  configurarPermissoes();
  atualizarPerfil();
}

function configurarMenu() {
  $('menuBtn')?.addEventListener('click', alternarMenu);

  $('viewRecordsBtn')?.addEventListener(
    'click',
    mostrarEstruturasCadastradas
  );

  $('refreshBtn')?.addEventListener(
    'click',
    mostrarSincronizacao
  );

  $('settingsBtn')?.addEventListener(
    'click',
    mostrarConfiguracoes
  );

  $('backRecordsBtn')?.addEventListener(
    'click',
    voltarParaCadastro
  );

  $('backSettingsBtn')?.addEventListener(
    'click',
    voltarParaCadastro
  );

  document.addEventListener('click', evento => {
    const menu = $('mainMenu');
    const botao = $('menuBtn');

    if (!menu || !botao) return;

    if (
      !menu.contains(evento.target) &&
      !botao.contains(evento.target)
    ) {
      fecharMenu();
    }
  });

  document.addEventListener('keydown', evento => {
    if (evento.key === 'Escape') fecharMenu();
  });
}

/* =====================================================
   PERMISSÕES
===================================================== */

function configurarPermissoes() {
  const admin = administrador();

  if ($('photoAdmin')) {
    $('photoAdmin').hidden = !admin;
  }

  if ($('inspectionAdmin')) {
    $('inspectionAdmin').hidden = !admin;
  }

  if ($('photoAccessMsg')) {
    mensagem(
      'photoAccessMsg',
      admin
        ? 'Você pode cadastrar e excluir fotografias.'
        : 'Acesso às fotografias restrito ao administrador.'
    );
  }

  configurarCadastroLinhas();
  atualizarEstadoConexao();
}

/* =====================================================
   AUTENTICAÇÃO
===================================================== */

async function entrar() {
  const email = $('email')?.value.trim();
  const senha = $('password')?.value;

  if (!email || !senha) {
    mensagem('loginMsg', 'Informe o e-mail e a senha.', true);
    return;
  }

  const botao = $('loginBtn');

  if (botao) {
    botao.disabled = true;
    botao.textContent = 'Entrando...';
  }

  try {
    const { data, error } =
      await supabase.auth.signInWithPassword({
        email,
        password: senha
      });

    if (error) throw error;

    if (!data.user) {
      throw new Error('O servidor não retornou os dados do usuário.');
    }

    usuarioAtual = data.user;

    mostrarAplicacao();

    mensagem('loginMsg', '');
    mensagem('formMsg', '');

    await verificarConexaoServidor(true);
    await carregarEstruturas();
    await atualizarPainelSincronizacao();

  } catch (erro) {
    console.error('Erro na autenticação:', erro);

    mensagem(
      'loginMsg',
      `Não foi possível entrar: ${erro.message}`,
      true
    );

  } finally {
    if (botao) {
      botao.disabled = false;
      botao.textContent = 'Entrar';
    }
  }
}

async function sair() {
  const conectado = await verificarConexaoServidor(true);

  if (!conectado) {
    alert(
      'Sem conexão com o servidor. Conecte-se à internet para encerrar a sessão.'
    );
    return;
  }

  const { error } = await supabase.auth.signOut();

  if (error) {
    alert(error.message);
    return;
  }

  usuarioAtual = null;
  estruturaAtual = null;
  estruturaEditando = null;
  inspecaoEditando = null;

  mostrarLogin();
}

/* =====================================================
   ESTRUTURAS
===================================================== */

async function carregarEstruturas() {
  const area = $('records');

  if (area) {
    area.textContent = 'Carregando estruturas...';
  }

  const conectado = await verificarConexaoServidor(true);

  if (conectado) {
    const { data, error } = await supabase
      .from('estruturas')
      .select(`
        id,
        numero,
        tipo,
        latitude,
        longitude,
        linha_id,
        created_at,
        linhas_transmissao (
          nome,
          tensao_kv
        )
      `)
      .order('numero');

    if (!error) {
      estruturas = ordenarEstruturas(data || []);

      await salvarEstruturasLocais(estruturas);

      renderizarEstruturas();

      atualizarInformacoesConfiguracoes();

      return;
    }

    console.error('Erro ao consultar estruturas:', error);

    mensagem(
      'formMsg',
      `Falha ao consultar estruturas: ${error.message}`,
      true
    );
  }

  estruturas = ordenarEstruturas(
    await buscarEstruturasLocais()
  );

  renderizarEstruturas();

  if (area && estruturas.length) {
    const aviso = document.createElement('p');

    aviso.className = 'muted-dark';
    aviso.textContent =
      'Modo offline: exibindo estruturas salvas neste aparelho.';

    area.prepend(aviso);

  } else if (area && !estruturas.length) {
    area.textContent =
      'Nenhuma estrutura disponível neste aparelho.';
  }

  atualizarInformacoesConfiguracoes();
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

    const titulo = criarElemento(
      'h3',
      `Estrutura ${estrutura.numero}`
    );

    const linha = criarElemento(
      'p',
      estrutura.linhas_transmissao?.nome ||
      'Linha não identificada'
    );

    const tipo = criarElemento(
      'p',
      estrutura.tipo || ''
    );

    const abrir = criarElemento(
      'button',
      'Abrir ficha da estrutura'
    );

    abrir.type = 'button';

    abrir.addEventListener('click', () => {
      abrirFicha(estrutura);
    });

    card.append(titulo, linha, tipo, abrir);

    if (administrador()) {
      const editar = criarElemento(
        'button',
        'Editar estrutura',
        'secondary'
      );

      editar.type = 'button';

      editar.addEventListener('click', () => {
        iniciarEdicaoEstrutura(estrutura);
      });

      card.appendChild(editar);
    }

    area.appendChild(card);
  }
}

function abrirFicha(estrutura) {
  estruturaAtual = estrutura;

  telaAnterior = $('recordsPanel')?.hidden
    ? 'cadastro'
    : 'records';

  $('app').hidden = true;
  $('detailPanel').hidden = false;

  $('detailInfo').replaceChildren();

  const dados = [
    `Estrutura: ${estrutura.numero}`,
    `Linha: ${estrutura.linhas_transmissao?.nome || 'Não identificada'}`,
    `Tensão: ${
      estrutura.linhas_transmissao?.tensao_kv
        ? `${estrutura.linhas_transmissao.tensao_kv} kV`
        : 'Não informada'
    }`,
    `Tipo: ${estrutura.tipo || 'Não informado'}`,
    `Latitude: ${estrutura.latitude ?? 'Não informada'}`,
    `Longitude: ${estrutura.longitude ?? 'Não informada'}`
  ];

  for (const texto of dados) {
    $('detailInfo').appendChild(
      criarElemento('p', texto)
    );
  }

  $('photoGallery')?.replaceChildren();

  if ($('inspectionHistory')) {
    $('inspectionHistory').textContent = '';
  }

    if (administrador()) {
    carregarFotografias();
    carregarInspecoes();
    mostrarAnomalias(supabase, estrutura, CATEGORIAS);
  }
}

function voltarLista() {
  $('detailPanel').hidden = true;
  $('app').hidden = false;

  estruturaAtual = null;
  inspecaoEditando = null;

  limparFormularioInspecao();

  if (telaAnterior === 'records') {
    ocultarTelasInternas();
    $('recordsPanel').hidden = false;
  } else {
    mostrarTelaPrincipal();
  }
}

function abrirMapa() {
  if (!estruturaAtual) return;

  const lat = Number(estruturaAtual.latitude);
  const lon = Number(estruturaAtual.longitude);

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180
  ) {
    alert('Coordenadas inválidas.');
    return;
  }

  window.open(
    `https://www.google.com/maps?q=${lat},${lon}`,
    '_blank',
    'noopener'
  );
}

/* =====================================================
   CADASTRO DE LINHAS
===================================================== */

function configurarCadastroLinhas() {
  const campoLinha = $('linha');

  if (!campoLinha) return;

  let caixa = $('lineAdminBox');

  if (!caixa) {
    caixa = document.createElement('div');

    caixa.id = 'lineAdminBox';
    caixa.className = 'line-admin-box';

    const titulo = criarElemento(
      'h3',
      'Cadastrar nova linha de transmissão'
    );

    const labelNome = criarElemento('label', 'Nome da linha');

    const nome = document.createElement('input');
    nome.id = 'novaLinhaNome';
    nome.placeholder = 'Ex.: LT 230 kV Exemplo C1';

    const labelTensao = criarElemento(
      'label',
      'Tensão nominal (kV)'
    );

    const tensao = document.createElement('input');
    tensao.id = 'novaLinhaTensao';
    tensao.type = 'number';
    tensao.min = '1';
    tensao.step = 'any';
    tensao.placeholder = 'Ex.: 230';

    const botao = criarElemento('button', 'Cadastrar linha');
    botao.type = 'button';
    botao.addEventListener('click', cadastrarLinha);

    const retorno = criarElemento('p', '', 'msg');
    retorno.id = 'novaLinhaMsg';

    caixa.append(
      titulo,
      labelNome,
      nome,
      labelTensao,
      tensao,
      botao,
      retorno
    );

    campoLinha.parentElement?.appendChild(caixa);
  }

  caixa.hidden = !administrador();
}

async function cadastrarLinha() {
  const nome = $('novaLinhaNome')?.value.trim();
  const tensao = Number($('novaLinhaTensao')?.value);

  if (!nome || !Number.isFinite(tensao) || tensao <= 0) {
    mensagem(
      'novaLinhaMsg',
      'Informe o nome e a tensão nominal da linha.',
      true
    );
    return;
  }

  if (!administrador()) {
    mensagem(
      'novaLinhaMsg',
      'Somente o administrador pode cadastrar linhas.',
      true
    );
    return;
  }

  if (!(await verificarConexaoServidor(true))) {
    mensagem(
      'novaLinhaMsg',
      'Sem conexão com o servidor Supabase.',
      true
    );
    return;
  }

  const { data: existente, error: erroBusca } =
    await supabase
      .from('linhas_transmissao')
      .select('id,nome')
      .eq('nome', nome)
      .maybeSingle();

  if (erroBusca) {
    mensagem('novaLinhaMsg', erroBusca.message, true);
    return;
  }

  if (existente) {
    $('linha').value = existente.nome;

    mensagem(
      'novaLinhaMsg',
      'Esta linha já está cadastrada.'
    );
    return;
  }

  const { data, error } = await supabase
    .from('linhas_transmissao')
    .insert({
      nome,
      tensao_kv: tensao
    })
    .select('id,nome,tensao_kv')
    .single();

  if (error) {
    mensagem('novaLinhaMsg', error.message, true);
    return;
  }

  $('linha').value = data.nome;
  $('novaLinhaNome').value = '';
  $('novaLinhaTensao').value = '';

  mensagem(
    'novaLinhaMsg',
    'Linha cadastrada com sucesso.'
  );
}

/* =====================================================
   CADASTRAR E EDITAR ESTRUTURAS
===================================================== */

function limparFormularioEstrutura() {
  $('towerForm')?.reset();

  estruturaEditando = null;

  if ($('towerFormTitle')) {
    $('towerFormTitle').textContent = 'Cadastrar estrutura';
  }

  if ($('saveTowerBtn')) {
    $('saveTowerBtn').textContent = 'Salvar estrutura';
  }

  if ($('cancelTowerEditBtn')) {
    $('cancelTowerEditBtn').hidden = true;
  }
}

async function iniciarEdicaoEstrutura(estrutura) {
  if (!administrador()) return;

  if (!(await verificarConexaoServidor(true))) {
    alert(
      'É necessário estar conectado ao servidor para editar estruturas.'
    );
    return;
  }

  estruturaEditando = estrutura;

  $('towerFormTitle').textContent =
    `Editar estrutura ${estrutura.numero}`;

  $('numero').value = estrutura.numero ?? '';
  $('linha').value = estrutura.linhas_transmissao?.nome || '';
  $('tipo').value = estrutura.tipo || '';
  $('lat').value = estrutura.latitude ?? '';
  $('lon').value = estrutura.longitude ?? '';

  $('saveTowerBtn').textContent = 'Salvar alterações';
  $('cancelTowerEditBtn').hidden = false;

  $('detailPanel').hidden = true;
  $('app').hidden = false;

  ocultarTelasInternas();
  $('towerFormPanel').hidden = false;

  $('towerForm').scrollIntoView({
    behavior: 'smooth'
  });
}

async function salvarEstrutura(evento) {
  evento.preventDefault();

  if (!administrador()) {
    mensagem(
      'formMsg',
      'Somente o administrador pode cadastrar ou editar estruturas.',
      true
    );
    return;
  }

  const numero = $('numero').value.trim();
  const nomeLinha = $('linha').value.trim();
  const tipo = $('tipo').value;

  const latitude = Number($('lat').value);
  const longitude = Number($('lon').value);

  if (
    !numero ||
    !nomeLinha ||
    !tipo ||
    $('lat').value === '' ||
    $('lon').value === ''
  ) {
    mensagem(
      'formMsg',
      'Preencha número, linha, tipo, latitude e longitude.',
      true
    );
    return;
  }

  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    mensagem(
      'formMsg',
      'Coordenadas inválidas. Confira latitude e longitude.',
      true
    );
    return;
  }

  if (!(await verificarConexaoServidor(true))) {
    mensagem(
      'formMsg',
      'Sem conexão com o servidor. Não é possível salvar estruturas offline.',
      true
    );
    return;
  }

  const { data: linha, error: erroLinha } =
    await supabase
      .from('linhas_transmissao')
      .select('id')
      .eq('nome', nomeLinha)
      .maybeSingle();

  if (erroLinha) {
    mensagem('formMsg', erroLinha.message, true);
    return;
  }

  if (!linha) {
    mensagem(
      'formMsg',
      'Linha não cadastrada. Cadastre a linha antes de salvar a estrutura.',
      true
    );
    return;
  }

  const registro = {
    numero,
    tipo,
    latitude,
    longitude,
    linha_id: linha.id
  };

  const resultado = estruturaEditando
    ? await supabase
        .from('estruturas')
        .update(registro)
        .eq('id', estruturaEditando.id)
    : await supabase
        .from('estruturas')
        .insert(registro);

  if (resultado.error) {
    mensagem('formMsg', resultado.error.message, true);
    return;
  }

  mensagem(
    'formMsg',
    estruturaEditando
      ? 'Estrutura atualizada com sucesso.'
      : 'Estrutura cadastrada com sucesso.'
  );

  limparFormularioEstrutura();

  await carregarEstruturas();
}

/* =====================================================
   GPS
===================================================== */

function usarGPS() {
  if (!navigator.geolocation) {
    mensagem('formMsg', 'GPS não disponível neste navegador.', true);
    return;
  }

  mensagem('formMsg', 'Obtendo localização...');

  navigator.geolocation.getCurrentPosition(
    pos => {
      $('lat').value = pos.coords.latitude;
      $('lon').value = pos.coords.longitude;

      mensagem('formMsg', 'Localização obtida.');
    },
    erro => {
      mensagem(
        'formMsg',
        `Erro ao obter GPS: ${erro.message}`,
        true
      );
    },
    {
      enableHighAccuracy: true,
      timeout: 20000
    }
  );
}

/* =====================================================
   FOTOGRAFIAS
===================================================== */

async function carregarFotografias() {
  if (!administrador() || !estruturaAtual) return;

  if (!(await verificarConexaoServidor())) {
    mensagem(
      'photoMsg',
      'Fotografias precisam de conexão com o servidor.'
    );
    return;
  }

  const { data, error } = await supabase
    .from('fotos_estruturas')
    .select('*')
    .eq('estrutura_id', estruturaAtual.id)
    .order('criado_em', { ascending: false });

  if (error) {
    mensagem(
      'photoMsg',
      /failed to fetch/i.test(error.message)
        ? 'Fotografias precisam de conexão com o servidor.'
        : error.message,
      true
    );
    return;
  }

  const galeria = $('photoGallery');
  galeria.replaceChildren();

  for (const foto of data || []) {
    const { data: urlData, error: erroUrl } =
      await supabase.storage
        .from(BUCKET)
        .createSignedUrl(foto.caminho_arquivo, 3600);

    if (erroUrl) continue;

    const bloco = document.createElement('div');
    bloco.className = 'photo-item';

    const imagem = document.createElement('img');
    imagem.src = urlData.signedUrl;
    imagem.alt = foto.nome_arquivo || 'Fotografia da estrutura';
    imagem.style.display = 'block';
    imagem.style.width = '100%';
    imagem.style.maxHeight = '320px';
    imagem.style.objectFit = 'contain';
    imagem.loading = 'lazy';

    const nome = criarElemento(
      'p',
      foto.nome_arquivo || 'Fotografia'
    );

    const excluir = criarElemento(
      'button',
      'Excluir fotografia',
      'danger'
    );

    excluir.type = 'button';

    excluir.addEventListener('click', () => {
      excluirFotografia(foto);
    });

    bloco.append(imagem, nome, excluir);
    galeria.appendChild(bloco);
  }

  if (!data?.length) {
    galeria.textContent = 'Nenhuma fotografia cadastrada.';
  }
}

async function enviarFotografias() {
  if (!administrador() || !estruturaAtual) return;

  const arquivos = [...($('photoInput')?.files || [])];

  if (!arquivos.length) {
    mensagem(
      'photoMsg',
      'Selecione pelo menos uma fotografia.',
      true
    );
    return;
  }

  if (!(await verificarConexaoServidor(true))) {
    try {
      for (const arquivo of arquivos) {
        await salvarPendente({
          localId: crypto.randomUUID(),
          tipo: 'foto',
          estrutura_id: estruturaAtual.id,
          estrutura_numero: estruturaAtual.numero,
          arquivo
        });
      }
    } catch (erro) {
      mensagem('photoMsg', `Não foi possível salvar no aparelho: ${erro.message}`, true);
      return;
    }

    $('photoInput').value = '';
    mensagem(
      'photoMsg',
      'Fotografias salvas neste aparelho. Com internet, toque em Sincronizar agora no menu.'
    );
    await atualizarPainelSincronizacao();
    return;
  }

  mensagem('photoMsg', 'Enviando fotografias...');

  for (const arquivo of arquivos) {
    const caminho =
      `${pastaEstrutura(estruturaAtual.id)}/GERAL/${Date.now()}-${crypto.randomUUID()}-${arquivo.name}`;

    const { error: erroUpload } =
      await supabase.storage
        .from(BUCKET)
        .upload(caminho, arquivo);

    if (erroUpload) {
      mensagem('photoMsg', erroUpload.message, true);
      return;
    }

    const { error: erroRegistro } =
      await supabase
        .from('fotos_estruturas')
        .insert({
          estrutura_id: estruturaAtual.id,
          nome_arquivo: arquivo.name,
          caminho_arquivo: caminho
        });

    if (erroRegistro) {
      await supabase.storage.from(BUCKET).remove([caminho]);

      mensagem('photoMsg', erroRegistro.message, true);
      return;
    }
  }

  $('photoInput').value = '';

  mensagem('photoMsg', 'Fotografias enviadas com sucesso.');

  await carregarFotografias();
}

async function excluirFotografia(foto) {
  if (!administrador()) return;

  if (!confirm(`Deseja excluir a fotografia "${foto.nome_arquivo}"?`)) {
    return;
  }

  const { error: erroRegistro } = await supabase
    .from('fotos_estruturas')
    .delete()
    .eq('id', foto.id);

  if (erroRegistro) {
    mensagem('photoMsg', erroRegistro.message, true);
    return;
  }

  const { error: erroArquivo } = await supabase.storage
    .from(BUCKET)
    .remove([foto.caminho_arquivo]);

  if (erroArquivo) {
    console.warn(
      'Registro excluído, mas o arquivo não foi removido:',
      erroArquivo
    );
  }

  mensagem('photoMsg', 'Fotografia excluída.');

  await carregarFotografias();
}

/* =====================================================
   INSPEÇÕES - CAMPOS POR CATEGORIA
===================================================== */

function criarCamposCategorias() {
  const container = $('categoryFields');

  if (!container || container.dataset.criado === 'sim') {
    return;
  }

  container.dataset.criado = 'sim';
  container.replaceChildren();

  CATEGORIAS.forEach(categoria => {
    const grupo = document.createElement('div');
    grupo.className = 'category-card';

    const titulo = criarElemento('h3', categoria);

    const labelCondicao = criarElemento('label', 'Condição');

    const condicao = document.createElement('select');
    condicao.name = `condicao-${categoria}`;
    condicao.required = true;

    const selecione = criarElemento(
      'option',
      'Selecione a condição'
    );

    selecione.value = '';

    condicao.appendChild(selecione);

    ['Boa', 'Regular', 'Ruim', 'Crítica'].forEach(valor => {
      const opcao = criarElemento('option', valor);
      opcao.value = valor;
      condicao.appendChild(opcao);
    });

    const labelDescricao = criarElemento(
      'label',
      'Descrição e anomalias'
    );

    const descricao = document.createElement('textarea');
    descricao.name = `descricao-${categoria}`;
    descricao.placeholder =
      `Descreva observações de ${categoria.toLowerCase()}`;

    const labelFoto = criarElemento(
      'label',
      'Fotografias da categoria'
    );

    const foto = document.createElement('input');
    foto.type = 'file';
    foto.name = `foto-${categoria}`;
    foto.accept = 'image/*';
    foto.multiple = true;

    grupo.append(
      titulo,
      labelCondicao,
      condicao,
      labelDescricao,
      descricao,
      labelFoto,
      foto
    );

    container.appendChild(grupo);
  });
}

function limparFormularioInspecao() {
  $('inspectionForm')?.reset();

  inspecaoEditando = null;

  if ($('inspectionFormTitle')) {
    $('inspectionFormTitle').textContent = 'Nova inspeção';
  }

  if ($('saveInspectionBtn')) {
    $('saveInspectionBtn').textContent = 'Salvar inspeção';
  }

  if ($('cancelInspectionBtn')) {
    $('cancelInspectionBtn').hidden = true;
  }
}

async function salvarInspecao(evento) {
  evento.preventDefault();

  if (!administrador() || !estruturaAtual) {
    mensagem(
      'inspectionMsg',
      'Apenas o administrador pode registrar inspeções.',
      true
    );
    return;
  }

  const dataInspecao =
    $('inspectionDate')?.value ||
    new Date().toISOString().slice(0, 10);

  const responsavel =
    $('inspectionResponsible')?.value.trim() || '';

  const condicaoGeral =
    $('inspectionCondition')?.value || '';

  const anomaliasGerais =
    $('inspectionAnomalies')?.value.trim() || '';

  const servico =
    $('inspectionServices')?.value.trim() || '';

  const observacao =
    $('inspectionNotes')?.value.trim() || '';

  if (!responsavel) {
    mensagem(
      'inspectionMsg',
      'Informe o responsável pela inspeção.',
      true
    );
    return;
  }

  const itens = CATEGORIAS.map(categoria => {
    const condicao = document.querySelector(
      `[name="condicao-${categoria}"]`
    )?.value || '';

    const descricao = document.querySelector(
      `[name="descricao-${categoria}"]`
    )?.value.trim() || '';

    const fotos = [
      ...(document.querySelector(
        `[name="foto-${categoria}"]`
      )?.files || [])
    ];

    return {
      categoria,
      condicao,
      descricao,
      fotos
    };
  });

  if (itens.some(item => !item.condicao)) {
    mensagem(
      'inspectionMsg',
      'Selecione a condição de todas as categorias.',
      true
    );
    return;
  }

  const registro = {
    localId:
      inspecaoEditando?.localId ||
      crypto.randomUUID(),

    estrutura_id: estruturaAtual.id,
    estrutura_numero: estruturaAtual.numero,
    data_inspecao: dataInspecao,
    servico,
    observacao,
    itens: itens.map(({ categoria, condicao, descricao }) => ({
      categoria,
      condicao,
      descricao
    })),
    criado_em: new Date().toISOString(),
    usuario_email: usuarioAtual?.email || '',
    responsavel,
    condicao_geral: condicaoGeral,
    anomalias_gerais: anomaliasGerais
  };

  registro.itens = itens; // inclui as fotos na fila offline

  if (!inspecaoEditando) {
    try {
      await salvarPendente(registro);
    } catch (erro) {
      mensagem('inspectionMsg', `Não foi possível salvar: ${erro.message}`, true);
      return;
    }

    limparFormularioInspecao();
    mensagem('inspectionMsg', 'Inspeção salva neste aparelho. Aguardando envio.');

    if (await verificarConexaoServidor(true)) {
      await sincronizarAgora();

      const fila = await buscarPendentes();

      if (!fila.some(p => p.localId === registro.localId)) {
        mensagem('inspectionMsg', 'Inspeção salva e enviada com sucesso.');
      }
    }

    await atualizarPainelSincronizacao();
    await carregarInspecoes();
    return;
  }

  if (!(await verificarConexaoServidor(true))) {
    mensagem('inspectionMsg', 'Editar inspeção exige internet.', true);
    return;
  }

  let inspecaoId = inspecaoEditando?.id;

  if (inspecaoId) {
    const { error } = await supabase
      .from('inspecoes')
      .update({
        data_inspecao: dataInspecao,
        servico,
        observacao,
        responsavel,
        condicao_geral: condicaoGeral,
        anomalias_gerais: anomaliasGerais
      })
      .eq('id', inspecaoId);

    if (error) {
      mensagem('inspectionMsg', error.message, true);
      return;
    }

    await supabase
      .from('itens_inspecao')
      .delete()
      .eq('inspecao_id', inspecaoId);

  } else {
    const { data, error } = await supabase
      .from('inspecoes')
      .insert({
        estrutura_id: estruturaAtual.id,
        data_inspecao: dataInspecao,
        servico,
        observacao,
        responsavel,
        condicao_geral: condicaoGeral,
        anomalias_gerais: anomaliasGerais,
        usuario_email: usuarioAtual?.email || ''
      })
      .select('id')
      .single();

    if (error) {
      mensagem('inspectionMsg', error.message, true);
      return;
    }

    inspecaoId = data.id;
  }

  for (const item of itens) {
    const { data: itemCriado, error } = await supabase
      .from('itens_inspecao')
      .insert({
        inspecao_id: inspecaoId,
        categoria: item.categoria,
        condicao: item.condicao,
        descricao: item.descricao
      })
      .select('id')
      .single();

    if (error) {
      mensagem('inspectionMsg', error.message, true);
      return;
    }

    for (const arquivo of item.fotos) {
      const caminho =
        `${pastaCategoria(estruturaAtual.id, item.categoria)}/${inspecaoId}-${crypto.randomUUID()}-${arquivo.name}`;

      const { error: erroUpload } = await supabase.storage
        .from(BUCKET)
        .upload(caminho, arquivo);

      if (erroUpload) {
        mensagem('inspectionMsg', erroUpload.message, true);
        return;
      }

      const { error: erroFoto } = await supabase
        .from('fotos_inspecoes')
        .insert({
          inspecao_id: inspecaoId,
          item_inspecao_id: itemCriado.id,
          categoria: item.categoria,
          nome_arquivo: arquivo.name,
          caminho_arquivo: caminho
        });

      if (erroFoto) {
        mensagem('inspectionMsg', erroFoto.message, true);
        return;
      }
    }
  }

  mensagem('inspectionMsg', 'Inspeção salva com sucesso.');

  limparFormularioInspecao();

  await carregarInspecoes();
}

/* =====================================================
   HISTÓRICO DE INSPEÇÕES
===================================================== */

async function carregarInspecoes() {
  if (!administrador() || !estruturaAtual) return;

  const area = $('inspectionHistory');

  if (!area) return;

  const chave = `historico-${estruturaAtual.id}`;
  let salvo = [];

  try {
    salvo = JSON.parse(localStorage.getItem(chave) || '[]');
  } catch (erro) {
    console.warn('Histórico local ilegível:', erro);
  }

  let data = salvo;

  if (await verificarConexaoServidor()) {
    const resposta = await supabase
      .from('inspecoes')
      .select(`
        id,
        estrutura_id,
        data_inspecao,
        servico,
        observacao,
        usuario_email,
        responsavel,
        condicao_geral,
        anomalias_gerais,
        created_at,
        itens_inspecao (
          id,
          categoria,
          condicao,
          descricao
        )
      `)
      .eq('estrutura_id', estruturaAtual.id)
      .order('data_inspecao', { ascending: false });

    if (!resposta.error) {
      data = resposta.data || [];

      try {
        localStorage.setItem(chave, JSON.stringify(data));
      } catch (erro) {
        console.warn('Não foi possível guardar o histórico:', erro);
      }
    }
  }

  area.replaceChildren();

  if (!data?.length) {
    area.textContent = 'Nenhuma inspeção disponível.';
    return;
  }

  for (const inspecao of data) {
    const card = document.createElement('article');
    card.className = 'record inspection-record';

    const titulo = criarElemento(
      'h3',
      `Inspeção — ${inspecao.data_inspecao || 'Sem data'}`
    );

    const servico = criarElemento(
      'p',
      `Serviço: ${inspecao.servico || 'Não informado'}`
    );

    const responsavel = criarElemento(
      'p',
      `Responsável: ${inspecao.responsavel || inspecao.usuario_email || 'Não informado'}`
    );

    const observacao = criarElemento(
      'p',
      `Observações: ${inspecao.observacao || 'Nenhuma'}`
    );

    const condicaoGeral = criarElemento(
      'p',
      `Condição geral: ${inspecao.condicao_geral || 'Não informada'}`
    );

    const anomaliasGerais = criarElemento(
      'p',
      `Anomalias gerais: ${inspecao.anomalias_gerais || 'Nenhuma'}`
    );

    card.append(titulo, servico, responsavel, condicaoGeral, anomaliasGerais, observacao);

    for (const item of inspecao.itens_inspecao || []) {
      const p = criarElemento(
        'p',
        `${item.categoria}: ${item.condicao || 'Não informada'}` +
        `${item.descricao ? ` — ${item.descricao}` : ''}`
      );

      card.appendChild(p);
    }

    const editar = criarElemento(
      'button',
      'Editar inspeção',
      'secondary'
    );

    editar.type = 'button';
    editar.addEventListener('click', () => editarInspecao(inspecao));

    const excluir = criarElemento(
      'button',
      'Excluir inspeção',
      'danger'
    );

    excluir.type = 'button';
    excluir.addEventListener('click', () => excluirInspecao(inspecao));

    const fotos = document.createElement('div');
    card.append(fotos, editar, excluir);
    area.appendChild(card);
    mostrarFotosInspecao(inspecao.id, fotos);
  }
}

async function mostrarFotosInspecao(inspecaoId, area) {
  if (!(await verificarConexaoServidor())) {
    area.textContent = 'Fotos da inspeção disponíveis com internet.';
    return;
  }

  const { data, error } = await supabase
    .from('fotos_inspecoes')
    .select('id,categoria,nome_arquivo,caminho_arquivo')
    .eq('inspecao_id', inspecaoId);

  if (error) {
    area.textContent = `Erro ao carregar fotos: ${error.message}`;
    return;
  }

  for (const foto of data || []) {
    const { data: link, error: erroLink } = await supabase.storage
      .from(BUCKET)
      .createSignedUrl(foto.caminho_arquivo, 3600);

    if (erroLink) continue;

    const bloco = criarElemento('div', undefined, 'photo-item');
    const imagem = document.createElement('img');
    imagem.src = link.signedUrl;
    imagem.alt = foto.nome_arquivo || 'Fotografia da inspeção';
    imagem.loading = 'lazy';
    imagem.style.display = 'block';
    imagem.style.width = '100%';
    imagem.style.maxHeight = '320px';
    imagem.style.objectFit = 'contain';

    const trocar = criarElemento('button', 'Trocar foto', 'secondary');
    trocar.type = 'button';
    trocar.addEventListener('click', () => trocarFotoInspecao(foto));

    const apagar = criarElemento('button', 'Excluir foto', 'danger');
    apagar.type = 'button';
    apagar.addEventListener('click', () => excluirFotoInspecao(foto));

    bloco.append(imagem, criarElemento('p', foto.categoria || ''), trocar, apagar);
    area.appendChild(bloco);
  }
}

function trocarFotoInspecao(foto) {
  if (!administrador()) return;

  const seletor = document.createElement('input');
  seletor.type = 'file';
  seletor.accept = 'image/*';

  seletor.addEventListener('change', async () => {
    const arquivo = seletor.files?.[0];
    if (!arquivo) return;

    const pasta = foto.caminho_arquivo.split('/').slice(0, -1).join('/');
    const novo = `${pasta}/${crypto.randomUUID()}-${arquivo.name}`;
    const arquivos = supabase.storage.from(BUCKET);

    mensagem('inspectionMsg', 'Trocando fotografia...');

    const { error: erroEnvio } = await arquivos.upload(novo, arquivo);

    if (erroEnvio) {
      mensagem('inspectionMsg', erroEnvio.message, true);
      return;
    }

    const { data, error } = await supabase
      .from('fotos_inspecoes')
      .update({ caminho_arquivo: novo, nome_arquivo: arquivo.name })
      .eq('id', foto.id)
      .select('id');

    if (error || !data?.length) {
      await arquivos.remove([novo]);
      mensagem('inspectionMsg', error?.message || 'Sem permissão para trocar a foto.', true);
      return;
    }

    await arquivos.remove([foto.caminho_arquivo]);
    mensagem('inspectionMsg', 'Fotografia trocada.');
    await carregarInspecoes();
  });

  seletor.click();
}

async function excluirFotoInspecao(foto) {
  if (!administrador() || !confirm('Excluir esta fotografia da inspeção?')) return;

  const { data, error } = await supabase
    .from('fotos_inspecoes')
    .delete()
    .eq('id', foto.id)
    .select('id');

  if (error || !data?.length) {
    mensagem('inspectionMsg', error?.message || 'Sem permissão para excluir a foto.', true);
    return;
  }

  await supabase.storage.from(BUCKET).remove([foto.caminho_arquivo]);
  mensagem('inspectionMsg', 'Fotografia excluída.');
  await carregarInspecoes();
}

function editarInspecao(inspecao) {
  if (!administrador()) return;

  inspecaoEditando = inspecao;

  $('inspectionFormTitle').textContent = 'Editar inspeção';
  $('saveInspectionBtn').textContent = 'Salvar alterações';
  $('cancelInspectionBtn').hidden = false;

  if ($('inspectionDate')) {
    $('inspectionDate').value = inspecao.data_inspecao || '';
  }

  if ($('inspectionResponsible')) {
    $('inspectionResponsible').value = inspecao.responsavel || '';
  }

  if ($('inspectionServices')) {
    $('inspectionServices').value = inspecao.servico || '';
  }

  if ($('inspectionNotes')) {
    $('inspectionNotes').value = inspecao.observacao || '';
  }

  if ($('inspectionCondition')) {
    $('inspectionCondition').value = inspecao.condicao_geral || '';
  }

  if ($('inspectionAnomalies')) {
    $('inspectionAnomalies').value = inspecao.anomalias_gerais || '';
  }

  for (const item of inspecao.itens_inspecao || []) {
    const condicao = document.querySelector(
      `[name="condicao-${item.categoria}"]`
    );

    const descricao = document.querySelector(
      `[name="descricao-${item.categoria}"]`
    );

    if (condicao) condicao.value = item.condicao || '';
    if (descricao) descricao.value = item.descricao || '';
  }

  $('inspectionForm').scrollIntoView({
    behavior: 'smooth'
  });
}

async function excluirInspecao(inspecao) {
  if (!administrador()) return;

  if (
    !confirm(
      `Deseja excluir a inspeção de ${inspecao.data_inspecao || 'data não informada'}?`
    )
  ) {
    return;
  }

  const { data: fotos, error: erroFotos } = await supabase
    .from('fotos_inspecoes')
    .select('caminho_arquivo')
    .eq('inspecao_id', inspecao.id);

  if (erroFotos) {
    alert(erroFotos.message);
    return;
  }

  const caminhos = (fotos || [])
    .map(f => f.caminho_arquivo)
    .filter(Boolean);

  if (caminhos.length) {
    const { error } = await supabase.storage
      .from(BUCKET)
      .remove(caminhos);

    if (error) {
      console.warn('Não foi possível remover todas as fotos:', error);
    }
  }

  const { error: erroExcluirFotos } = await supabase
    .from('fotos_inspecoes')
    .delete()
    .eq('inspecao_id', inspecao.id);

  if (erroExcluirFotos) {
    alert(erroExcluirFotos.message);
    return;
  }

  const { error: erroItens } = await supabase
    .from('itens_inspecao')
    .delete()
    .eq('inspecao_id', inspecao.id);

  if (erroItens) {
    alert(erroItens.message);
    return;
  }

  const { error } = await supabase
    .from('inspecoes')
    .delete()
    .eq('id', inspecao.id);

  if (error) {
    alert(error.message);
    return;
  }

  mensagem('inspectionMsg', 'Inspeção excluída.');

  await carregarInspecoes();
}

/* =====================================================
   PAINEL DE SINCRONIZAÇÃO
===================================================== */

function criarPainelSincronizacao() {
  let painel = $('syncPanel');

  if (painel) return;

  painel = document.createElement('section');

  painel.id = 'syncPanel';
  painel.className = 'panel sync-panel';
  painel.hidden = true;

  const titulo = criarElemento('h2', 'Sincronização');

  const descricao = criarElemento(
    'p',
    'Gerencie os dados que aguardam sincronização com o servidor.',
    'muted-dark'
  );

  const status = document.createElement('div');
  status.className = 'sync-status';

  const conexao = criarElemento('p', '');
  conexao.id = 'syncConnectionStatus';

  const contadorArea = document.createElement('p');

  const contador = criarElemento('strong', '0');
  contador.id = 'pendingCount';

  const rotulo = criarElemento('span', ' itens pendentes');

  contadorArea.append(contador, rotulo);

  const ultima = document.createElement('p');
  ultima.id = 'lastSyncDate';

  status.append(conexao, contadorArea, ultima);

  const botao = criarElemento('button', 'Sincronizar agora');
  botao.type = 'button';
  botao.id = 'syncNowBtn';
  botao.addEventListener('click', sincronizarAgora);

  const retorno = criarElemento('p', '', 'msg');
  retorno.id = 'syncMsg';

  const voltar = criarElemento('button', 'Voltar', 'secondary');
  voltar.type = 'button';
  voltar.addEventListener('click', voltarParaCadastro);

  const organizar = criarElemento('button', 'Organizar fotos', 'secondary');
  organizar.type = 'button';
  organizar.addEventListener('click', organizarFotos);

  painel.append(
    titulo,
    descricao,
    status,
    botao,
    organizar,
    retorno,
    voltar
  );

  $('app').appendChild(painel);
}

function atualizarDataUltimaSincronizacao() {
  const data = obterUltimaSincronizacao();

  const texto = data
    ? `Última sincronização: ${formatarDataHora(data)}`
    : 'Última sincronização: ainda não realizada';

  if ($('lastSyncDate')) {
    $('lastSyncDate').textContent = texto;
  }

  if ($('settingsLastSync')) {
    $('settingsLastSync').textContent = texto;
  }
}

async function atualizarPainelSincronizacao() {
  criarPainelSincronizacao();

  try {
    const pendentes = await buscarPendentes();

    if ($('pendingCount')) {
      $('pendingCount').textContent = String(pendentes.length);
    }

    if ($('syncConnectionStatus')) {
      $('syncConnectionStatus').textContent =
        servidorDisponivelCache
          ? 'Servidor conectado'
          : 'Sem conexão com o servidor';
    }

    const botao = $('syncNowBtn');

    if (botao) {
      botao.disabled =
        !servidorDisponivelCache || pendentes.length === 0;
    }

    atualizarDataUltimaSincronizacao();

    if (!pendentes.length) {
      mensagem('syncMsg', 'Nenhum item pendente.');
    }

  } catch (erro) {
    console.warn('Não foi possível consultar a fila offline:', erro);

    mensagem(
      'syncMsg',
      'Não foi possível consultar as inspeções pendentes.',
      true
    );
  }
}

async function enviarRegistro(r) {
  const ok = ({ data, error }) => {
    if (error) throw error;
    return data;
  };

  if (r.tipo === 'foto') {
    const caminho = `${pastaEstrutura(r.estrutura_id, r.estrutura_numero)}/GERAL/${r.localId}-${r.arquivo.name}`;

    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(caminho, r.arquivo);

    // o arquivo pode já ter subido numa tentativa anterior
    if (error && !/already exists|duplicate/i.test(error.message)) throw error;

    const existentes = ok(await supabase
      .from('fotos_estruturas')
      .select('id')
      .eq('caminho_arquivo', caminho));

    if (!existentes.length) {
      ok(await supabase.from('fotos_estruturas').insert({
        estrutura_id: r.estrutura_id,
        nome_arquivo: r.arquivo.name,
        caminho_arquivo: caminho
      }));
    }

    return;
  }

  if (!r.remoteId) {
    r.remoteId = ok(await supabase.from('inspecoes').insert({
      estrutura_id: r.estrutura_id,
      data_inspecao: r.data_inspecao,
      servico: r.servico,
      observacao: r.observacao,
      responsavel: r.responsavel,
      condicao_geral: r.condicao_geral,
      anomalias_gerais: r.anomalias_gerais,
      usuario_email: r.usuario_email
    }).select('id').single()).id;

    await salvarPendente(r);
  } else {
    // limpa um envio que parou no meio
    ok(await supabase.from('inspecoes').update({
      condicao_geral: r.condicao_geral,
      anomalias_gerais: r.anomalias_gerais
    }).eq('id', r.remoteId));
    ok(await supabase.from('fotos_inspecoes').delete().eq('inspecao_id', r.remoteId));
    ok(await supabase.from('itens_inspecao').delete().eq('inspecao_id', r.remoteId));
  }

  for (const item of r.itens || []) {
    const criado = ok(await supabase.from('itens_inspecao').insert({
      inspecao_id: r.remoteId,
      categoria: item.categoria,
      condicao: item.condicao,
      descricao: item.descricao
    }).select('id').single());

    for (const arquivo of item.fotos || []) {
      const caminho =
        `${pastaCategoria(r.estrutura_id, item.categoria, r.estrutura_numero)}/${r.remoteId}-${crypto.randomUUID()}-${arquivo.name}`;

      ok(await supabase.storage.from(BUCKET).upload(caminho, arquivo));
      ok(await supabase.from('fotos_inspecoes').insert({
        inspecao_id: r.remoteId,
        item_inspecao_id: criado.id,
        categoria: item.categoria,
        nome_arquivo: arquivo.name,
        caminho_arquivo: caminho
      }));
    }
  }
}

// reorganiza as fotos antigas: Estrutura NNN / CATEGORIA / arquivo
async function organizarFotos() {
  if (!administrador()) return;

  if (!(await verificarConexaoServidor(true)) || !estruturas.length) {
    mensagem('syncMsg', 'Conecte-se e abra a lista de estruturas antes.', true);
    return;
  }

  mensagem('syncMsg', 'Organizando fotos...');

  let movidas = 0;
  const falhas = [];
  const arquivos = supabase.storage.from(BUCKET);

  async function mover(tabela, foto, pasta) {
    const antigo = foto.caminho_arquivo;
    const novo = `${pasta}/${antigo.split('/').pop()}`;

    if (antigo === novo) return;

    const { error } = await arquivos.move(antigo, novo);

    if (error) {
      falhas.push(error.message);
      return;
    }

    const { data, error: erroRegistro } = await supabase
      .from(tabela)
      .update({ caminho_arquivo: novo })
      .eq('id', foto.id)
      .select('id');

    if (erroRegistro || !data?.length) {
      await arquivos.move(novo, antigo);
      falhas.push(erroRegistro?.message || `sem permissão em ${tabela}`);
      return;
    }

    movidas++;
  }

  try {
    const gerais = await supabase
      .from('fotos_estruturas')
      .select('id,estrutura_id,caminho_arquivo');
    const inspecoes = await supabase.from('inspecoes').select('id,estrutura_id');
    const detalhes = await supabase
      .from('fotos_inspecoes')
      .select('id,inspecao_id,categoria,caminho_arquivo');

    const erro = gerais.error || inspecoes.error || detalhes.error;
    if (erro) throw erro;

    for (const foto of gerais.data) {
      await mover('fotos_estruturas', foto, `${pastaEstrutura(foto.estrutura_id)}/GERAL`);
    }

    for (const foto of detalhes.data) {
      const inspecao = inspecoes.data.find(i => i.id === foto.inspecao_id);
      if (!inspecao) continue;

      await mover(
        'fotos_inspecoes',
        foto,
        pastaCategoria(inspecao.estrutura_id, foto.categoria || 'Geral')
      );
    }

    mensagem(
      'syncMsg',
      `${movidas} foto(s) organizada(s).` +
      (falhas.length ? ` ${falhas.length} falha(s): ${falhas[0]}` : ''),
      falhas.length > 0
    );
  } catch (erro) {
    mensagem('syncMsg', `Erro ao organizar: ${erro.message}`, true);
  }
}

async function sincronizarAgora() {
  const botao = $('syncNowBtn');

  if (botao?.textContent === 'Sincronizando...') return;

  if (botao) {
    botao.disabled = true;
    botao.textContent = 'Sincronizando...';
  }

  let sincronizacaoConcluida = false;

  try {
    if (!(await verificarConexaoServidor(true))) {
      mensagem(
        'syncMsg',
        'Sem conexão com o servidor. As inspeções continuam salvas neste aparelho.',
        true
      );
      return;
    }

    const pendentes = await buscarPendentes();

    if (!pendentes.length) {
      registrarSincronizacao();

      mensagem(
        'syncMsg',
        'Sincronização concluída. Não havia itens pendentes.'
      );

      sincronizacaoConcluida = true;
      return;
    }

    mensagem(
      'syncMsg',
      `Enviando ${pendentes.length} item(ns)...`
    );

    let enviadas = 0;

    for (const registro of pendentes) {
      await enviarRegistro(registro);
      await excluirPendente(registro.localId);
      enviadas++;
    }

    if (enviadas === pendentes.length) {
      registrarSincronizacao();
      sincronizacaoConcluida = true;

      mensagem(
        'syncMsg',
        `${enviadas} item(ns) sincronizado(s) com sucesso.`
      );

    } else if (enviadas > 0) {
      mensagem(
        'syncMsg',
        `${enviadas} item(ns) sincronizado(s). Alguns continuam pendentes.`,
        true
      );
    }

  } catch (erro) {
    console.error('Erro na sincronização:', erro);

    mensagem(
      'syncMsg',
      `Erro na sincronização: ${erro.message}`,
      true
    );

  } finally {
    if (botao) {
      botao.textContent = 'Sincronizar agora';
    }

    await atualizarPainelSincronizacao();
    atualizarDataUltimaSincronizacao();

    if (sincronizacaoConcluida) {
      atualizarInformacoesConfiguracoes();
    }
  }
}

async function sincronizarAutomaticamente() {
  if (!administrador()) return;

  try {
    if (!(await verificarConexaoServidor(true))) return;
    if (!(await buscarPendentes()).length) return;

    await sincronizarAgora();

    if (estruturaAtual) {
      await carregarFotografias();
      await carregarInspecoes();
    }
  } catch (erro) {
    console.warn('Falha na sincronização automática:', erro);
  }
}

/* =====================================================
   CONFIGURAÇÕES
===================================================== */

function criarPainelConfiguracoes() {
  let painel = $('settingsPanel');

  if (!painel) return;

  if ($('settingsDetailsCreated')) return;

  const marcador = document.createElement('div');
  marcador.id = 'settingsDetailsCreated';

  const tituloAparencia = criarElemento('h3', 'Aparência');
  const textoAparencia = criarElemento(
    'p',
    'Escolha como o aplicativo será exibido neste aparelho.',
    'muted-dark'
  );

  const temaLinha = document.createElement('div');
  temaLinha.className = 'setting-row';

  const temaTexto = criarElemento('span', 'Ativar modo escuro');

  const tema = document.createElement('input');
  tema.type = 'checkbox';
  tema.id = 'alternarTema';
  tema.style.width = '24px';
  tema.style.height = '24px';
  tema.style.margin = '0';

  temaLinha.append(temaTexto, tema);

  tema.addEventListener('change', evento => {
    aplicarTema(evento.target.checked ? 'escuro' : 'claro');
  });

  const divisor1 = document.createElement('div');
  divisor1.className = 'divider';

  const tituloConexao = criarElemento('h3', 'Conexão');
  const conexao = criarElemento('p', '', 'muted-dark');
  conexao.id = 'settingsConnection';

  const tituloVersao = criarElemento('h3', 'Aplicativo');
  const versao = criarElemento(
    'p',
    `Versão ${VERSAO_APP}`,
    'muted-dark'
  );

  const tituloArmazenamento = criarElemento(
    'h3',
    'Armazenamento neste aparelho'
  );

  const armazenamento = criarElemento(
    'p',
    'Consultando espaço disponível...',
    'muted-dark'
  );
  armazenamento.id = 'settingsStorage';

  const estruturasLocais = criarElemento('p', '', 'muted-dark');
  estruturasLocais.id = 'settingsLocalStructures';

  const pendencias = criarElemento('p', '', 'muted-dark');
  pendencias.id = 'settingsPending';

  const divisor2 = document.createElement('div');
  divisor2.className = 'divider';

  const tituloSincronizacao = criarElemento(
    'h3',
    'Sincronização'
  );

  const ultima = criarElemento('p', '', 'muted-dark');
  ultima.id = 'settingsLastSync';

  const atualizar = criarElemento(
    'button',
    'Atualizar informações',
    'secondary'
  );

  atualizar.type = 'button';
  atualizar.addEventListener('click', atualizarInformacoesConfiguracoes);

  const voltar = criarElemento('button', 'Voltar', 'secondary');
  voltar.type = 'button';
  voltar.addEventListener('click', voltarParaCadastro);

  painel.append(
    marcador,
    tituloAparencia,
    textoAparencia,
    temaLinha,
    divisor1,
    tituloConexao,
    conexao,
    tituloVersao,
    versao,
    tituloArmazenamento,
    armazenamento,
    estruturasLocais,
    pendencias,
    divisor2,
    tituloSincronizacao,
    ultima,
    atualizar,
    voltar
  );

  configurarTema();
}

function aplicarTema(tema) {
  const escuro = tema === 'escuro';

  document.body.classList.toggle('tema-escuro', escuro);

  try {
    localStorage.setItem(CHAVE_TEMA, escuro ? 'escuro' : 'claro');
  } catch (erro) {
    console.warn('Não foi possível salvar a preferência de tema:', erro);
  }

  if ($('alternarTema')) {
    $('alternarTema').checked = escuro;
  }
}

function configurarTema() {
  let temaSalvo = 'claro';

  try {
    temaSalvo = localStorage.getItem(CHAVE_TEMA) || 'claro';
  } catch (erro) {
    console.warn('Não foi possível ler a preferência de tema:', erro);
  }

  aplicarTema(temaSalvo);
}

async function atualizarInformacoesConfiguracoes() {
  if ($('settingsConnection')) {
    $('settingsConnection').textContent =
      servidorDisponivelCache
        ? 'Conectado ao servidor'
        : 'Sem conexão com o servidor';
  }

  atualizarDataUltimaSincronizacao();

  if ($('settingsLocalStructures')) {
    $('settingsLocalStructures').textContent =
      `Estruturas carregadas neste aparelho: ${estruturas.length}`;
  }

  try {
    const pendentes = await buscarPendentes();

    if ($('settingsPending')) {
      $('settingsPending').textContent =
        `Itens aguardando envio: ${pendentes.length}`;
    }
  } catch {
    if ($('settingsPending')) {
      $('settingsPending').textContent =
        'Não foi possível consultar a fila de sincronização.';
    }
  }

  if (navigator.storage?.estimate) {
    try {
      const estimativa = await navigator.storage.estimate();

      const usado = estimativa.usage || 0;
      const quota = estimativa.quota || 0;

      const formatarBytes = bytes => {
        if (bytes < 1024) return `${bytes} bytes`;
        if (bytes < 1024 * 1024) {
          return `${(bytes / 1024).toFixed(1)} KB`;
        }
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
      };

      if ($('settingsStorage')) {
        $('settingsStorage').textContent =
          `Utilizado: ${formatarBytes(usado)} de ${formatarBytes(quota)}.`;
      }

    } catch (erro) {
      console.warn('Falha ao consultar armazenamento:', erro);

      if ($('settingsStorage')) {
        $('settingsStorage').textContent =
          'Informações de armazenamento indisponíveis.';
      }
    }
  } else if ($('settingsStorage')) {
    $('settingsStorage').textContent =
      'Este navegador não fornece estimativa de armazenamento.';
  }
}

/* =====================================================
   PERFIL DO USUÁRIO
===================================================== */

function criarPainelPerfil() {
  let painel = $('profilePanel');

  if (painel) return;

  painel = document.createElement('section');

  painel.id = 'profilePanel';
  painel.className = 'panel profile-panel';
  painel.hidden = true;

  const titulo = criarElemento('h2', 'Meu perfil');

  const nomeLabel = criarElemento('strong', 'Nome de usuário');

  const nome = criarElemento('p', '');
  nome.id = 'profileName';

  const emailLabel = criarElemento('strong', 'E-mail');

  const email = criarElemento('p', '');
  email.id = 'profileEmail';

  const statusLabel = criarElemento('strong', 'Status da conta');

  const status = criarElemento('p', '');
  status.id = 'profileConnection';

  const tipoLabel = criarElemento('strong', 'Tipo de acesso');

  const tipo = criarElemento('p', '');
  tipo.id = 'profileRole';

  const divisor = document.createElement('div');
  divisor.className = 'divider';

  const voltar = criarElemento('button', 'Voltar', 'secondary');
  voltar.type = 'button';
  voltar.addEventListener('click', voltarParaCadastro);

  painel.append(
    titulo,
    nomeLabel,
    nome,
    emailLabel,
    email,
    statusLabel,
    status,
    tipoLabel,
    tipo,
    divisor,
    voltar
  );

  $('app').appendChild(painel);
}

function atualizarPerfil() {
  if (!usuarioAtual) return;

  if ($('profileName')) {
    $('profileName').textContent = nomeUsuario();
  }

  if ($('profileEmail')) {
    $('profileEmail').textContent =
      usuarioAtual.email || 'E-mail não disponível';
  }

  if ($('profileConnection')) {
    $('profileConnection').textContent =
      'Conectado à conta';
  }

  if ($('profileRole')) {
    $('profileRole').textContent = administrador()
      ? 'Administrador'
      : 'Usuário';
  }
}

/* =====================================================
   INICIALIZAÇÃO
===================================================== */

async function iniciarAplicacao() {
  configurarMenu();

  criarCamposCategorias();

  criarPainelSincronizacao();

  criarPainelConfiguracoes();

  criarPainelPerfil();

  configurarCadastroLinhas();

  configurarTema();

  try {
    const {
      data: { session },
      error
    } = await supabase.auth.getSession();

    if (error) throw error;

    if (session?.user) {
      usuarioAtual = session.user;

      mostrarAplicacao();

      await carregarEstruturas();

    } else {
      mostrarLogin();
    }

  } catch (erro) {
    console.warn(
      'Não foi possível recuperar a sessão:',
      erro
    );

    mostrarLogin();
  }

  await verificarConexaoServidor(true);

  await atualizarPainelSincronizacao();
  await atualizarInformacoesConfiguracoes();
  atualizarDataUltimaSincronizacao();
  await sincronizarAutomaticamente();
}

/* =====================================================
   EVENTOS
===================================================== */

$('loginBtn')?.addEventListener('click', entrar);

$('password')?.addEventListener('keydown', evento => {
  if (evento.key === 'Enter') entrar();
});

$('logoutBtn')?.addEventListener('click', sair);

$('towerForm')?.addEventListener('submit', salvarEstrutura);

$('gpsBtn')?.addEventListener('click', usarGPS);

$('cancelTowerEditBtn')?.addEventListener(
  'click',
  limparFormularioEstrutura
);

$('mapBtn')?.addEventListener('click', abrirMapa);

$('backBtn')?.addEventListener('click', voltarLista);

$('uploadPhotoBtn')?.addEventListener(
  'click',
  enviarFotografias
);

$('inspectionForm')?.addEventListener(
  'submit',
  salvarInspecao
);

$('cancelInspectionBtn')?.addEventListener(
  'click',
  limparFormularioInspecao
);

/* =====================================================
   EVENTOS DE REDE
===================================================== */

window.addEventListener('online', async () => {
  await verificarConexaoServidor(true);

  await atualizarPainelSincronizacao();
  await atualizarInformacoesConfiguracoes();
  await sincronizarAutomaticamente();
});

window.addEventListener('offline', async () => {
  servidorDisponivelCache = false;
  ultimaVerificacaoServidor = Date.now();

  atualizarEstadoConexao();

  await atualizarPainelSincronizacao();
  await atualizarInformacoesConfiguracoes();
});

/* =====================================================
   EXECUTAR
===================================================== */

iniciarAplicacao();
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY
} from './config.js';
import * as offlineDB from './offline-db.js';import { mostrarAnomalias, iniciarAnomalias } from './anomalias.js';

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

const BUCKET = 'fotos-estruturas';iniciarAnomalias(supabase);
const VERSAO_APP = '2.1.0';
const CHAVE_ULTIMA_SINCRONIZACAO = 'transmissao-ultima-sincronizacao';
const CHAVE_TEMA = 'transmissao-tema';

const $ = id => document.getElementById(id);

const CATEGORIAS = [
  'Acesso',
  'Fundação',
  'Aterramento',
  'Estrutura',
  'Vão',
  'Cadeias de isoladores',
  'Cabo condutor',
  'Acessórios',
  'Cabo para-raios'
];

// nomes de pasta sem acentos, aceitos pelo Storage
function semAcentos(texto) {
  return String(texto).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function pastaEstrutura(id, numero) {
  const estrutura = estruturas.find(e => String(e.id) === String(id));
  const nome = numero ?? estrutura?.numero ?? id;

  return `Estrutura ${semAcentos(nome).replace(/[\/\\]/g, '-')}`;
}

function pastaCategoria(id, categoria, numero) {
  return `${pastaEstrutura(id, numero)}/${semAcentos(categoria).toUpperCase()}`;
}

let usuarioAtual = null;
let estruturaAtual = null;
let estruturaEditando = null;
let inspecaoEditando = null;
let estruturas = [];
let telaAnterior = 'records';

let servidorDisponivelCache = false;
let ultimaVerificacaoServidor = 0;
let verificandoServidor = null;

const DB_FILA = 'transmissao-energia-fila';
const STORE_FILA = 'pendentes';

/* =====================================================
   UTILITÁRIOS
===================================================== */

function administrador() {
  return usuarioAtual?.app_metadata?.role === 'admin';
}

function nomeUsuario() {
  const metadata = usuarioAtual?.user_metadata || {};

  return (
    metadata.full_name ||
    metadata.name ||
    metadata.nome ||
    metadata.nome_completo ||
    metadata.user_name ||
    usuarioAtual?.email?.split('@')[0] ||
    'Usuário'
  );
}

function formatarDataHora(valor) {
  if (!valor) return 'Ainda não realizada';

  const data = new Date(valor);

  if (Number.isNaN(data.getTime())) {
    return 'Data indisponível';
  }

  return data.toLocaleString('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'medium'
  });
}

function registrarSincronizacao() {
  const agora = new Date().toISOString();

  try {
    localStorage.setItem(
      CHAVE_ULTIMA_SINCRONIZACAO,
      agora
    );
  } catch (erro) {
    console.warn('Não foi possível registrar a sincronização:', erro);
  }

  atualizarDataUltimaSincronizacao();

  return agora;
}

function obterUltimaSincronizacao() {
  try {
    return localStorage.getItem(CHAVE_ULTIMA_SINCRONIZACAO);
  } catch {
    return null;
  }
}

function mensagem(id, texto, erro = false) {
  const el = $(id);
  if (!el) return;

  el.textContent = texto || '';
  el.classList.toggle('error', Boolean(erro));
}

function ordenarEstruturas(lista) {
  return [...lista].sort((a, b) =>
    String(a.numero).localeCompare(
      String(b.numero),
      'pt-BR',
      { numeric: true }
    )
  );
}

function escaparHTML(valor) {
  return String(valor).replace(/[&<>"']/g, caractere => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[caractere]);
}

function criarElemento(tag, texto, classe) {
  const el = document.createElement(tag);

  if (texto !== undefined) {
    el.textContent = texto;
  }

  if (classe) {
    el.className = classe;
  }

  return el;
}

/* =====================================================
   CONEXÃO
===================================================== */

async function verificarConexaoServidor(forcar = false) {
  if (!navigator.onLine) {
    servidorDisponivelCache = false;
    atualizarEstadoConexao();
    return false;
  }

  const agora = Date.now();

  if (!forcar && agora - ultimaVerificacaoServidor < 5000) {
    return servidorDisponivelCache;
  }

  if (verificandoServidor) return verificandoServidor;

  verificandoServidor = (async () => {
    const controlador = new AbortController();

    const limite = setTimeout(
      () => controlador.abort(),
      10000
    );

    try {
      const resposta = await fetch(
        `${SUPABASE_URL}/auth/v1/health?t=${Date.now()}`,
        {
          method: 'GET',
          headers: {
            apikey: SUPABASE_PUBLISHABLE_KEY
          },
          cache: 'no-store',
          signal: controlador.signal
        }
      );

      servidorDisponivelCache = resposta.ok;

    } catch (erro) {
      console.warn('Falha ao verificar conexão com Supabase:', erro);
      servidorDisponivelCache = false;

    } finally {
      clearTimeout(limite);
      ultimaVerificacaoServidor = Date.now();
      verificandoServidor = null;

      atualizarEstadoConexao();
      atualizarInformacoesConfiguracoes();
      atualizarPerfil();
    }

    return servidorDisponivelCache;
  })();

  return verificandoServidor;
}

function atualizarEstadoConexao() {
  const el = $('connectionStatus');

  if (el) {
    el.textContent = servidorDisponivelCache
      ? 'CONECTADO'
      : 'MODO OFFLINE';

    el.classList.toggle(
      'is-offline',
      !servidorDisponivelCache
    );
  }

  const texto = servidorDisponivelCache
    ? 'Conectado ao servidor'
    : 'Sem conexão com o servidor';

  const status = $('settingsConnection');

  if (status) {
    status.textContent = texto;
  }

  const perfilStatus = $('profileConnection');

  if (perfilStatus) {
    perfilStatus.textContent = usuarioAtual
      ? 'Conectado à conta'
      : 'Não conectado';
  }

  const syncStatus = $('syncConnectionStatus');

  if (syncStatus) {
    syncStatus.textContent = texto;
  }
}

/* =====================================================
   BANCO LOCAL E FILA OFFLINE
===================================================== */

function abrirBancoFila() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(
        new Error('Armazenamento local não disponível neste navegador.')
      );
      return;
    }

    const request = indexedDB.open(DB_FILA, 1);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE_FILA)) {
        db.createObjectStore(STORE_FILA, {
          keyPath: 'localId'
        });
      }
    };

    request.onsuccess = () => resolve(request.result);

    request.onerror = () => reject(
      request.error ||
      new Error('Não foi possível abrir a fila local.')
    );
  });
}

async function salvarPendente(registro) {
  const db = await abrirBancoFila();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILA, 'readwrite');

    tx.objectStore(STORE_FILA).put(registro);

    tx.oncomplete = () => {
      db.close();
      resolve(true);
    };

    tx.onerror = () => {
      const erro = tx.error;
      db.close();
      reject(erro);
    };

    tx.onabort = () => {
      const erro = tx.error;
      db.close();
      reject(erro);
    };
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

    tx.oncomplete = () => {
      db.close();
      resolve(true);
    };

    tx.onerror = () => {
      const erro = tx.error;
      db.close();
      reject(erro);
    };
  });
}

async function buscarEstruturasLocais() {
  try {
    if (offlineDB.buscarEstruturasOffline) {
      return await offlineDB.buscarEstruturasOffline();
    }

    return await offlineDB.buscarTodosOffline('estruturas');

  } catch (erro) {
    console.warn('Erro ao buscar estruturas locais:', erro);
    return [];
  }
}

async function salvarEstruturasLocais(lista) {
  try {
    if (offlineDB.salvarEstruturasOffline) {
      return await offlineDB.salvarEstruturasOffline(lista);
    }

    for (const item of lista) {
      await offlineDB.salvarOffline('estruturas', item);
    }

  } catch (erro) {
    console.warn('Erro ao salvar estruturas localmente:', erro);
  }
}

/* =====================================================
   NAVEGAÇÃO E MENU
===================================================== */

function fecharMenu() {
  const menu = $('mainMenu');
  const botao = $('menuBtn');

  if (menu) menu.hidden = true;

  if (botao) {
    botao.setAttribute('aria-expanded', 'false');
  }
}

function alternarMenu() {
  const menu = $('mainMenu');
  const botao = $('menuBtn');

  if (!menu) return;

  menu.hidden = !menu.hidden;

  if (botao) {
    botao.setAttribute(
      'aria-expanded',
      String(!menu.hidden)
    );
  }
}

function adicionarOpcaoMenuPerfil() {
  const menu = $('mainMenu');

  if (!menu || $('profileBtn')) return;

  const botao = document.createElement('button');

  botao.type = 'button';
  botao.id = 'profileBtn';

  const icone = criarElemento('span', '👤');
  const texto = document.createTextNode('Meu perfil');

  botao.append(icone, texto);

  botao.addEventListener('click', mostrarPerfil);

  menu.appendChild(botao);
}

function ocultarTelasInternas() {
  [
    'towerFormPanel',
    'recordsPanel',
    'settingsPanel',
    'syncPanel',
    'profilePanel'
  ].forEach(id => {
    if ($(id)) $(id).hidden = true;
  });
}

function mostrarTelaPrincipal() {
  $('app').hidden = false;
  $('detailPanel').hidden = true;

  ocultarTelasInternas();

  $('towerFormPanel').hidden = false;

  estruturaAtual = null;
}

function mostrarEstruturasCadastradas() {
  fecharMenu();

  if (!usuarioAtual) return;

  $('detailPanel').hidden = true;
  $('app').hidden = false;

  ocultarTelasInternas();

  $('recordsPanel').hidden = false;

  estruturaAtual = null;

  carregarEstruturas();

  $('recordsPanel').scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  });
}

function mostrarSincronizacao() {
  fecharMenu();

  if (!usuarioAtual) return;

  $('detailPanel').hidden = true;
  $('app').hidden = false;

  ocultarTelasInternas();

  criarPainelSincronizacao();

  $('syncPanel').hidden = false;

  atualizarPainelSincronizacao();

  $('syncPanel').scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  });
}

function mostrarConfiguracoes() {
  fecharMenu();

  if (!usuarioAtual) return;

  $('detailPanel').hidden = true;
  $('app').hidden = false;

  ocultarTelasInternas();

  criarPainelConfiguracoes();

  $('settingsPanel').hidden = false;

  atualizarInformacoesConfiguracoes();

  $('settingsPanel').scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  });
}

function mostrarPerfil() {
  fecharMenu();

  if (!usuarioAtual) return;

  $('detailPanel').hidden = true;
  $('app').hidden = false;

  ocultarTelasInternas();

  criarPainelPerfil();

  $('profilePanel').hidden = false;

  atualizarPerfil();

  $('profilePanel').scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  });
}

function voltarParaCadastro() {
  fecharMenu();

  $('detailPanel').hidden = true;
  $('app').hidden = false;

  ocultarTelasInternas();

  $('towerFormPanel').hidden = false;

  estruturaAtual = null;
}

function mostrarLogin() {
  fecharMenu();

  $('login').hidden = false;
  $('app').hidden = true;
  $('detailPanel').hidden = true;

  if ($('session')) {
    $('session').textContent = 'Não conectado';
  }
}

function mostrarAplicacao() {
  $('login').hidden = true;
  $('app').hidden = false;
  $('detailPanel').hidden = true;

  mostrarTelaPrincipal();

  if ($('session')) {
    $('session').textContent = administrador()
      ? 'Administrador conectado'
      : 'Usuário conectado';
  }

  adicionarOpcaoMenuPerfil();
  configurarPermissoes();
  atualizarPerfil();
}

function configurarMenu() {
  $('menuBtn')?.addEventListener('click', alternarMenu);

  $('viewRecordsBtn')?.addEventListener(
    'click',
    mostrarEstruturasCadastradas
  );

  $('refreshBtn')?.addEventListener(
    'click',
    mostrarSincronizacao
  );

  $('settingsBtn')?.addEventListener(
    'click',
    mostrarConfiguracoes
  );

  $('backRecordsBtn')?.addEventListener(
    'click',
    voltarParaCadastro
  );

  $('backSettingsBtn')?.addEventListener(
    'click',
    voltarParaCadastro
  );

  document.addEventListener('click', evento => {
    const menu = $('mainMenu');
    const botao = $('menuBtn');

    if (!menu || !botao) return;

    if (
      !menu.contains(evento.target) &&
      !botao.contains(evento.target)
    ) {
      fecharMenu();
    }
  });

  document.addEventListener('keydown', evento => {
    if (evento.key === 'Escape') fecharMenu();
  });
}

/* =====================================================
   PERMISSÕES
===================================================== */

function configurarPermissoes() {
  const admin = administrador();

  if ($('photoAdmin')) {
    $('photoAdmin').hidden = !admin;
  }

  if ($('inspectionAdmin')) {
    $('inspectionAdmin').hidden = !admin;
  }

  if ($('photoAccessMsg')) {
    mensagem(
      'photoAccessMsg',
      admin
        ? 'Você pode cadastrar e excluir fotografias.'
        : 'Acesso às fotografias restrito ao administrador.'
    );
  }

  configurarCadastroLinhas();
  atualizarEstadoConexao();
}

/* =====================================================
   AUTENTICAÇÃO
===================================================== */

async function entrar() {
  const email = $('email')?.value.trim();
  const senha = $('password')?.value;

  if (!email || !senha) {
    mensagem('loginMsg', 'Informe o e-mail e a senha.', true);
    return;
  }

  const botao = $('loginBtn');

  if (botao) {
    botao.disabled = true;
    botao.textContent = 'Entrando...';
  }

  try {
    const { data, error } =
      await supabase.auth.signInWithPassword({
        email,
        password: senha
      });

    if (error) throw error;

    if (!data.user) {
      throw new Error('O servidor não retornou os dados do usuário.');
    }

    usuarioAtual = data.user;

    mostrarAplicacao();

    mensagem('loginMsg', '');
    mensagem('formMsg', '');

    await verificarConexaoServidor(true);
    await carregarEstruturas();
    await atualizarPainelSincronizacao();

  } catch (erro) {
    console.error('Erro na autenticação:', erro);

    mensagem(
      'loginMsg',
      `Não foi possível entrar: ${erro.message}`,
      true
    );

  } finally {
    if (botao) {
      botao.disabled = false;
      botao.textContent = 'Entrar';
    }
  }
}

async function sair() {
  const conectado = await verificarConexaoServidor(true);

  if (!conectado) {
    alert(
      'Sem conexão com o servidor. Conecte-se à internet para encerrar a sessão.'
    );
    return;
  }

  const { error } = await supabase.auth.signOut();

  if (error) {
    alert(error.message);
    return;
  }

  usuarioAtual = null;
  estruturaAtual = null;
  estruturaEditando = null;
  inspecaoEditando = null;

  mostrarLogin();
}

/* =====================================================
   ESTRUTURAS
===================================================== */

async function carregarEstruturas() {
  const area = $('records');

  if (area) {
    area.textContent = 'Carregando estruturas...';
  }

  const conectado = await verificarConexaoServidor(true);

  if (conectado) {
    const { data, error } = await supabase
      .from('estruturas')
      .select(`
        id,
        numero,
        tipo,
        latitude,
        longitude,
        linha_id,
        created_at,
        linhas_transmissao (
          nome,
          tensao_kv
        )
      `)
      .order('numero');

    if (!error) {
      estruturas = ordenarEstruturas(data || []);

      await salvarEstruturasLocais(estruturas);

      renderizarEstruturas();

      atualizarInformacoesConfiguracoes();

      return;
    }

    console.error('Erro ao consultar estruturas:', error);

    mensagem(
      'formMsg',
      `Falha ao consultar estruturas: ${error.message}`,
      true
    );
  }

  estruturas = ordenarEstruturas(
    await buscarEstruturasLocais()
  );

  renderizarEstruturas();

  if (area && estruturas.length) {
    const aviso = document.createElement('p');

    aviso.className = 'muted-dark';
    aviso.textContent =
      'Modo offline: exibindo estruturas salvas neste aparelho.';

    area.prepend(aviso);

  } else if (area && !estruturas.length) {
    area.textContent =
      'Nenhuma estrutura disponível neste aparelho.';
  }

  atualizarInformacoesConfiguracoes();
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

    const titulo = criarElemento(
      'h3',
      `Estrutura ${estrutura.numero}`
    );

    const linha = criarElemento(
      'p',
      estrutura.linhas_transmissao?.nome ||
      'Linha não identificada'
    );

    const tipo = criarElemento(
      'p',
      estrutura.tipo || ''
    );

    const abrir = criarElemento(
      'button',
      'Abrir ficha da estrutura'
    );

    abrir.type = 'button';

    abrir.addEventListener('click', () => {
      abrirFicha(estrutura);
    });

    card.append(titulo, linha, tipo, abrir);

    if (administrador()) {
      const editar = criarElemento(
        'button',
        'Editar estrutura',
        'secondary'
      );

      editar.type = 'button';

      editar.addEventListener('click', () => {
        iniciarEdicaoEstrutura(estrutura);
      });

      card.appendChild(editar);
    }

    area.appendChild(card);
  }
}

function abrirFicha(estrutura) {
  estruturaAtual = estrutura;

  telaAnterior = $('recordsPanel')?.hidden
    ? 'cadastro'
    : 'records';

  $('app').hidden = true;
  $('detailPanel').hidden = false;

  $('detailInfo').replaceChildren();

  const dados = [
    `Estrutura: ${estrutura.numero}`,
    `Linha: ${estrutura.linhas_transmissao?.nome || 'Não identificada'}`,
    `Tensão: ${
      estrutura.linhas_transmissao?.tensao_kv
        ? `${estrutura.linhas_transmissao.tensao_kv} kV`
        : 'Não informada'
    }`,
    `Tipo: ${estrutura.tipo || 'Não informado'}`,
    `Latitude: ${estrutura.latitude ?? 'Não informada'}`,
    `Longitude: ${estrutura.longitude ?? 'Não informada'}`
  ];

  for (const texto of dados) {
    $('detailInfo').appendChild(
      criarElemento('p', texto)
    );
  }

  $('photoGallery')?.replaceChildren();

  if ($('inspectionHistory')) {
    $('inspectionHistory').textContent = '';
  }

    if (administrador()) {
    carregarFotografias();
    carregarInspecoes();
    mostrarAnomalias(supabase, estrutura, CATEGORIAS);
  }
}

function voltarLista() {
  $('detailPanel').hidden = true;
  $('app').hidden = false;

  estruturaAtual = null;
  inspecaoEditando = null;

  limparFormularioInspecao();

  if (telaAnterior === 'records') {
    ocultarTelasInternas();
    $('recordsPanel').hidden = false;
  } else {
    mostrarTelaPrincipal();
  }
}

function abrirMapa() {
  if (!estruturaAtual) return;

  const lat = Number(estruturaAtual.latitude);
  const lon = Number(estruturaAtual.longitude);

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180
  ) {
    alert('Coordenadas inválidas.');
    return;
  }

  window.open(
    `https://www.google.com/maps?q=${lat},${lon}`,
    '_blank',
    'noopener'
  );
}

/* =====================================================
   CADASTRO DE LINHAS
===================================================== */

function configurarCadastroLinhas() {
  const campoLinha = $('linha');

  if (!campoLinha) return;

  let caixa = $('lineAdminBox');

  if (!caixa) {
    caixa = document.createElement('div');

    caixa.id = 'lineAdminBox';
    caixa.className = 'line-admin-box';

    const titulo = criarElemento(
      'h3',
      'Cadastrar nova linha de transmissão'
    );

    const labelNome = criarElemento('label', 'Nome da linha');

    const nome = document.createElement('input');
    nome.id = 'novaLinhaNome';
    nome.placeholder = 'Ex.: LT 230 kV Exemplo C1';

    const labelTensao = criarElemento(
      'label',
      'Tensão nominal (kV)'
    );

    const tensao = document.createElement('input');
    tensao.id = 'novaLinhaTensao';
    tensao.type = 'number';
    tensao.min = '1';
    tensao.step = 'any';
    tensao.placeholder = 'Ex.: 230';

    const botao = criarElemento('button', 'Cadastrar linha');
    botao.type = 'button';
    botao.addEventListener('click', cadastrarLinha);

    const retorno = criarElemento('p', '', 'msg');
    retorno.id = 'novaLinhaMsg';

    caixa.append(
      titulo,
      labelNome,
      nome,
      labelTensao,
      tensao,
      botao,
      retorno
    );

    campoLinha.parentElement?.appendChild(caixa);
  }

  caixa.hidden = !administrador();
}

async function cadastrarLinha() {
  const nome = $('novaLinhaNome')?.value.trim();
  const tensao = Number($('novaLinhaTensao')?.value);

  if (!nome || !Number.isFinite(tensao) || tensao <= 0) {
    mensagem(
      'novaLinhaMsg',
      'Informe o nome e a tensão nominal da linha.',
      true
    );
    return;
  }

  if (!administrador()) {
    mensagem(
      'novaLinhaMsg',
      'Somente o administrador pode cadastrar linhas.',
      true
    );
    return;
  }

  if (!(await verificarConexaoServidor(true))) {
    mensagem(
      'novaLinhaMsg',
      'Sem conexão com o servidor Supabase.',
      true
    );
    return;
  }

  const { data: existente, error: erroBusca } =
    await supabase
      .from('linhas_transmissao')
      .select('id,nome')
      .eq('nome', nome)
      .maybeSingle();

  if (erroBusca) {
    mensagem('novaLinhaMsg', erroBusca.message, true);
    return;
  }

  if (existente) {
    $('linha').value = existente.nome;

    mensagem(
      'novaLinhaMsg',
      'Esta linha já está cadastrada.'
    );
    return;
  }

  const { data, error } = await supabase
    .from('linhas_transmissao')
    .insert({
      nome,
      tensao_kv: tensao
    })
    .select('id,nome,tensao_kv')
    .single();

  if (error) {
    mensagem('novaLinhaMsg', error.message, true);
    return;
  }

  $('linha').value = data.nome;
  $('novaLinhaNome').value = '';
  $('novaLinhaTensao').value = '';

  mensagem(
    'novaLinhaMsg',
    'Linha cadastrada com sucesso.'
  );
}

/* =====================================================
   CADASTRAR E EDITAR ESTRUTURAS
===================================================== */

function limparFormularioEstrutura() {
  $('towerForm')?.reset();

  estruturaEditando = null;

  if ($('towerFormTitle')) {
    $('towerFormTitle').textContent = 'Cadastrar estrutura';
  }

  if ($('saveTowerBtn')) {
    $('saveTowerBtn').textContent = 'Salvar estrutura';
  }

  if ($('cancelTowerEditBtn')) {
    $('cancelTowerEditBtn').hidden = true;
  }
}

async function iniciarEdicaoEstrutura(estrutura) {
  if (!administrador()) return;

  if (!(await verificarConexaoServidor(true))) {
    alert(
      'É necessário estar conectado ao servidor para editar estruturas.'
    );
    return;
  }

  estruturaEditando = estrutura;

  $('towerFormTitle').textContent =
    `Editar estrutura ${estrutura.numero}`;

  $('numero').value = estrutura.numero ?? '';
  $('linha').value = estrutura.linhas_transmissao?.nome || '';
  $('tipo').value = estrutura.tipo || '';
  $('lat').value = estrutura.latitude ?? '';
  $('lon').value = estrutura.longitude ?? '';

  $('saveTowerBtn').textContent = 'Salvar alterações';
  $('cancelTowerEditBtn').hidden = false;

  $('detailPanel').hidden = true;
  $('app').hidden = false;

  ocultarTelasInternas();
  $('towerFormPanel').hidden = false;

  $('towerForm').scrollIntoView({
    behavior: 'smooth'
  });
}

async function salvarEstrutura(evento) {
  evento.preventDefault();

  if (!administrador()) {
    mensagem(
      'formMsg',
      'Somente o administrador pode cadastrar ou editar estruturas.',
      true
    );
    return;
  }

  const numero = $('numero').value.trim();
  const nomeLinha = $('linha').value.trim();
  const tipo = $('tipo').value;

  const latitude = Number($('lat').value);
  const longitude = Number($('lon').value);

  if (
    !numero ||
    !nomeLinha ||
    !tipo ||
    $('lat').value === '' ||
    $('lon').value === ''
  ) {
    mensagem(
      'formMsg',
      'Preencha número, linha, tipo, latitude e longitude.',
      true
    );
    return;
  }

  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    mensagem(
      'formMsg',
      'Coordenadas inválidas. Confira latitude e longitude.',
      true
    );
    return;
  }

  if (!(await verificarConexaoServidor(true))) {
    mensagem(
      'formMsg',
      'Sem conexão com o servidor. Não é possível salvar estruturas offline.',
      true
    );
    return;
  }

  const { data: linha, error: erroLinha } =
    await supabase
      .from('linhas_transmissao')
      .select('id')
      .eq('nome', nomeLinha)
      .maybeSingle();

  if (erroLinha) {
    mensagem('formMsg', erroLinha.message, true);
    return;
  }

  if (!linha) {
    mensagem(
      'formMsg',
      'Linha não cadastrada. Cadastre a linha antes de salvar a estrutura.',
      true
    );
    return;
  }

  const registro = {
    numero,
    tipo,
    latitude,
    longitude,
    linha_id: linha.id
  };

  const resultado = estruturaEditando
    ? await supabase
        .from('estruturas')
        .update(registro)
        .eq('id', estruturaEditando.id)
    : await supabase
        .from('estruturas')
        .insert(registro);

  if (resultado.error) {
    mensagem('formMsg', resultado.error.message, true);
    return;
  }

  mensagem(
    'formMsg',
    estruturaEditando
      ? 'Estrutura atualizada com sucesso.'
      : 'Estrutura cadastrada com sucesso.'
  );

  limparFormularioEstrutura();

  await carregarEstruturas();
}

/* =====================================================
   GPS
===================================================== */

function usarGPS() {
  if (!navigator.geolocation) {
    mensagem('formMsg', 'GPS não disponível neste navegador.', true);
    return;
  }

  mensagem('formMsg', 'Obtendo localização...');

  navigator.geolocation.getCurrentPosition(
    pos => {
      $('lat').value = pos.coords.latitude;
      $('lon').value = pos.coords.longitude;

      mensagem('formMsg', 'Localização obtida.');
    },
    erro => {
      mensagem(
        'formMsg',
        `Erro ao obter GPS: ${erro.message}`,
        true
      );
    },
    {
      enableHighAccuracy: true,
      timeout: 20000
    }
  );
}

/* =====================================================
   FOTOGRAFIAS
===================================================== */

async function carregarFotografias() {
  if (!administrador() || !estruturaAtual) return;

  if (!(await verificarConexaoServidor())) {
    mensagem(
      'photoMsg',
      'Fotografias precisam de conexão com o servidor.'
    );
    return;
  }

  const { data, error } = await supabase
    .from('fotos_estruturas')
    .select('*')
    .eq('estrutura_id', estruturaAtual.id)
    .order('criado_em', { ascending: false });

  if (error) {
    mensagem(
      'photoMsg',
      /failed to fetch/i.test(error.message)
        ? 'Fotografias precisam de conexão com o servidor.'
        : error.message,
      true
    );
    return;
  }

  const galeria = $('photoGallery');
  galeria.replaceChildren();

  for (const foto of data || []) {
    const { data: urlData, error: erroUrl } =
      await supabase.storage
        .from(BUCKET)
        .createSignedUrl(foto.caminho_arquivo, 3600);

    if (erroUrl) continue;

    const bloco = document.createElement('div');
    bloco.className = 'photo-item';

    const imagem = document.createElement('img');
    imagem.src = urlData.signedUrl;
    imagem.alt = foto.nome_arquivo || 'Fotografia da estrutura';
    imagem.style.display = 'block';
    imagem.style.width = '100%';
    imagem.style.maxHeight = '320px';
    imagem.style.objectFit = 'contain';
    imagem.loading = 'lazy';

    const nome = criarElemento(
      'p',
      foto.nome_arquivo || 'Fotografia'
    );

    const excluir = criarElemento(
      'button',
      'Excluir fotografia',
      'danger'
    );

    excluir.type = 'button';

    excluir.addEventListener('click', () => {
      excluirFotografia(foto);
    });

    bloco.append(imagem, nome, excluir);
    galeria.appendChild(bloco);
  }

  if (!data?.length) {
    galeria.textContent = 'Nenhuma fotografia cadastrada.';
  }
}

async function enviarFotografias() {
  if (!administrador() || !estruturaAtual) return;

  const arquivos = [...($('photoInput')?.files || [])];

  if (!arquivos.length) {
    mensagem(
      'photoMsg',
      'Selecione pelo menos uma fotografia.',
      true
    );
    return;
  }

  if (!(await verificarConexaoServidor(true))) {
    try {
      for (const arquivo of arquivos) {
        await salvarPendente({
          localId: crypto.randomUUID(),
          tipo: 'foto',
          estrutura_id: estruturaAtual.id,
          estrutura_numero: estruturaAtual.numero,
          arquivo
        });
      }
    } catch (erro) {
      mensagem('photoMsg', `Não foi possível salvar no aparelho: ${erro.message}`, true);
      return;
    }

    $('photoInput').value = '';
    mensagem(
      'photoMsg',
      'Fotografias salvas neste aparelho. Com internet, toque em Sincronizar agora no menu.'
    );
    await atualizarPainelSincronizacao();
    return;
  }

  mensagem('photoMsg', 'Enviando fotografias...');

  for (const arquivo of arquivos) {
    const caminho =
      `${pastaEstrutura(estruturaAtual.id)}/GERAL/${Date.now()}-${crypto.randomUUID()}-${arquivo.name}`;

    const { error: erroUpload } =
      await supabase.storage
        .from(BUCKET)
        .upload(caminho, arquivo);

    if (erroUpload) {
      mensagem('photoMsg', erroUpload.message, true);
      return;
    }

    const { error: erroRegistro } =
      await supabase
        .from('fotos_estruturas')
        .insert({
          estrutura_id: estruturaAtual.id,
          nome_arquivo: arquivo.name,
          caminho_arquivo: caminho
        });

    if (erroRegistro) {
      await supabase.storage.from(BUCKET).remove([caminho]);

      mensagem('photoMsg', erroRegistro.message, true);
      return;
    }
  }

  $('photoInput').value = '';

  mensagem('photoMsg', 'Fotografias enviadas com sucesso.');

  await carregarFotografias();
}

async function excluirFotografia(foto) {
  if (!administrador()) return;

  if (!confirm(`Deseja excluir a fotografia "${foto.nome_arquivo}"?`)) {
    return;
  }

  const { error: erroRegistro } = await supabase
    .from('fotos_estruturas')
    .delete()
    .eq('id', foto.id);

  if (erroRegistro) {
    mensagem('photoMsg', erroRegistro.message, true);
    return;
  }

  const { error: erroArquivo } = await supabase.storage
    .from(BUCKET)
    .remove([foto.caminho_arquivo]);

  if (erroArquivo) {
    console.warn(
      'Registro excluído, mas o arquivo não foi removido:',
      erroArquivo
    );
  }

  mensagem('photoMsg', 'Fotografia excluída.');

  await carregarFotografias();
}

/* =====================================================
   INSPEÇÕES - CAMPOS POR CATEGORIA
===================================================== */

function criarCamposCategorias() {
  const container = $('categoryFields');

  if (!container || container.dataset.criado === 'sim') {
    return;
  }

  container.dataset.criado = 'sim';
  container.replaceChildren();

  CATEGORIAS.forEach(categoria => {
    const grupo = document.createElement('div');
    grupo.className = 'category-card';

    const titulo = criarElemento('h3', categoria);

    const labelCondicao = criarElemento('label', 'Condição');

    const condicao = document.createElement('select');
    condicao.name = `condicao-${categoria}`;
    condicao.required = true;

    const selecione = criarElemento(
      'option',
      'Selecione a condição'
    );

    selecione.value = '';

    condicao.appendChild(selecione);

    ['Boa', 'Regular', 'Ruim', 'Crítica'].forEach(valor => {
      const opcao = criarElemento('option', valor);
      opcao.value = valor;
      condicao.appendChild(opcao);
    });

    const labelDescricao = criarElemento(
      'label',
      'Descrição e anomalias'
    );

    const descricao = document.createElement('textarea');
    descricao.name = `descricao-${categoria}`;
    descricao.placeholder =
      `Descreva observações de ${categoria.toLowerCase()}`;

    const labelFoto = criarElemento(
      'label',
      'Fotografias da categoria'
    );

    const foto = document.createElement('input');
    foto.type = 'file';
    foto.name = `foto-${categoria}`;
    foto.accept = 'image/*';
    foto.multiple = true;

    grupo.append(
      titulo,
      labelCondicao,
      condicao,
      labelDescricao,
      descricao,
      labelFoto,
      foto
    );

    container.appendChild(grupo);
  });
}

function limparFormularioInspecao() {
  $('inspectionForm')?.reset();

  inspecaoEditando = null;

  if ($('inspectionFormTitle')) {
    $('inspectionFormTitle').textContent = 'Nova inspeção';
  }

  if ($('saveInspectionBtn')) {
    $('saveInspectionBtn').textContent = 'Salvar inspeção';
  }

  if ($('cancelInspectionBtn')) {
    $('cancelInspectionBtn').hidden = true;
  }
}

async function salvarInspecao(evento) {
  evento.preventDefault();

  if (!administrador() || !estruturaAtual) {
    mensagem(
      'inspectionMsg',
      'Apenas o administrador pode registrar inspeções.',
      true
    );
    return;
  }

  const dataInspecao =
    $('inspectionDate')?.value ||
    new Date().toISOString().slice(0, 10);

  const responsavel =
    $('inspectionResponsible')?.value.trim() || '';

  const condicaoGeral =
    $('inspectionCondition')?.value || '';

  const anomaliasGerais =
    $('inspectionAnomalies')?.value.trim() || '';

  const servico =
    $('inspectionServices')?.value.trim() || '';

  const observacao =
    $('inspectionNotes')?.value.trim() || '';

  if (!responsavel) {
    mensagem(
      'inspectionMsg',
      'Informe o responsável pela inspeção.',
      true
    );
    return;
  }

  const itens = CATEGORIAS.map(categoria => {
    const condicao = document.querySelector(
      `[name="condicao-${categoria}"]`
    )?.value || '';

    const descricao = document.querySelector(
      `[name="descricao-${categoria}"]`
    )?.value.trim() || '';

    const fotos = [
      ...(document.querySelector(
        `[name="foto-${categoria}"]`
      )?.files || [])
    ];

    return {
      categoria,
      condicao,
      descricao,
      fotos
    };
  });

  if (itens.some(item => !item.condicao)) {
    mensagem(
      'inspectionMsg',
      'Selecione a condição de todas as categorias.',
      true
    );
    return;
  }

  const registro = {
    localId:
      inspecaoEditando?.localId ||
      crypto.randomUUID(),

    estrutura_id: estruturaAtual.id,
    estrutura_numero: estruturaAtual.numero,
    data_inspecao: dataInspecao,
    servico,
    observacao,
    itens: itens.map(({ categoria, condicao, descricao }) => ({
      categoria,
      condicao,
      descricao
    })),
    criado_em: new Date().toISOString(),
    usuario_email: usuarioAtual?.email || '',
    responsavel,
    condicao_geral: condicaoGeral,
    anomalias_gerais: anomaliasGerais
  };

  registro.itens = itens; // inclui as fotos na fila offline

  if (!inspecaoEditando) {
    try {
      await salvarPendente(registro);
    } catch (erro) {
      mensagem('inspectionMsg', `Não foi possível salvar: ${erro.message}`, true);
      return;
    }

    limparFormularioInspecao();
    mensagem('inspectionMsg', 'Inspeção salva neste aparelho. Aguardando envio.');

    if (await verificarConexaoServidor(true)) {
      await sincronizarAgora();

      const fila = await buscarPendentes();

      if (!fila.some(p => p.localId === registro.localId)) {
        mensagem('inspectionMsg', 'Inspeção salva e enviada com sucesso.');
      }
    }

    await atualizarPainelSincronizacao();
    await carregarInspecoes();
    return;
  }

  if (!(await verificarConexaoServidor(true))) {
    mensagem('inspectionMsg', 'Editar inspeção exige internet.', true);
    return;
  }

  let inspecaoId = inspecaoEditando?.id;

  if (inspecaoId) {
    const { error } = await supabase
      .from('inspecoes')
      .update({
        data_inspecao: dataInspecao,
        servico,
        observacao,
        responsavel,
        condicao_geral: condicaoGeral,
        anomalias_gerais: anomaliasGerais
      })
      .eq('id', inspecaoId);

    if (error) {
      mensagem('inspectionMsg', error.message, true);
      return;
    }

    await supabase
      .from('itens_inspecao')
      .delete()
      .eq('inspecao_id', inspecaoId);

  } else {
    const { data, error } = await supabase
      .from('inspecoes')
      .insert({
        estrutura_id: estruturaAtual.id,
        data_inspecao: dataInspecao,
        servico,
        observacao,
        responsavel,
        condicao_geral: condicaoGeral,
        anomalias_gerais: anomaliasGerais,
        usuario_email: usuarioAtual?.email || ''
      })
      .select('id')
      .single();

    if (error) {
      mensagem('inspectionMsg', error.message, true);
      return;
    }

    inspecaoId = data.id;
  }

  for (const item of itens) {
    const { data: itemCriado, error } = await supabase
      .from('itens_inspecao')
      .insert({
        inspecao_id: inspecaoId,
        categoria: item.categoria,
        condicao: item.condicao,
        descricao: item.descricao
      })
      .select('id')
      .single();

    if (error) {
      mensagem('inspectionMsg', error.message, true);
      return;
    }

    for (const arquivo of item.fotos) {
      const caminho =
        `${pastaCategoria(estruturaAtual.id, item.categoria)}/${inspecaoId}-${crypto.randomUUID()}-${arquivo.name}`;

      const { error: erroUpload } = await supabase.storage
        .from(BUCKET)
        .upload(caminho, arquivo);

      if (erroUpload) {
        mensagem('inspectionMsg', erroUpload.message, true);
        return;
      }

      const { error: erroFoto } = await supabase
        .from('fotos_inspecoes')
        .insert({
          inspecao_id: inspecaoId,
          item_inspecao_id: itemCriado.id,
          categoria: item.categoria,
          nome_arquivo: arquivo.name,
          caminho_arquivo: caminho
        });

      if (erroFoto) {
        mensagem('inspectionMsg', erroFoto.message, true);
        return;
      }
    }
  }

  mensagem('inspectionMsg', 'Inspeção salva com sucesso.');

  limparFormularioInspecao();

  await carregarInspecoes();
}

/* =====================================================
   HISTÓRICO DE INSPEÇÕES
===================================================== */

async function carregarInspecoes() {
  if (!administrador() || !estruturaAtual) return;

  const area = $('inspectionHistory');

  if (!area) return;

  const chave = `historico-${estruturaAtual.id}`;
  let salvo = [];

  try {
    salvo = JSON.parse(localStorage.getItem(chave) || '[]');
  } catch (erro) {
    console.warn('Histórico local ilegível:', erro);
  }

  let data = salvo;

  if (await verificarConexaoServidor()) {
    const resposta = await supabase
      .from('inspecoes')
      .select(`
        id,
        estrutura_id,
        data_inspecao,
        servico,
        observacao,
        usuario_email,
        responsavel,
        condicao_geral,
        anomalias_gerais,
        created_at,
        itens_inspecao (
          id,
          categoria,
          condicao,
          descricao
        )
      `)
      .eq('estrutura_id', estruturaAtual.id)
      .order('data_inspecao', { ascending: false });

    if (!resposta.error) {
      data = resposta.data || [];

      try {
        localStorage.setItem(chave, JSON.stringify(data));
      } catch (erro) {
        console.warn('Não foi possível guardar o histórico:', erro);
      }
    }
  }

  area.replaceChildren();

  if (!data?.length) {
    area.textContent = 'Nenhuma inspeção disponível.';
    return;
  }

  for (const inspecao of data) {
    const card = document.createElement('article');
    card.className = 'record inspection-record';

    const titulo = criarElemento(
      'h3',
      `Inspeção — ${inspecao.data_inspecao || 'Sem data'}`
    );

    const servico = criarElemento(
      'p',
      `Serviço: ${inspecao.servico || 'Não informado'}`
    );

    const responsavel = criarElemento(
      'p',
      `Responsável: ${inspecao.responsavel || inspecao.usuario_email || 'Não informado'}`
    );

    const observacao = criarElemento(
      'p',
      `Observações: ${inspecao.observacao || 'Nenhuma'}`
    );

    const condicaoGeral = criarElemento(
      'p',
      `Condição geral: ${inspecao.condicao_geral || 'Não informada'}`
    );

    const anomaliasGerais = criarElemento(
      'p',
      `Anomalias gerais: ${inspecao.anomalias_gerais || 'Nenhuma'}`
    );

    card.append(titulo, servico, responsavel, condicaoGeral, anomaliasGerais, observacao);

    for (const item of inspecao.itens_inspecao || []) {
      const p = criarElemento(
        'p',
        `${item.categoria}: ${item.condicao || 'Não informada'}` +
        `${item.descricao ? ` — ${item.descricao}` : ''}`
      );

      card.appendChild(p);
    }

    const editar = criarElemento(
      'button',
      'Editar inspeção',
      'secondary'
    );

    editar.type = 'button';
    editar.addEventListener('click', () => editarInspecao(inspecao));

    const excluir = criarElemento(
      'button',
      'Excluir inspeção',
      'danger'
    );

    excluir.type = 'button';
    excluir.addEventListener('click', () => excluirInspecao(inspecao));

    const fotos = document.createElement('div');
    card.append(fotos, editar, excluir);
    area.appendChild(card);
    mostrarFotosInspecao(inspecao.id, fotos);
  }
}

async function mostrarFotosInspecao(inspecaoId, area) {
  if (!(await verificarConexaoServidor())) {
    area.textContent = 'Fotos da inspeção disponíveis com internet.';
    return;
  }

  const { data, error } = await supabase
    .from('fotos_inspecoes')
    .select('id,categoria,nome_arquivo,caminho_arquivo')
    .eq('inspecao_id', inspecaoId);

  if (error) {
    area.textContent = `Erro ao carregar fotos: ${error.message}`;
    return;
  }

  for (const foto of data || []) {
    const { data: link, error: erroLink } = await supabase.storage
      .from(BUCKET)
      .createSignedUrl(foto.caminho_arquivo, 3600);

    if (erroLink) continue;

    const bloco = criarElemento('div', undefined, 'photo-item');
    const imagem = document.createElement('img');
    imagem.src = link.signedUrl;
    imagem.alt = foto.nome_arquivo || 'Fotografia da inspeção';
    imagem.loading = 'lazy';
    imagem.style.display = 'block';
    imagem.style.width = '100%';
    imagem.style.maxHeight = '320px';
    imagem.style.objectFit = 'contain';

    const trocar = criarElemento('button', 'Trocar foto', 'secondary');
    trocar.type = 'button';
    trocar.addEventListener('click', () => trocarFotoInspecao(foto));

    const apagar = criarElemento('button', 'Excluir foto', 'danger');
    apagar.type = 'button';
    apagar.addEventListener('click', () => excluirFotoInspecao(foto));

    bloco.append(imagem, criarElemento('p', foto.categoria || ''), trocar, apagar);
    area.appendChild(bloco);
  }
}

function trocarFotoInspecao(foto) {
  if (!administrador()) return;

  const seletor = document.createElement('input');
  seletor.type = 'file';
  seletor.accept = 'image/*';

  seletor.addEventListener('change', async () => {
    const arquivo = seletor.files?.[0];
    if (!arquivo) return;

    const pasta = foto.caminho_arquivo.split('/').slice(0, -1).join('/');
    const novo = `${pasta}/${crypto.randomUUID()}-${arquivo.name}`;
    const arquivos = supabase.storage.from(BUCKET);

    mensagem('inspectionMsg', 'Trocando fotografia...');

    const { error: erroEnvio } = await arquivos.upload(novo, arquivo);

    if (erroEnvio) {
      mensagem('inspectionMsg', erroEnvio.message, true);
      return;
    }

    const { data, error } = await supabase
      .from('fotos_inspecoes')
      .update({ caminho_arquivo: novo, nome_arquivo: arquivo.name })
      .eq('id', foto.id)
      .select('id');

    if (error || !data?.length) {
      await arquivos.remove([novo]);
      mensagem('inspectionMsg', error?.message || 'Sem permissão para trocar a foto.', true);
      return;
    }

    await arquivos.remove([foto.caminho_arquivo]);
    mensagem('inspectionMsg', 'Fotografia trocada.');
    await carregarInspecoes();
  });

  seletor.click();
}

async function excluirFotoInspecao(foto) {
  if (!administrador() || !confirm('Excluir esta fotografia da inspeção?')) return;

  const { data, error } = await supabase
    .from('fotos_inspecoes')
    .delete()
    .eq('id', foto.id)
    .select('id');

  if (error || !data?.length) {
    mensagem('inspectionMsg', error?.message || 'Sem permissão para excluir a foto.', true);
    return;
  }

  await supabase.storage.from(BUCKET).remove([foto.caminho_arquivo]);
  mensagem('inspectionMsg', 'Fotografia excluída.');
  await carregarInspecoes();
}

function editarInspecao(inspecao) {
  if (!administrador()) return;

  inspecaoEditando = inspecao;

  $('inspectionFormTitle').textContent = 'Editar inspeção';
  $('saveInspectionBtn').textContent = 'Salvar alterações';
  $('cancelInspectionBtn').hidden = false;

  if ($('inspectionDate')) {
    $('inspectionDate').value = inspecao.data_inspecao || '';
  }

  if ($('inspectionResponsible')) {
    $('inspectionResponsible').value = inspecao.responsavel || '';
  }

  if ($('inspectionServices')) {
    $('inspectionServices').value = inspecao.servico || '';
  }

  if ($('inspectionNotes')) {
    $('inspectionNotes').value = inspecao.observacao || '';
  }

  if ($('inspectionCondition')) {
    $('inspectionCondition').value = inspecao.condicao_geral || '';
  }

  if ($('inspectionAnomalies')) {
    $('inspectionAnomalies').value = inspecao.anomalias_gerais || '';
  }

  for (const item of inspecao.itens_inspecao || []) {
    const condicao = document.querySelector(
      `[name="condicao-${item.categoria}"]`
    );

    const descricao = document.querySelector(
      `[name="descricao-${item.categoria}"]`
    );

    if (condicao) condicao.value = item.condicao || '';
    if (descricao) descricao.value = item.descricao || '';
  }

  $('inspectionForm').scrollIntoView({
    behavior: 'smooth'
  });
}

async function excluirInspecao(inspecao) {
  if (!administrador()) return;

  if (
    !confirm(
      `Deseja excluir a inspeção de ${inspecao.data_inspecao || 'data não informada'}?`
    )
  ) {
    return;
  }

  const { data: fotos, error: erroFotos } = await supabase
    .from('fotos_inspecoes')
    .select('caminho_arquivo')
    .eq('inspecao_id', inspecao.id);

  if (erroFotos) {
    alert(erroFotos.message);
    return;
  }

  const caminhos = (fotos || [])
    .map(f => f.caminho_arquivo)
    .filter(Boolean);

  if (caminhos.length) {
    const { error } = await supabase.storage
      .from(BUCKET)
      .remove(caminhos);

    if (error) {
      console.warn('Não foi possível remover todas as fotos:', error);
    }
  }

  const { error: erroExcluirFotos } = await supabase
    .from('fotos_inspecoes')
    .delete()
    .eq('inspecao_id', inspecao.id);

  if (erroExcluirFotos) {
    alert(erroExcluirFotos.message);
    return;
  }

  const { error: erroItens } = await supabase
    .from('itens_inspecao')
    .delete()
    .eq('inspecao_id', inspecao.id);

  if (erroItens) {
    alert(erroItens.message);
    return;
  }

  const { error } = await supabase
    .from('inspecoes')
    .delete()
    .eq('id', inspecao.id);

  if (error) {
    alert(error.message);
    return;
  }

  mensagem('inspectionMsg', 'Inspeção excluída.');

  await carregarInspecoes();
}

/* =====================================================
   PAINEL DE SINCRONIZAÇÃO
===================================================== */

function criarPainelSincronizacao() {
  let painel = $('syncPanel');

  if (painel) return;

  painel = document.createElement('section');

  painel.id = 'syncPanel';
  painel.className = 'panel sync-panel';
  painel.hidden = true;

  const titulo = criarElemento('h2', 'Sincronização');

  const descricao = criarElemento(
    'p',
    'Gerencie os dados que aguardam sincronização com o servidor.',
    'muted-dark'
  );

  const status = document.createElement('div');
  status.className = 'sync-status';

  const conexao = criarElemento('p', '');
  conexao.id = 'syncConnectionStatus';

  const contadorArea = document.createElement('p');

  const contador = criarElemento('strong', '0');
  contador.id = 'pendingCount';

  const rotulo = criarElemento('span', ' itens pendentes');

  contadorArea.append(contador, rotulo);

  const ultima = document.createElement('p');
  ultima.id = 'lastSyncDate';

  status.append(conexao, contadorArea, ultima);

  const botao = criarElemento('button', 'Sincronizar agora');
  botao.type = 'button';
  botao.id = 'syncNowBtn';
  botao.addEventListener('click', sincronizarAgora);

  const retorno = criarElemento('p', '', 'msg');
  retorno.id = 'syncMsg';

  const voltar = criarElemento('button', 'Voltar', 'secondary');
  voltar.type = 'button';
  voltar.addEventListener('click', voltarParaCadastro);

  const organizar = criarElemento('button', 'Organizar fotos', 'secondary');
  organizar.type = 'button';
  organizar.addEventListener('click', organizarFotos);

  painel.append(
    titulo,
    descricao,
    status,
    botao,
    organizar,
    retorno,
    voltar
  );

  $('app').appendChild(painel);
}

function atualizarDataUltimaSincronizacao() {
  const data = obterUltimaSincronizacao();

  const texto = data
    ? `Última sincronização: ${formatarDataHora(data)}`
    : 'Última sincronização: ainda não realizada';

  if ($('lastSyncDate')) {
    $('lastSyncDate').textContent = texto;
  }

  if ($('settingsLastSync')) {
    $('settingsLastSync').textContent = texto;
  }
}

async function atualizarPainelSincronizacao() {
  criarPainelSincronizacao();

  try {
    const pendentes = await buscarPendentes();

    if ($('pendingCount')) {
      $('pendingCount').textContent = String(pendentes.length);
    }

    if ($('syncConnectionStatus')) {
      $('syncConnectionStatus').textContent =
        servidorDisponivelCache
          ? 'Servidor conectado'
          : 'Sem conexão com o servidor';
    }

    const botao = $('syncNowBtn');

    if (botao) {
      botao.disabled =
        !servidorDisponivelCache || pendentes.length === 0;
    }

    atualizarDataUltimaSincronizacao();

    if (!pendentes.length) {
      mensagem('syncMsg', 'Nenhum item pendente.');
    }

  } catch (erro) {
    console.warn('Não foi possível consultar a fila offline:', erro);

    mensagem(
      'syncMsg',
      'Não foi possível consultar as inspeções pendentes.',
      true
    );
  }
}

async function enviarRegistro(r) {
  const ok = ({ data, error }) => {
    if (error) throw error;
    return data;
  };

  if (r.tipo === 'foto') {
    const caminho = `${pastaEstrutura(r.estrutura_id, r.estrutura_numero)}/GERAL/${r.localId}-${r.arquivo.name}`;

    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(caminho, r.arquivo);

    // o arquivo pode já ter subido numa tentativa anterior
    if (error && !/already exists|duplicate/i.test(error.message)) throw error;

    const existentes = ok(await supabase
      .from('fotos_estruturas')
      .select('id')
      .eq('caminho_arquivo', caminho));

    if (!existentes.length) {
      ok(await supabase.from('fotos_estruturas').insert({
        estrutura_id: r.estrutura_id,
        nome_arquivo: r.arquivo.name,
        caminho_arquivo: caminho
      }));
    }

    return;
  }

  if (!r.remoteId) {
    r.remoteId = ok(await supabase.from('inspecoes').insert({
      estrutura_id: r.estrutura_id,
      data_inspecao: r.data_inspecao,
      servico: r.servico,
      observacao: r.observacao,
      responsavel: r.responsavel,
      condicao_geral: r.condicao_geral,
      anomalias_gerais: r.anomalias_gerais,
      usuario_email: r.usuario_email
    }).select('id').single()).id;

    await salvarPendente(r);
  } else {
    // limpa um envio que parou no meio
    ok(await supabase.from('inspecoes').update({
      condicao_geral: r.condicao_geral,
      anomalias_gerais: r.anomalias_gerais
    }).eq('id', r.remoteId));
    ok(await supabase.from('fotos_inspecoes').delete().eq('inspecao_id', r.remoteId));
    ok(await supabase.from('itens_inspecao').delete().eq('inspecao_id', r.remoteId));
  }

  for (const item of r.itens || []) {
    const criado = ok(await supabase.from('itens_inspecao').insert({
      inspecao_id: r.remoteId,
      categoria: item.categoria,
      condicao: item.condicao,
      descricao: item.descricao
    }).select('id').single());

    for (const arquivo of item.fotos || []) {
      const caminho =
        `${pastaCategoria(r.estrutura_id, item.categoria, r.estrutura_numero)}/${r.remoteId}-${crypto.randomUUID()}-${arquivo.name}`;

      ok(await supabase.storage.from(BUCKET).upload(caminho, arquivo));
      ok(await supabase.from('fotos_inspecoes').insert({
        inspecao_id: r.remoteId,
        item_inspecao_id: criado.id,
        categoria: item.categoria,
        nome_arquivo: arquivo.name,
        caminho_arquivo: caminho
      }));
    }
  }
}

// reorganiza as fotos antigas: Estrutura NNN / CATEGORIA / arquivo
async function organizarFotos() {
  if (!administrador()) return;

  if (!(await verificarConexaoServidor(true)) || !estruturas.length) {
    mensagem('syncMsg', 'Conecte-se e abra a lista de estruturas antes.', true);
    return;
  }

  mensagem('syncMsg', 'Organizando fotos...');

  let movidas = 0;
  const falhas = [];
  const arquivos = supabase.storage.from(BUCKET);

  async function mover(tabela, foto, pasta) {
    const antigo = foto.caminho_arquivo;
    const novo = `${pasta}/${antigo.split('/').pop()}`;

    if (antigo === novo) return;

    const { error } = await arquivos.move(antigo, novo);

    if (error) {
      falhas.push(error.message);
      return;
    }

    const { data, error: erroRegistro } = await supabase
      .from(tabela)
      .update({ caminho_arquivo: novo })
      .eq('id', foto.id)
      .select('id');

    if (erroRegistro || !data?.length) {
      await arquivos.move(novo, antigo);
      falhas.push(erroRegistro?.message || `sem permissão em ${tabela}`);
      return;
    }

    movidas++;
  }

  try {
    const gerais = await supabase
      .from('fotos_estruturas')
      .select('id,estrutura_id,caminho_arquivo');
    const inspecoes = await supabase.from('inspecoes').select('id,estrutura_id');
    const detalhes = await supabase
      .from('fotos_inspecoes')
      .select('id,inspecao_id,categoria,caminho_arquivo');

    const erro = gerais.error || inspecoes.error || detalhes.error;
    if (erro) throw erro;

    for (const foto of gerais.data) {
      await mover('fotos_estruturas', foto, `${pastaEstrutura(foto.estrutura_id)}/GERAL`);
    }

    for (const foto of detalhes.data) {
      const inspecao = inspecoes.data.find(i => i.id === foto.inspecao_id);
      if (!inspecao) continue;

      await mover(
        'fotos_inspecoes',
        foto,
        pastaCategoria(inspecao.estrutura_id, foto.categoria || 'Geral')
      );
    }

    mensagem(
      'syncMsg',
      `${movidas} foto(s) organizada(s).` +
      (falhas.length ? ` ${falhas.length} falha(s): ${falhas[0]}` : ''),
      falhas.length > 0
    );
  } catch (erro) {
    mensagem('syncMsg', `Erro ao organizar: ${erro.message}`, true);
  }
}

async function sincronizarAgora() {
  const botao = $('syncNowBtn');

  if (botao?.textContent === 'Sincronizando...') return;

  if (botao) {
    botao.disabled = true;
    botao.textContent = 'Sincronizando...';
  }

  let sincronizacaoConcluida = false;

  try {
    if (!(await verificarConexaoServidor(true))) {
      mensagem(
        'syncMsg',
        'Sem conexão com o servidor. As inspeções continuam salvas neste aparelho.',
        true
      );
      return;
    }

    const pendentes = await buscarPendentes();

    if (!pendentes.length) {
      registrarSincronizacao();

      mensagem(
        'syncMsg',
        'Sincronização concluída. Não havia itens pendentes.'
      );

      sincronizacaoConcluida = true;
      return;
    }

    mensagem(
      'syncMsg',
      `Enviando ${pendentes.length} item(ns)...`
    );

    let enviadas = 0;

    for (const registro of pendentes) {
      await enviarRegistro(registro);
      await excluirPendente(registro.localId);
      enviadas++;
    }

    if (enviadas === pendentes.length) {
      registrarSincronizacao();
      sincronizacaoConcluida = true;

      mensagem(
        'syncMsg',
        `${enviadas} item(ns) sincronizado(s) com sucesso.`
      );

    } else if (enviadas > 0) {
      mensagem(
        'syncMsg',
        `${enviadas} item(ns) sincronizado(s). Alguns continuam pendentes.`,
        true
      );
    }

  } catch (erro) {
    console.error('Erro na sincronização:', erro);

    mensagem(
      'syncMsg',
      `Erro na sincronização: ${erro.message}`,
      true
    );

  } finally {
    if (botao) {
      botao.textContent = 'Sincronizar agora';
    }

    await atualizarPainelSincronizacao();
    atualizarDataUltimaSincronizacao();

    if (sincronizacaoConcluida) {
      atualizarInformacoesConfiguracoes();
    }
  }
}

async function sincronizarAutomaticamente() {
  if (!administrador()) return;

  try {
    if (!(await verificarConexaoServidor(true))) return;
    if (!(await buscarPendentes()).length) return;

    await sincronizarAgora();

    if (estruturaAtual) {
      await carregarFotografias();
      await carregarInspecoes();
    }
  } catch (erro) {
    console.warn('Falha na sincronização automática:', erro);
  }
}

/* =====================================================
   CONFIGURAÇÕES
===================================================== */

function criarPainelConfiguracoes() {
  let painel = $('settingsPanel');

  if (!painel) return;

  if ($('settingsDetailsCreated')) return;

  const marcador = document.createElement('div');
  marcador.id = 'settingsDetailsCreated';

  const tituloAparencia = criarElemento('h3', 'Aparência');
  const textoAparencia = criarElemento(
    'p',
    'Escolha como o aplicativo será exibido neste aparelho.',
    'muted-dark'
  );

  const temaLinha = document.createElement('div');
  temaLinha.className = 'setting-row';

  const temaTexto = criarElemento('span', 'Ativar modo escuro');

  const tema = document.createElement('input');
  tema.type = 'checkbox';
  tema.id = 'alternarTema';
  tema.style.width = '24px';
  tema.style.height = '24px';
  tema.style.margin = '0';

  temaLinha.append(temaTexto, tema);

  tema.addEventListener('change', evento => {
    aplicarTema(evento.target.checked ? 'escuro' : 'claro');
  });

  const divisor1 = document.createElement('div');
  divisor1.className = 'divider';

  const tituloConexao = criarElemento('h3', 'Conexão');
  const conexao = criarElemento('p', '', 'muted-dark');
  conexao.id = 'settingsConnection';

  const tituloVersao = criarElemento('h3', 'Aplicativo');
  const versao = criarElemento(
    'p',
    `Versão ${VERSAO_APP}`,
    'muted-dark'
  );

  const tituloArmazenamento = criarElemento(
    'h3',
    'Armazenamento neste aparelho'
  );

  const armazenamento = criarElemento(
    'p',
    'Consultando espaço disponível...',
    'muted-dark'
  );
  armazenamento.id = 'settingsStorage';

  const estruturasLocais = criarElemento('p', '', 'muted-dark');
  estruturasLocais.id = 'settingsLocalStructures';

  const pendencias = criarElemento('p', '', 'muted-dark');
  pendencias.id = 'settingsPending';

  const divisor2 = document.createElement('div');
  divisor2.className = 'divider';

  const tituloSincronizacao = criarElemento(
    'h3',
    'Sincronização'
  );

  const ultima = criarElemento('p', '', 'muted-dark');
  ultima.id = 'settingsLastSync';

  const atualizar = criarElemento(
    'button',
    'Atualizar informações',
    'secondary'
  );

  atualizar.type = 'button';
  atualizar.addEventListener('click', atualizarInformacoesConfiguracoes);

  const voltar = criarElemento('button', 'Voltar', 'secondary');
  voltar.type = 'button';
  voltar.addEventListener('click', voltarParaCadastro);

  painel.append(
    marcador,
    tituloAparencia,
    textoAparencia,
    temaLinha,
    divisor1,
    tituloConexao,
    conexao,
    tituloVersao,
    versao,
    tituloArmazenamento,
    armazenamento,
    estruturasLocais,
    pendencias,
    divisor2,
    tituloSincronizacao,
    ultima,
    atualizar,
    voltar
  );

  configurarTema();
}

function aplicarTema(tema) {
  const escuro = tema === 'escuro';

  document.body.classList.toggle('tema-escuro', escuro);

  try {
    localStorage.setItem(CHAVE_TEMA, escuro ? 'escuro' : 'claro');
  } catch (erro) {
    console.warn('Não foi possível salvar a preferência de tema:', erro);
  }

  if ($('alternarTema')) {
    $('alternarTema').checked = escuro;
  }
}

function configurarTema() {
  let temaSalvo = 'claro';

  try {
    temaSalvo = localStorage.getItem(CHAVE_TEMA) || 'claro';
  } catch (erro) {
    console.warn('Não foi possível ler a preferência de tema:', erro);
  }

  aplicarTema(temaSalvo);
}

async function atualizarInformacoesConfiguracoes() {
  if ($('settingsConnection')) {
    $('settingsConnection').textContent =
      servidorDisponivelCache
        ? 'Conectado ao servidor'
        : 'Sem conexão com o servidor';
  }

  atualizarDataUltimaSincronizacao();

  if ($('settingsLocalStructures')) {
    $('settingsLocalStructures').textContent =
      `Estruturas carregadas neste aparelho: ${estruturas.length}`;
  }

  try {
    const pendentes = await buscarPendentes();

    if ($('settingsPending')) {
      $('settingsPending').textContent =
        `Itens aguardando envio: ${pendentes.length}`;
    }
  } catch {
    if ($('settingsPending')) {
      $('settingsPending').textContent =
        'Não foi possível consultar a fila de sincronização.';
    }
  }

  if (navigator.storage?.estimate) {
    try {
      const estimativa = await navigator.storage.estimate();

      const usado = estimativa.usage || 0;
      const quota = estimativa.quota || 0;

      const formatarBytes = bytes => {
        if (bytes < 1024) return `${bytes} bytes`;
        if (bytes < 1024 * 1024) {
          return `${(bytes / 1024).toFixed(1)} KB`;
        }
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
      };

      if ($('settingsStorage')) {
        $('settingsStorage').textContent =
          `Utilizado: ${formatarBytes(usado)} de ${formatarBytes(quota)}.`;
      }

    } catch (erro) {
      console.warn('Falha ao consultar armazenamento:', erro);

      if ($('settingsStorage')) {
        $('settingsStorage').textContent =
          'Informações de armazenamento indisponíveis.';
      }
    }
  } else if ($('settingsStorage')) {
    $('settingsStorage').textContent =
      'Este navegador não fornece estimativa de armazenamento.';
  }
}

/* =====================================================
   PERFIL DO USUÁRIO
===================================================== */

function criarPainelPerfil() {
  let painel = $('profilePanel');

  if (painel) return;

  painel = document.createElement('section');

  painel.id = 'profilePanel';
  painel.className = 'panel profile-panel';
  painel.hidden = true;

  const titulo = criarElemento('h2', 'Meu perfil');

  const nomeLabel = criarElemento('strong', 'Nome de usuário');

  const nome = criarElemento('p', '');
  nome.id = 'profileName';

  const emailLabel = criarElemento('strong', 'E-mail');

  const email = criarElemento('p', '');
  email.id = 'profileEmail';

  const statusLabel = criarElemento('strong', 'Status da conta');

  const status = criarElemento('p', '');
  status.id = 'profileConnection';

  const tipoLabel = criarElemento('strong', 'Tipo de acesso');

  const tipo = criarElemento('p', '');
  tipo.id = 'profileRole';

  const divisor = document.createElement('div');
  divisor.className = 'divider';

  const voltar = criarElemento('button', 'Voltar', 'secondary');
  voltar.type = 'button';
  voltar.addEventListener('click', voltarParaCadastro);

  painel.append(
    titulo,
    nomeLabel,
    nome,
    emailLabel,
    email,
    statusLabel,
    status,
    tipoLabel,
    tipo,
    divisor,
    voltar
  );

  $('app').appendChild(painel);
}

function atualizarPerfil() {
  if (!usuarioAtual) return;

  if ($('profileName')) {
    $('profileName').textContent = nomeUsuario();
  }

  if ($('profileEmail')) {
    $('profileEmail').textContent =
      usuarioAtual.email || 'E-mail não disponível';
  }

  if ($('profileConnection')) {
    $('profileConnection').textContent =
      'Conectado à conta';
  }

  if ($('profileRole')) {
    $('profileRole').textContent = administrador()
      ? 'Administrador'
      : 'Usuário';
  }
}

/* =====================================================
   INICIALIZAÇÃO
===================================================== */

async function iniciarAplicacao() {
  configurarMenu();

  criarCamposCategorias();

  criarPainelSincronizacao();

  criarPainelConfiguracoes();

  criarPainelPerfil();

  configurarCadastroLinhas();

  configurarTema();

  try {
    const {
      data: { session },
      error
    } = await supabase.auth.getSession();

    if (error) throw error;

    if (session?.user) {
      usuarioAtual = session.user;

      mostrarAplicacao();

      await carregarEstruturas();

    } else {
      mostrarLogin();
    }

  } catch (erro) {
    console.warn(
      'Não foi possível recuperar a sessão:',
      erro
    );

    mostrarLogin();
  }

  await verificarConexaoServidor(true);

  await atualizarPainelSincronizacao();
  await atualizarInformacoesConfiguracoes();
  atualizarDataUltimaSincronizacao();
  await sincronizarAutomaticamente();
}

/* =====================================================
   EVENTOS
===================================================== */

$('loginBtn')?.addEventListener('click', entrar);

$('password')?.addEventListener('keydown', evento => {
  if (evento.key === 'Enter') entrar();
});

$('logoutBtn')?.addEventListener('click', sair);

$('towerForm')?.addEventListener('submit', salvarEstrutura);

$('gpsBtn')?.addEventListener('click', usarGPS);

$('cancelTowerEditBtn')?.addEventListener(
  'click',
  limparFormularioEstrutura
);

$('mapBtn')?.addEventListener('click', abrirMapa);

$('backBtn')?.addEventListener('click', voltarLista);

$('uploadPhotoBtn')?.addEventListener(
  'click',
  enviarFotografias
);

$('inspectionForm')?.addEventListener(
  'submit',
  salvarInspecao
);

$('cancelInspectionBtn')?.addEventListener(
  'click',
  limparFormularioInspecao
);

/* =====================================================
   EVENTOS DE REDE
===================================================== */

window.addEventListener('online', async () => {
  await verificarConexaoServidor(true);

  await atualizarPainelSincronizacao();
  await atualizarInformacoesConfiguracoes();
  await sincronizarAutomaticamente();
});

window.addEventListener('offline', async () => {
  servidorDisponivelCache = false;
  ultimaVerificacaoServidor = Date.now();

  atualizarEstadoConexao();

  await atualizarPainelSincronizacao();
  await atualizarInformacoesConfiguracoes();
});

/* =====================================================
   EXECUTAR
===================================================== */

iniciarAplicacao();
