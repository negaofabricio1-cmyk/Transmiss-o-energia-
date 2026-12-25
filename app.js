
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY
} from './config.js';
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

const CATEGORIAS = [
  'Acesso',
  'Aterramento',
  'Fundação',
  'Estrutura',
  'Cabos',
  'Acessórios'
];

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

/* =====================================================
   CONEXÃO
===================================================== */

async function verificarConexaoServidor(forcar = false) {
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
        `${SUPABASE_URL}/auth/v1/health`,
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
      console.warn(
        'Falha ao verificar conexão com Supabase:',
        erro
      );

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

  el.textContent = servidorDisponivelCache
    ? 'CONECTADO'
    : 'MODO OFFLINE';

  el.classList.toggle(
    'is-offline',
    !servidorDisponivelCache
  );
}

/* =====================================================
   BANCO LOCAL E FILA OFFLINE
===================================================== */

function abrirBancoFila() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(
        new Error(
          'Armazenamento local não disponível neste navegador.'
        )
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
    console.warn(
      'Erro ao buscar estruturas locais:',
      erro
    );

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
    console.warn(
      'Erro ao salvar estruturas localmente:',
      erro
    );
  }
}

/* =====================================================
   NAVEGAÇÃO E MENU PRINCIPAL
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

function mostrarTelaPrincipal() {
  $('app').hidden = false;
  $('detailPanel').hidden = true;

  if ($('towerFormPanel')) {
    $('towerFormPanel').hidden = false;
  }

  if ($('recordsPanel')) {
    $('recordsPanel').hidden = true;
  }

  if ($('settingsPanel')) {
    $('settingsPanel').hidden = true;
  }

  if ($('syncPanel')) {
    $('syncPanel').hidden = true;
  }

  estruturaAtual = null;
}

function mostrarEstruturasCadastradas() {
  fecharMenu();

  if (!usuarioAtual) return;

  $('detailPanel').hidden = true;
  $('app').hidden = false;

  $('towerFormPanel').hidden = true;
  $('settingsPanel').hidden = true;

  if ($('syncPanel')) {
    $('syncPanel').hidden = true;
  }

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

  $('towerFormPanel').hidden = true;
  $('recordsPanel').hidden = true;
  $('settingsPanel').hidden = true;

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

  $('towerFormPanel').hidden = true;
  $('recordsPanel').hidden = true;

  if ($('syncPanel')) {
    $('syncPanel').hidden = true;
  }

  $('settingsPanel').hidden = false;

  $('settingsPanel').scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  });
}

function voltarParaCadastro() {
  fecharMenu();

  $('detailPanel').hidden = true;
  $('app').hidden = false;

  $('towerFormPanel').hidden = false;
  $('recordsPanel').hidden = true;
  $('settingsPanel').hidden = true;

  if ($('syncPanel')) {
    $('syncPanel').hidden = true;
  }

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

  configurarPermissoes();
}

function configurarMenu() {
  $('menuBtn')?.addEventListener(
    'click',
    alternarMenu
  );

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
    if (evento.key === 'Escape') {
      fecharMenu();
    }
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
    mensagem(
      'loginMsg',
      'Informe o e-mail e a senha.',
      true
    );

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
      throw new Error(
        'O servidor não retornou os dados do usuário.'
      );
    }

    usuarioAtual = data.user;

    mostrarAplicacao();

    mensagem('loginMsg', '');
    mensagem('formMsg', '');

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

      return;
    }

    console.error(
      'Erro ao consultar estruturas:',
      error
    );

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
    titulo.textContent =
      `Estrutura ${estrutura.numero}`;

    const linha = document.createElement('p');

    linha.textContent =
      estrutura.linhas_transmissao?.nome ||
      'Linha não identificada';

    const tipo = document.createElement('p');
    tipo.textContent = estrutura.tipo || '';

    const abrir = document.createElement('button');

    abrir.type = 'button';
    abrir.textContent = 'Abrir ficha da estrutura';

    abrir.addEventListener('click', () => {
      abrirFicha(estrutura);
    });

    card.append(titulo, linha, tipo, abrir);

    if (administrador()) {
      const editar = document.createElement('button');

      editar.type = 'button';
      editar.className = 'secondary';
      editar.textContent = 'Editar estrutura';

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

    `Linha: ${
      estrutura.linhas_transmissao?.nome ||
      'Não identificada'
    }`,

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
    const p = document.createElement('p');

    p.textContent = texto;

    $('detailInfo').appendChild(p);
  }

  $('photoGallery')?.replaceChildren();

  if ($('inspectionHistory')) {
    $('inspectionHistory').textContent = '';
  }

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

  if (telaAnterior === 'records') {
    $('towerFormPanel').hidden = true;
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

    const titulo = document.createElement('h3');
    titulo.textContent =
      'Cadastrar nova linha de transmissão';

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

  const tensao = Number(
    $('novaLinhaTensao')?.value
  );

  if (
    !nome ||
    !Number.isFinite(tensao) ||
    tensao <= 0
  ) {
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
    $('towerFormTitle').textContent =
      'Cadastrar estrutura';
  }

  if ($('saveTowerBtn')) {
    $('saveTowerBtn').textContent =
      'Salvar estrutura';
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

  $('linha').value =
    estrutura.linhas_transmissao?.nome || '';

  $('tipo').value = estrutura.tipo || '';

  $('lat').value = estrutura.latitude ?? '';

  $('lon').value = estrutura.longitude ?? '';

  $('saveTowerBtn').textContent =
    'Salvar alterações';

  $('cancelTowerEditBtn').hidden = false;

  $('detailPanel').hidden = true;
  $('app').hidden = false;

  $('recordsPanel').hidden = true;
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
    mensagem(
      'formMsg',
      resultado.error.message,
      true
    );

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

function usarGPS() {
  if (!navigator.geolocation) {
    mensagem(
      'formMsg',
      'GPS não disponível neste navegador.',
      true
    );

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
    .order('criado_em', {
      ascending: false
    });

  if (error) {
    mensagem('photoMsg', error.message, true);
    return;
  }

  const galeria = $('photoGallery');

  galeria.replaceChildren();

  for (const foto of data || []) {
    const { data: urlData, error: erroUrl } =
      await supabase.storage
        .from(BUCKET)
        .createSignedUrl(
          foto.caminho_arquivo,
          3600
        );

    if (erroUrl) continue;

    const bloco = document.createElement('div');
    bloco.className = 'photo-item';

    const imagem = document.createElement('img');

    imagem.src = urlData.signedUrl;
    imagem.alt =
      foto.nome_arquivo || 'Fotografia da estrutura';

    imagem.loading = 'lazy';

    const nome = document.createElement('p');
    nome.textContent =
      foto.nome_arquivo || 'Fotografia';

    const excluir = document.createElement('button');

    excluir.type = 'button';
    excluir.className = 'danger';
    excluir.textContent = 'Excluir fotografia';

    excluir.addEventListener('click', () => {
      excluirFotografia(foto);
    });

    bloco.append(imagem, nome, excluir);

    galeria.appendChild(bloco);
  }

  if (!data?.length) {
    galeria.textContent =
      'Nenhuma fotografia cadastrada.';
  }
}

async function enviarFotografias() {
  if (!administrador() || !estruturaAtual) return;

  const arquivos = [
    ...($('photoInput')?.files || [])
  ];

  if (!arquivos.length) {
    mensagem(
      'photoMsg',
      'Selecione pelo menos uma fotografia.',
      true
    );

    return;
  }

  if (!(await verificarConexaoServidor(true))) {
    mensagem(
      'photoMsg',
      'Sem conexão com o servidor.',
      true
    );

    return;
  }

  mensagem(
    'photoMsg',
    'Enviando fotografias...'
  );

  for (const arquivo of arquivos) {
    const caminho =
      `${estruturaAtual.id}/${Date.now()}-${crypto.randomUUID()}-${arquivo.name}`;

    const { error: erroUpload } =
      await supabase.storage
        .from(BUCKET)
        .upload(caminho, arquivo);

    if (erroUpload) {
      mensagem(
        'photoMsg',
        erroUpload.message,
        true
      );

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
      await supabase.storage
        .from(BUCKET)
        .remove([caminho]);

      mensagem(
        'photoMsg',
        erroRegistro.message,
        true
      );

      return;
    }
  }

  $('photoInput').value = '';

  mensagem(
    'photoMsg',
    'Fotografias enviadas com sucesso.'
  );

  await carregarFotografias();
}

async function excluirFotografia(foto) {
  if (!administrador()) return;

  if (
    !confirm(
      `Deseja excluir a fotografia "${foto.nome_arquivo}"?`
    )
  ) {
    return;
  }

  const { error: erroRegistro } =
    await supabase
      .from('fotos_estruturas')
      .delete()
      .eq('id', foto.id);

  if (erroRegistro) {
    mensagem(
      'photoMsg',
      erroRegistro.message,
      true
    );

    return;
  }

  const { error: erroArquivo } =
    await supabase.storage
      .from(BUCKET)
      .remove([foto.caminho_arquivo]);

  if (erroArquivo) {
    console.warn(
      'Registro excluído, mas o arquivo não foi removido:',
      erroArquivo
    );
  }

  mensagem(
    'photoMsg',
    'Fotografia excluída.'
  );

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

    const titulo = document.createElement('h3');
    titulo.textContent = categoria;

    const labelCondicao = document.createElement('label');
    labelCondicao.textContent = 'Condição';

    const condicao = document.createElement('select');

    condicao.name = `condicao-${categoria}`;
    condicao.required = true;

    const selecione = document.createElement('option');

    selecione.value = '';
    selecione.textContent = 'Selecione a condição';

    condicao.appendChild(selecione);

    ['Boa', 'Regular', 'Ruim', 'Crítica'].forEach(valor => {
      const opcao = document.createElement('option');

      opcao.value = valor;
      opcao.textContent = valor;

      condicao.appendChild(opcao);
    });

    const labelDescricao = document.createElement('label');
    labelDescricao.textContent = 'Descrição e anomalias';

    const descricao = document.createElement('textarea');

    descricao.name = `descricao-${categoria}`;

    descricao.placeholder =
      `Descreva observações de ${categoria.toLowerCase()}`;

    const labelFoto = document.createElement('label');
    labelFoto.textContent = 'Fotografias da categoria';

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
    $('inspectionFormTitle').textContent =
      'Nova inspeção';
  }

  if ($('saveInspectionBtn')) {
    $('saveInspectionBtn').textContent =
      'Salvar inspeção';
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

  const conectado =
    await verificarConexaoServidor(true);

  const registro = {
    localId:
      inspecaoEditando?.localId ||
      crypto.randomUUID(),

    estrutura_id: estruturaAtual.id,
    data_inspecao: dataInspecao,
    servico,
    observacao,
    itens: itens.map(
      ({ categoria, condicao, descricao }) => ({
        categoria,
        condicao,
        descricao
      })
    ),
    criado_em: new Date().toISOString(),
    usuario_email: usuarioAtual?.email || '',
    responsavel,
    condicao_geral: condicaoGeral,
    anomalias_gerais: anomaliasGerais
  };

  if (!conectado) {
    try {
      await salvarPendente(registro);

      mensagem(
        'inspectionMsg',
        'Inspeção salva neste aparelho. Será enviada quando houver conexão.'
      );

      limparFormularioInspecao();

      await atualizarPainelSincronizacao();

    } catch (erro) {
      mensagem(
        'inspectionMsg',
        `Não foi possível salvar offline: ${erro.message}`,
        true
      );
    }

    return;
  }

  let inspecaoId = inspecaoEditando?.id;

  if (inspecaoId) {
    const { error } = await supabase
      .from('inspecoes')
      .update({
        data_inspecao: dataInspecao,
        servico,
        observacao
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
    const { data: itemCriado, error } =
      await supabase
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
        `inspecoes/${inspecaoId}/${item.categoria}/${Date.now()}-${crypto.randomUUID()}-${arquivo.name}`;

      const { error: erroUpload } =
        await supabase.storage
          .from(BUCKET)
          .upload(caminho, arquivo);

      if (erroUpload) {
        mensagem(
          'inspectionMsg',
          erroUpload.message,
          true
        );

        return;
      }

      const { error: erroFoto } =
        await supabase
          .from('fotos_inspecoes')
          .insert({
            inspecao_id: inspecaoId,
            item_inspecao_id: itemCriado.id,
            categoria: item.categoria,
            nome_arquivo: arquivo.name,
            caminho_arquivo: caminho
          });

      if (erroFoto) {
        mensagem(
          'inspectionMsg',
          erroFoto.message,
          true
        );

        return;
      }
    }
  }

  mensagem(
    'inspectionMsg',
    'Inspeção salva com sucesso.'
  );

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

  if (!(await verificarConexaoServidor())) {
    area.textContent =
      'Histórico de inspeções disponível somente com conexão.';

    return;
  }

  const { data, error } = await supabase
    .from('inspecoes')
    .select(`
      id,
      estrutura_id,
      data_inspecao,
      servico,
      observacao,
      usuario_email,
      created_at,
      itens_inspecao (
        id,
        categoria,
        condicao,
        descricao
      )
    `)
    .eq('estrutura_id', estruturaAtual.id)
    .order('data_inspecao', {
      ascending: false
    });

  if (error) {
    area.textContent =
      `Erro ao carregar histórico: ${error.message}`;

    return;
  }

  area.replaceChildren();

  if (!data?.length) {
    area.textContent =
      'Nenhuma inspeção registrada.';

    return;
  }

  for (const inspecao of data) {
    const card = document.createElement('article');

    card.className = 'record inspection-record';

    const titulo = document.createElement('h3');

    titulo.textContent =
      `Inspeção — ${inspecao.data_inspecao || 'Sem data'}`;

    const servico = document.createElement('p');

    servico.textContent =
      `Serviço: ${inspecao.servico || 'Não informado'}`;

    const responsavel = document.createElement('p');

    responsavel.textContent =
      `Responsável/usuário: ${inspecao.usuario_email || 'Não informado'}`;

    const observacao = document.createElement('p');

    observacao.textContent =
      `Observações: ${inspecao.observacao || 'Nenhuma'}`;

    card.append(
      titulo,
      servico,
      responsavel,
      observacao
    );

    for (const item of inspecao.itens_inspecao || []) {
      const p = document.createElement('p');

      p.textContent =
        `${item.categoria}: ${item.condicao}` +
        `${item.descricao ? ` — ${item.descricao}` : ''}`;

      card.appendChild(p);
    }

    const editar = document.createElement('button');

    editar.type = 'button';
    editar.className = 'secondary';
    editar.textContent = 'Editar inspeção';

    editar.addEventListener('click', () => {
      editarInspecao(inspecao);
    });

    const excluir = document.createElement('button');

    excluir.type = 'button';
    excluir.className = 'danger';
    excluir.textContent = 'Excluir inspeção';

    excluir.addEventListener('click', () => {
      excluirInspecao(inspecao);
    });

    card.append(editar, excluir);

    area.appendChild(card);
  }
}

function editarInspecao(inspecao) {
  if (!administrador()) return;

  inspecaoEditando = inspecao;

  $('inspectionFormTitle').textContent =
    'Editar inspeção';

  $('saveInspectionBtn').textContent =
    'Salvar alterações';

  $('cancelInspectionBtn').hidden = false;

  if ($('inspectionDate')) {
    $('inspectionDate').value =
      inspecao.data_inspecao || '';
  }

  if ($('inspectionServices')) {
    $('inspectionServices').value =
      inspecao.servico || '';
  }

  if ($('inspectionNotes')) {
    $('inspectionNotes').value =
      inspecao.observacao || '';
  }

  for (const item of inspecao.itens_inspecao || []) {
    const condicao = document.querySelector(
      `[name="condicao-${item.categoria}"]`
    );

    const descricao = document.querySelector(
      `[name="descricao-${item.categoria}"]`
    );

    if (condicao) {
      condicao.value = item.condicao || '';
    }

    if (descricao) {
      descricao.value = item.descricao || '';
    }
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

  const { data: fotos, error: erroFotos } =
    await supabase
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
      console.warn(
        'Não foi possível remover todas as fotos:',
        error
      );
    }
  }

  const { error: erroExcluirFotos } =
    await supabase
      .from('fotos_inspecoes')
      .delete()
      .eq('inspecao_id', inspecao.id);

  if (erroExcluirFotos) {
    alert(erroExcluirFotos.message);
    return;
  }

  const { error: erroItens } =
    await supabase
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

  mensagem(
    'inspectionMsg',
    'Inspeção excluída.'
  );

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

  const titulo = document.createElement('h2');

  titulo.textContent = 'Sincronização';

  const descricao = document.createElement('p');

  descricao.className = 'muted-dark';

  descricao.textContent =
    'Gerencie os dados que aguardam sincronização com o servidor.';

  const status = document.createElement('div');

  status.className = 'sync-status';

  const conexao = document.createElement('p');

  conexao.id = 'syncConnectionStatus';

  const contadorArea = document.createElement('p');

  const contador = document.createElement('strong');

  contador.id = 'pendingCount';
  contador.textContent = '0';

  const rotulo = document.createElement('span');

  rotulo.textContent = ' inspeções pendentes';

  contadorArea.append(contador, rotulo);

  status.append(conexao, contadorArea);

  const botao = document.createElement('button');

  botao.type = 'button';
  botao.id = 'syncNowBtn';
  botao.textContent = 'Sincronizar agora';

  botao.addEventListener('click', sincronizarAgora);

  const retorno = document.createElement('p');

  retorno.id = 'syncMsg';
  retorno.className = 'msg';

  const voltar = document.createElement('button');

  voltar.type = 'button';
  voltar.className = 'secondary';
  voltar.textContent = 'Voltar';

  voltar.addEventListener('click', voltarParaCadastro);

  painel.append(
    titulo,
    descricao,
    status,
    botao,
    retorno,
    voltar
  );

  $('app').appendChild(painel);
}

async function atualizarPainelSincronizacao() {
  criarPainelSincronizacao();

  try {
    const pendentes = await buscarPendentes();

    const contador = $('pendingCount');

    if (contador) {
      contador.textContent = String(pendentes.length);
    }

    const conexao = $('syncConnectionStatus');

    if (conexao) {
      conexao.textContent = servidorDisponivelCache
        ? 'Servidor conectado'
        : 'Sem conexão com o servidor';
    }

    const botao = $('syncNowBtn');

    if (botao) {
      botao.disabled =
        !servidorDisponivelCache || pendentes.length === 0;
    }

    if (!pendentes.length) {
      mensagem(
        'syncMsg',
        'Nenhuma inspeção pendente.'
      );
    }

  } catch (erro) {
    console.warn(
      'Não foi possível consultar a fila offline:',
      erro
    );

    mensagem(
      'syncMsg',
      'Não foi possível consultar as inspeções pendentes.',
      true
    );
  }
}

async function sincronizarAgora() {
  const botao = $('syncNowBtn');

  if (botao) {
    botao.disabled = true;
    botao.textContent = 'Sincronizando...';
  }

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
      mensagem(
        'syncMsg',
        'Não há inspeções pendentes para sincronizar.'
      );

      return;
    }

    mensagem(
      'syncMsg',
      `Enviando ${pendentes.length} inspeção(ões)...`
    );

    let enviadas = 0;

    for (const registro of pendentes) {
      const { data, error } = await supabase
        .from('inspecoes')
        .insert({
          estrutura_id: registro.estrutura_id,
          data_inspecao: registro.data_inspecao,
          servico: registro.servico,
          observacao: registro.observacao,
          usuario_email: registro.usuario_email
        })
        .select('id')
        .single();

      if (error) {
        console.error(
          'Erro ao sincronizar inspeção:',
          error
        );

        mensagem(
          'syncMsg',
          `Falha ao sincronizar: ${error.message}`,
          true
        );

        break;
      }

      let falha = false;

      for (const item of registro.itens || []) {
        const { error: erroItem } =
          await supabase
            .from('itens_inspecao')
            .insert({
              inspecao_id: data.id,
              categoria: item.categoria,
              condicao: item.condicao,
              descricao: item.descricao
            });

        if (erroItem) {
          falha = true;

          mensagem(
            'syncMsg',
            `Falha ao enviar item ${item.categoria}: ${erroItem.message}`,
            true
          );

          break;
        }
      }

      if (falha) break;

      await excluirPendente(registro.localId);

      enviadas++;
    }

    if (enviadas) {
      mensagem(
        'syncMsg',
        `${enviadas} inspeção(ões) sincronizada(s) com sucesso.`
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
  }
}

/* =====================================================
   CONFIGURAÇÕES
===================================================== */

function configurarTema() {
  const temaSalvo = localStorage.getItem(
    'transmissao-tema'
  );

  document.body.classList.toggle(
    'tema-escuro',
    temaSalvo === 'escuro'
  );

  const alternar = $('alternarTema');

  if (alternar) {
    alternar.checked = temaSalvo === 'escuro';

    alternar.addEventListener('change', evento => {
      const ativar = evento.target.checked;

      document.body.classList.toggle(
        'tema-escuro',
        ativar
      );

      localStorage.setItem(
        'transmissao-tema',
        ativar ? 'escuro' : 'claro'
      );
    });
  }
}

/* =====================================================
   INICIALIZAÇÃO
===================================================== */

async function iniciarAplicacao() {
  configurarMenu();

  criarCamposCategorias();

  criarPainelSincronizacao();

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
}

/* =====================================================
   EVENTOS
===================================================== */

$('loginBtn')?.addEventListener(
  'click',
  entrar
);

$('password')?.addEventListener(
  'keydown',
  evento => {
    if (evento.key === 'Enter') {
      entrar();
    }
  }
);

$('logoutBtn')?.addEventListener(
  'click',
  sair
);

$('towerForm')?.addEventListener(
  'submit',
  salvarEstrutura
);

$('gpsBtn')?.addEventListener(
  'click',
  usarGPS
);

$('cancelTowerEditBtn')?.addEventListener(
  'click',
  limparFormularioEstrutura
);

$('mapBtn')?.addEventListener(
  'click',
  abrirMapa
);

$('backBtn')?.addEventListener(
  'click',
  voltarLista
);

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
});

window.addEventListener('offline', () => {
  servidorDisponivelCache = false;

  ultimaVerificacaoServidor = Date.now();

  atualizarEstadoConexao();

  atualizarPainelSincronizacao();
});

/* =====================================================
   EXECUTAR
===================================================== */

iniciarAplicacao();
