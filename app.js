import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY
} from './config.js';
import * as offlineDB from './offline-db.js';

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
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
let servidorDisponivelCache = false;
let ultimaVerificacaoServidor = 0;
let verificandoServidor = null;

const DB_FILA = 'transmissao-energia-fila';
const STORE_FILA = 'pendentes';

function administrador() {
  return usuarioAtual?.app_metadata?.role === 'admin';
}

function mensagem(id, texto, erro = false) {
  const elemento = $(id);
  if (!elemento) return;
  elemento.textContent = texto || '';
  elemento.classList.toggle('error', erro);
}

function ordenarEstruturas(lista) {
  return [...lista].sort((a, b) =>
    String(a.numero).localeCompare(String(b.numero), 'pt-BR', {
      numeric: true
    })
  );
}

async function verificarConexaoServidor(forcar = false) {
  const agora = Date.now();

  if (
    !forcar &&
    agora - ultimaVerificacaoServidor < 5000
  ) {
    return servidorDisponivelCache;
  }

  if (verificandoServidor) return verificandoServidor;

  verificandoServidor = (async () => {
    const controlador = new AbortController();
    const limite = setTimeout(() => controlador.abort(), 10000);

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
      console.warn('Falha ao verificar conexão:', erro);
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
  const elemento = $('connectionStatus');
  if (!elemento) return;

  if (servidorDisponivelCache) {
    elemento.textContent = 'CONECTADO';
    elemento.classList.remove('offline');
  } else {
    elemento.textContent = 'MODO OFFLINE';
    elemento.classList.add('offline');
  }
}

function abrirBancoFila() {
  return new Promise((resolve, reject) => {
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
    request.onerror = () => reject(request.error);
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
  });
}

async function buscarPendentes() {
  const db = await abrirBancoFila();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILA, 'readonly');
    const request = tx.objectStore(STORE_FILA).getAll();

    request.onsuccess = () => {
      const resultado = request.result || [];
      db.close();
      resolve(resultado);
    };

    request.onerror = () => {
      const erro = request.error;
      db.close();
      reject(erro);
    };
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
      await offlineDB.salvarEstruturasOffline(lista);
      return;
    }

    for (const estrutura of lista) {
      await offlineDB.salvarOffline('estruturas', estrutura);
    }
  } catch (erro) {
    console.warn('Erro ao salvar estruturas locais:', erro);
  }
}

function mostrarLogin() {
  $('login').hidden = false;
  $('app').hidden = true;
  $('detailPanel').hidden = true;
  $('session').textContent = 'Não conectado';
}

function mostrarAplicacao() {
  $('login').hidden = true;
  $('app').hidden = false;
  $('detailPanel').hidden = true;

  const nome = usuarioAtual?.email || 'Usuário';
  $('session').textContent = `${nome} — ${
    administrador() ? 'Administrador conectado' : 'Usuário conectado'
  }`;

  configurarPermissoes();
}

function configurarPermissoes() {
  const admin = administrador();

  const photoAdmin = $('photoAdmin');
  const inspectionAdmin = $('inspectionAdmin');

  if (photoAdmin) photoAdmin.hidden = !admin;
  if (inspectionAdmin) inspectionAdmin.hidden = !admin;

  mensagem(
    'photoAccessMsg',
    admin
      ? 'Você pode cadastrar e excluir fotografias.'
      : 'Acesso às fotografias restrito ao administrador.'
  );

  configurarCadastroLinhas();
  atualizarEstadoConexao();
}

async function entrar() {
  const email = $('email').value.trim();
  const senha = $('password').value;

  if (!email || !senha) {
    mensagem('loginMsg', 'Informe o e-mail e a senha.', true);
    return;
  }

  const botao = $('loginBtn');
  botao.disabled = true;
  botao.textContent = 'Entrando...';

  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password: senha
    });

    if (error) throw error;

    usuarioAtual = data.user;
    mostrarAplicacao();

    await carregarEstruturas();
  } catch (erro) {
    mensagem('loginMsg', erro.message || 'Não foi possível entrar.', true);
  } finally {
    botao.disabled = false;
    botao.textContent = 'Entrar';
  }
}

async function sair() {
  const conectado = await verificarConexaoServidor(true);

  if (!conectado) {
    alert('Sem conexão com o servidor. Conecte-se à internet para sair com segurança.');
    return;
  }

  const { error } = await supabase.auth.signOut();

  if (error) {
    alert(error.message);
    return;
  }

  usuarioAtual = null;
  estruturaAtual = null;
  mostrarLogin();
}

async function carregarEstruturas() {
  const area = $('records');
  area.textContent = 'Carregando estruturas...';

  const conectado = await verificarConexaoServidor();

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

    console.error('Erro ao carregar estruturas:', error);
  }

  estruturas = ordenarEstruturas(await buscarEstruturasLocais());
  renderizarEstruturas();

  if (estruturas.length) {
    area.insertAdjacentHTML(
      'afterbegin',
      '<p class="muted-dark">Modo offline: exibindo estruturas salvas neste aparelho.</p>'
    );
  } else {
    area.textContent = 'Nenhuma estrutura disponível neste aparelho.';
  }
}

function renderizarEstruturas() {
  const area = $('records');
  area.replaceChildren();

  if (!estruturas.length) {
    area.textContent = 'Nenhuma estrutura cadastrada.';
    return;
  }

  estruturas.forEach(estrutura => {
    const card = document.createElement('article');
    card.className = 'record';

    const titulo = document.createElement('h3');
    titulo.textContent = `Estrutura ${estrutura.numero}`;

    const linha = document.createElement('p');
    linha.textContent =
      estrutura.linhas_transmissao?.nome || 'Linha não identificada';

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
  });
}

function abrirFicha(estrutura) {
  estruturaAtual = estrutura;

  $('app').hidden = true;
  $('detailPanel').hidden = false;

  const linha = estrutura.linhas_transmissao?.nome || 'Não identificada';
  const tensao = estrutura.linhas_transmissao?.tensao_kv;

  $('detailInfo').replaceChildren();

  const dados = [
    `Estrutura: ${estrutura.numero}`,
    `Linha: ${linha}`,
    `Tensão: ${tensao ? `${tensao} kV` : 'Não informada'}`,
    `Tipo: ${estrutura.tipo}`,
    `Latitude: ${estrutura.latitude}`,
    `Longitude: ${estrutura.longitude}`
  ];

  dados.forEach(texto => {
    const p = document.createElement('p');
    p.textContent = texto;
    $('detailInfo').appendChild(p);
  });

  $('photoGallery').replaceChildren();
  $('inspectionHistory').textContent = '';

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

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    alert('Coordenadas inválidas.');
    return;
  }

  window.open(
    `https://www.google.com/maps?q=${lat},${lon}`,
    '_blank',
    'noopener'
  );
}

function configurarCadastroLinhas() {
  if ($('lineAdminBox')) {
    $('lineAdminBox').hidden = !administrador();
    return;
  }

  const campoLinha = $('linha');
  if (!campoLinha) return;

  const caixa = document.createElement('div');
  caixa.id = 'lineAdminBox';
  caixa.className = 'line-admin-box';
  caixa.hidden = !administrador();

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

  caixa.append(
    titulo,
    labelNome,
    nome,
    labelTensao,
    tensao,
    botao,
    retorno
  );

  campoLinha.parentElement.appendChild(caixa);
}

async function cadastrarLinha() {
  const nome = $('novaLinhaNome').value.trim();
  const tensao = Number($('novaLinhaTensao').value);

  if (!nome || !Number.isFinite(tensao) || tensao <= 0) {
    mensagem('novaLinhaMsg', 'Informe o nome e a tensão da linha.', true);
    return;
  }

  if (!administrador()) {
    mensagem('novaLinhaMsg', 'Somente o administrador pode cadastrar linhas.', true);
    return;
  }

  if (!(await verificarConexaoServidor(true))) {
    mensagem('novaLinhaMsg', 'Sem conexão com o servidor.', true);
    return;
  }

  const { data: existente, error: erroBusca } = await supabase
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
    mensagem('novaLinhaMsg', 'Esta linha já está cadastrada.');
    return;
  }

  const { data, error } = await supabase
    .from('linhas_transmissao')
    .insert({
      nome,
      tensao_kv: tensao
    })
    .select()
    .single();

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
  $('towerForm').reset();
  estruturaEditando = null;
  $('towerFormTitle').textContent = 'Cadastrar estrutura';
  $('saveTowerBtn').textContent = 'Salvar estrutura';
  $('cancelTowerEditBtn').hidden = true;
}

async function iniciarEdicaoEstrutura(estrutura) {
  if (!administrador()) return;

  if (!(await verificarConexaoServidor(true))) {
    alert('É necessário estar conectado ao servidor para editar estruturas.');
    return;
  }

  estruturaEditando = estrutura;

  $('towerFormTitle').textContent = `Editar estrutura ${estrutura.numero}`;
  $('numero').value = estrutura.numero;
  $('linha').value = estrutura.linhas_transmissao?.nome || '';
  $('tipo').value = estrutura.tipo;
  $('lat').value = estrutura.latitude;
  $('lon').value = estrutura.longitude;
  $('saveTowerBtn').textContent = 'Salvar alterações';
  $('cancelTowerEditBtn').hidden = false;

  $('detailPanel').hidden = true;
  $('app').hidden = false;
  $('towerForm').scrollIntoView({ behavior: 'smooth' });
}

async function salvarEstrutura(evento) {
  evento.preventDefault();

  const numero = $('numero').value.trim();
  const nomeLinha = $('linha').value.trim();
  const tipo = $('tipo').value;
  const latitude = Number($('lat').value);
  const longitude = Number($('lon').value);

  if (!numero || !nomeLinha || !tipo) {
    mensagem('formMsg', 'Preencha todos os campos.', true);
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
    mensagem('formMsg', 'Coordenadas inválidas.', true);
    return;
  }

  if (!(await verificarConexaoServidor(true))) {
    mensagem('formMsg', 'Sem conexão com o servidor. Não é possível salvar estruturas offline.', true);
    return;
  }

  const { data: linha, error: erroLinha } = await supabase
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
      'Linha não cadastrada. Peça ao administrador para cadastrá-la.',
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

  let resultado;

  if (estruturaEditando) {
    resultado = await supabase
      .from('estruturas')
      .update(registro)
      .eq('id', estruturaEditando.id);
  } else {
    resultado = await supabase
      .from('estruturas')
      .insert(registro);
  }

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

function usarGPS() {
  if (!navigator.geolocation) {
    mensagem('formMsg', 'GPS não disponível neste navegador.', true);
    return;
  }

  mensagem('formMsg', 'Obtendo localização...');

  navigator.geolocation.getCurrentPosition(
    posicao => {
      $('lat').value = posicao.coords.latitude;
      $('lon').value = posicao.coords.longitude;
      mensagem('formMsg', 'Localização obtida.');
    },
    erro => {
      mensagem('formMsg', `Erro ao obter GPS: ${erro.message}`, true);
    },
    {
      enableHighAccuracy: true,
      timeout: 20000
    }
  );
}

async function carregarFotografias() {
  if (!administrador() || !estruturaAtual) return;

  if (!(await verificarConexaoServidor())) {
    mensagem('photoMsg', 'Fotografias precisam de conexão com o servidor.');
    return;
  }

  const { data, error } = await supabase
    .from('fotos_estruturas')
    .select('*')
    .eq('estrutura_id', estruturaAtual.id)
    .order('criado_em', { ascending: false });

  if (error) {
    mensagem('photoMsg', error.message, true);
    return;
  }

  const galeria = $('photoGallery');
  galeria.replaceChildren();

  for (const foto of data || []) {
    const { data: urlData, error: erroUrl } = await supabase.storage
      .from(BUCKET)
      .createSignedUrl(foto.caminho_arquivo, 3600);

    if (erroUrl) continue;

    const bloco = document.createElement('div');
    bloco.className = 'photo-item';

    const imagem = document.createElement('img');
    imagem.src = urlData.signedUrl;
    imagem.alt = foto.nome_arquivo || 'Fotografia da estrutura';
    imagem.loading = 'lazy';

    const nome = document.createElement('p');
    nome.textContent = foto.nome_arquivo || 'Fotografia';

    const excluir = document.createElement('button');
    excluir.type = 'button';
    excluir.className = 'danger';
    excluir.textContent = 'Excluir fotografia';
    excluir.addEventListener('click', () => excluirFotografia(foto));

    bloco.append(imagem, nome, excluir);
    galeria.appendChild(bloco);
  }

  if (!data?.length) {
    galeria.textContent = 'Nenhuma fotografia cadastrada.';
  }
}

async function enviarFotografias() {
  if (!administrador() || !estruturaAtual) return;

  const arquivos = [...$('photoInput').files];

  if (!arquivos.length) {
    mensagem('photoMsg', 'Selecione pelo menos uma fotografia.', true);
    return;
  }

  if (!(await verificarConexaoServidor(true))) {
    mensagem('photoMsg', 'Sem conexão com o servidor.', true);
    return;
  }

  mensagem('photoMsg', 'Enviando fotografias...');

  for (const arquivo of arquivos) {
    const caminho =
      `${estruturaAtual.id}/${Date.now()}-${crypto.randomUUID()}-${arquivo.name}`;

    const { error: erroUpload } = await supabase.storage
      .from(BUCKET)
      .upload(caminho, arquivo);

    if (erroUpload) {
      mensagem('photoMsg', erroUpload.message, true);
      return;
    }

    const { error: erroRegistro } = await supabase
      .from('fotos_estruturas')
      .insert({
        estrutura_id: estruturaAtual.id,
        nome_arquivo: arquivo.name,
        caminho_arquivo: caminho
      });

    if (erroRegistro) {
      mensagem(
        'photoMsg',
        `Arquivo enviado, mas não foi possível registrar: ${erroRegistro.message}`,
        true
      );
      return;
    }
  }

  $('photoInput').value = '';
  mensagem('photoMsg', 'Fotografias enviadas com sucesso.');
  await carregarFotografias();
}

async function excluirFotografia(foto) {
  if (!administrador()) return;

  if (!confirm(`Excluir a fotografia "${foto.nome_arquivo}"?`)) return;

  if (!(await verificarConexaoServidor(true))) {
    alert('Sem conexão com o servidor.');
    return;
  }

  const { error: erroStorage } = await supabase.storage
    .from(BUCKET)
    .remove([foto.caminho_arquivo]);

  if (erroStorage) {
    alert(erroStorage.message);
    return;
  }

  const { error } = await supabase
    .from('fotos_estruturas')
    .delete()
    .eq('id', foto.id);

  if (error) {
    alert(error.message);
    return;
  }

  await carregarFotografias();
}

function criarCamposCategorias() {
  const area = $('categoryFields');
  if (!area) return;

  area.replaceChildren();

  CATEGORIAS.forEach(categoria => {
    const bloco = document.createElement('div');
    bloco.className = 'category-field';

    const titulo = document.createElement('h4');
    titulo.textContent = categoria;

    const select = document.createElement('select');
    select.id = `condicao_${categoria}`;
    select.innerHTML = `
      <option value="">Condição</option>
      <option value="Boa">Boa</option>
      <option value="Regular">Regular</option>
      <option value="Ruim">Ruim</option>
      <option value="Crítica">Crítica</option>
    `;

    const descricao = document.createElement('textarea');
    descricao.id = `descricao_${categoria}`;
    descricao.rows = 2;
    descricao.placeholder = 'Descrição da categoria';

    const anomalia = document.createElement('textarea');
    anomalia.id = `anomalia_${categoria}`;
    anomalia.rows = 2;
    anomalia.placeholder = 'Anomalias identificadas';

    const fotos = document.createElement('input');
    fotos.id = `fotos_${categoria}`;
    fotos.type = 'file';
    fotos.accept = 'image/*';
    fotos.multiple = true;

    const label = document.createElement('label');
    label.textContent = 'Fotografias da categoria';

    bloco.append(
      titulo,
      select,
      descricao,
      anomalia,
      label,
      fotos
    );

    area.appendChild(bloco);
  });
}

function limparFormularioInspecao() {
  $('inspectionForm')?.reset();

  CATEGORIAS.forEach(categoria => {
    const campo = $(`condicao_${categoria}`);
    if (campo) campo.value = '';
  });

  inspecaoEditando = null;

  $('inspectionFormTitle').textContent = 'Nova inspeção';
  $('saveInspectionBtn').textContent = 'Salvar inspeção';
  $('cancelInspectionBtn').hidden = true;
}

function coletarItensInspecao() {
  return CATEGORIAS.map(categoria => ({
    categoria,
    condicao: $(`condicao_${categoria}`).value,
    descricao: $(`descricao_${categoria}`).value.trim(),
    anomalia: $(`anomalia_${categoria}`).value.trim()
  }));
}

function coletarFotosInspecao() {
  const fotos = [];

  CATEGORIAS.forEach(categoria => {
    const arquivos = [...$(`fotos_${categoria}`).files];

    arquivos.forEach(arquivo => {
      fotos.push({
        categoria,
        arquivo
      });
    });
  });

  return fotos;
}

async function salvarInspecao(evento) {
  evento.preventDefault();

  if (!administrador() || !estruturaAtual) return;

  const data = $('inspectionDate').value;
  const responsavel = $('inspectionResponsible').value.trim();

  if (!data || !responsavel) {
    mensagem('inspectionMsg', 'Informe a data e o responsável.', true);
    return;
  }

  const itens = coletarItensInspecao();
  const fotos = coletarFotosInspecao();

  const registro = {
    estrutura_id: estruturaAtual.id,
    data_inspecao: data,
    responsavel,
    condicao_geral: $('inspectionCondition').value || null,
    anomalias: $('inspectionAnomalies').value.trim(),
    servicos_executados: $('inspectionServices').value.trim(),
    observacoes: $('inspectionNotes').value.trim()
  };

  if (inspecaoEditando) {
    await atualizarInspecao(registro, itens, fotos);
    return;
  }

  const pendente = {
    localId: crypto.randomUUID(),
    registro,
    itens,
    fotos: [],
    criadoLocalmente: new Date().toISOString()
  };

  try {
    await salvarPendente(pendente);
  } catch (erro) {
    mensagem('inspectionMsg', `Erro ao salvar localmente: ${erro.message}`, true);
    return;
  }

  mensagem('inspectionMsg', 'Inspeção salva neste aparelho. Tentando sincronizar...');

  if (await verificarConexaoServidor(true)) {
    const resultado = await sincronizarPendentes();

    if (resultado.erro) {
      mensagem(
        'inspectionMsg',
        'Inspeção salva localmente. Sincronização pendente: ' + resultado.erro,
        true
      );
    } else {
      mensagem('inspectionMsg', 'Inspeção sincronizada com sucesso.');
    }
  } else {
    mensagem('inspectionMsg', 'Inspeção salva no aparelho. Será enviada quando houver conexão.');
  }

  limparFormularioInspecao();
  await carregarInspecoes();
}

async function atualizarInspecao(registro, itens, fotos) {
  if (!(await verificarConexaoServidor(true))) {
    mensagem('inspectionMsg', 'É necessário estar conectado para editar inspeções.', true);
    return;
  }

  const id = inspecaoEditando.id;

  const { error } = await supabase
    .from('inspecoes')
    .update(registro)
    .eq('id', id);

  if (error) {
    mensagem('inspectionMsg', error.message, true);
    return;
  }

  for (const item of itens) {
    const { error: erroItem } = await supabase
      .from('itens_inspecao')
      .upsert(
        {
          inspecao_id: id,
          ...item
        },
        {
          onConflict: 'inspecao_id,categoria'
        }
      );

    if (erroItem) {
      mensagem('inspectionMsg', erroItem.message, true);
      return;
    }
  }

  for (const foto of fotos) {
    const caminho =
      `inspecoes/${id}/${Date.now()}-${crypto.randomUUID()}-${foto.arquivo.name}`;

    const { error: erroUpload } = await supabase.storage
      .from(BUCKET)
      .upload(caminho, foto.arquivo);

    if (erroUpload) {
      mensagem('inspectionMsg', erroUpload.message, true);
      return;
    }

    const { error: erroRegistro } = await supabase
      .from('fotos_inspecoes')
      .insert({
        inspecao_id: id,
        categoria: foto.categoria,
        nome_arquivo: foto.arquivo.name,
        caminho_arquivo: caminho
      });

    if (erroRegistro) {
      mensagem('inspectionMsg', erroRegistro.message, true);
      return;
    }
  }

  mensagem('inspectionMsg', 'Inspeção atualizada com sucesso.');
  limparFormularioInspecao();
  await carregarInspecoes();
}

async function enviarPendente(pendente) {
  let inspecaoId = pendente.inspecaoId;

  if (!inspecaoId) {
    const { data, error } = await supabase
      .from('inspecoes')
      .insert(pendente.registro)
      .select('id')
      .single();

    if (error) throw error;

    inspecaoId = data.id;
    pendente.inspecaoId = inspecaoId;
    await salvarPendente(pendente);
  }

  for (const item of pendente.itens || []) {
    const { error } = await supabase
      .from('itens_inspecao')
      .upsert(
        {
          inspecao_id: inspecaoId,
          ...item
        },
        {
          onConflict: 'inspecao_id,categoria'
        }
      );

    if (error) throw error;
  }

  await excluirPendente(pendente.localId);
}

async function sincronizarPendentes() {
  const conectado = await verificarConexaoServidor(true);

  if (!conectado) {
    return {
      enviadas: 0,
      erro: 'Sem conexão com o servidor.'
    };
  }

  if (!administrador()) {
    return {
      enviadas: 0,
      erro: 'A sincronização de inspeções exige acesso de administrador.'
    };
  }

  let pendentes;

  try {
    pendentes = await buscarPendentes();
  } catch (erro) {
    return {
      enviadas: 0,
      erro: erro.message
    };
  }

  let enviadas = 0;

  for (const pendente of pendentes) {
    try {
      await enviarPendente(pendente);
      enviadas++;
    } catch (erro) {
      return {
        enviadas,
        erro: erro.message || 'Falha ao sincronizar inspeção.'
      };
    }
  }

  return {
    enviadas,
    erro: null
  };
}

async function carregarInspecoes() {
  if (!administrador() || !estruturaAtual) return;

  const area = $('inspectionHistory');
  area.textContent = 'Carregando histórico...';

  const pendentes = await buscarPendentes().catch(() => []);

  const conectado = await verificarConexaoServidor();

  let registros = [];

  if (conectado) {
    const { data, error } = await supabase
      .from('inspecoes')
      .select('*')
      .eq('estrutura_id', estruturaAtual.id)
      .order('data_inspecao', { ascending: false });

    if (error) {
      mensagem('inspectionMsg', error.message, true);
    } else {
      registros = data || [];
    }
  }

  area.replaceChildren();

  registros.forEach(registro => {
    criarCartaoInspecao(registro, false);
  });

  pendentes
    .filter(p => p.registro.estrutura_id === estruturaAtual.id)
    .forEach(pendente => criarCartaoInspecao(pendente.registro, true));

  if (!registros.length && !pendentes.length) {
    area.textContent = 'Nenhuma inspeção registrada.';
  }
}

function criarCartaoInspecao(registro, pendente) {
  const area = $('inspectionHistory');
  const card = document.createElement('article');
  card.className = 'record';

  const titulo = document.createElement('h3');
  titulo.textContent = `Inspeção — ${registro.data_inspecao}`;

  const responsavel = document.createElement('p');
  responsavel.textContent = `Responsável: ${registro.responsavel}`;

  const status = document.createElement('p');
  status.textContent = pendente
    ? 'Aguardando sincronização'
    : `Condição geral: ${registro.condicao_geral || 'Não informada'}`;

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

  const { data: itens, error } = await supabase
    .from('itens_inspecao')
    .select('*')
    .eq('inspecao_id', registro.id);

  if (error) {
    alert(error.message);
    return;
  }

  inspecaoEditando = registro;

  $('inspectionDate').value = registro.data_inspecao || '';
  $('inspectionResponsible').value = registro.responsavel || '';
  $('inspectionCondition').value = registro.condicao_geral || '';
  $('inspectionAnomalies').value = registro.anomalias || '';
  $('inspectionServices').value = registro.servicos_executados || '';
  $('inspectionNotes').value = registro.observacoes || '';

  (itens || []).forEach(item => {
    const categoria = item.categoria;

    if ($(`condicao_${categoria}`)) {
      $(`condicao_${categoria}`).value = item.condicao || '';
      $(`descricao_${categoria}`).value = item.descricao || '';
      $(`anomalia_${categoria}`).value = item.anomalia || '';
    }
  });

  $('inspectionFormTitle').textContent = 'Editar inspeção';
  $('saveInspectionBtn').textContent = 'Salvar alterações';
  $('cancelInspectionBtn').hidden = false;

  $('inspectionForm').scrollIntoView({
    behavior: 'smooth'
  });
}

async function excluirInspecao(registro) {
  if (!confirm('Deseja excluir esta inspeção e seus registros relacionados?')) return;

  if (!(await verificarConexaoServidor(true))) {
    alert('Sem conexão com o servidor.');
    return;
  }

  const { data: fotos } = await supabase
    .from('fotos_inspecoes')
    .select('caminho_arquivo')
    .eq('inspecao_id', registro.id);

  if (fotos?.length) {
    await supabase.storage
      .from(BUCKET)
      .remove(fotos.map(f => f.caminho_arquivo));
  }

  await supabase
    .from('fotos_inspecoes')
    .delete()
    .eq('inspecao_id', registro.id);

  await supabase
    .from('itens_inspecao')
    .delete()
    .eq('inspecao_id', registro.id);

  const { error } = await supabase
    .from('inspecoes')
    .delete()
    .eq('id', registro.id);

  if (error) {
    alert(error.message);
    return;
  }

  await carregarInspecoes();
}

function criarPainelSincronizacao() {
  if ($('syncPanel')) return;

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
    mensagem(
      'syncStatus',
      `Sincronizadas: ${resultado.enviadas}. Erro: ${resultado.erro}`,
      true
    );
  } else {
    mensagem(
      'syncStatus',
      `${resultado.enviadas} inspeção(ões) sincronizada(s).`
    );
  }

  await atualizarPainelSincronizacao();

  if (estruturaAtual) await carregarInspecoes();
}

async function iniciarAplicacao() {
  criarCamposCategorias();
  configurarCadastroLinhas();
  criarPainelSincronizacao();

  try {
    const { data, error } = await supabase.auth.getSession();

    if (!error && data.session?.user) {
      usuarioAtual = data.session.user;
      mostrarAplicacao();
      await carregarEstruturas();
    } else {
      mostrarLogin();
    }
  } catch (erro) {
    console.warn('Não foi possível recuperar a sessão:', erro);
    mostrarLogin();
  }

  await verificarConexaoServidor(true);
  await atualizarPainelSincronizacao();
}

$('loginBtn')?.addEventListener('click', entrar);
$('password')?.addEventListener('keydown', evento => {
  if (evento.key === 'Enter') entrar();
});

$('logoutBtn')?.addEventListener('click', sair);
$('refreshBtn')?.addEventListener('click', carregarEstruturas);
$('towerForm')?.addEventListener('submit', salvarEstrutura);
$('gpsBtn')?.addEventListener('click', usarGPS);

$('cancelTowerEditBtn')?.addEventListener('click', limparFormularioEstrutura);
$('mapBtn')?.addEventListener('click', abrirMapa);
$('backBtn')?.addEventListener('click', voltarLista);

$('uploadPhotoBtn')?.addEventListener('click', enviarFotografias);
$('inspectionForm')?.addEventListener('submit', salvarInspecao);
$('cancelInspectionBtn')?.addEventListener('click', limparFormularioInspecao);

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

iniciarAplicacao();
