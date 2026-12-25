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
      id, numero, tipo, latitude, longitude, linha_id, created_at,
      linhas_transmissao ( nome, tensao_kv )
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

    if (administrador()) {    imagem.loading = 'lazy';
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
  if (!data?.length) galeria.textContent = 'Nenhuma fotografia cadastrada.';
}

async function enviarFotografias() {
  if (!administrador() || !estruturaAtual) return;
  const arquivos = [...($('photoInput')?.files || [])];
  if (!arquivos.length) { mensagem('photoMsg', 'Selecione pelo menos uma fotografia.', true); return; }
  if (!(await verificarConexaoServidor(true))) { mensagem('photoMsg', 'Sem conexão com o servidor.', true); return; }

  mensagem('photoMsg', 'Enviando fotografias...');
  for (const arquivo of arquivos) {
    const nomeSeguro = String(arquivo.name || 'fotografia').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_');
    const caminho = `estruturas/${estruturaAtual.id}/${Date.now()}-${crypto.randomUUID()}-${nomeSeguro}`;
    const { error: erroUpload } = await supabase.storage.from(BUCKET).upload(caminho, arquivo);
    if (erroUpload) { mensagem('photoMsg', erroUpload.message, true); return; }
    const { error: erroRegistro } = await supabase.from('fotos_estruturas').insert({
      estrutura_id: estruturaAtual.id, nome_arquivo: arquivo.name, caminho_arquivo: caminho
    });
    if (erroRegistro) {
      mensagem('photoMsg', `Arquivo enviado, mas não foi registrado: ${erroRegistro.message}`, true);
      return;
    }
  }
  $('photoInput').value = '';
  mensagem('photoMsg', 'Fotografias enviadas com sucesso.');
  await carregarFotografias();
}

async function excluirFotografia(foto) {
  if (!administrador() || !confirm(`Excluir a fotografia "${foto.nome_arquivo}"?`)) return;
  if (!(await verificarConexaoServidor(true))) { alert('Sem conexão com o servidor.'); return; }

  const { error: erroStorage } = await supabase.storage.from(BUCKET).remove([foto.caminho_arquivo]);
  if (erroStorage) { alert(erroStorage.message); return; }
  const { error } = await supabase.from('fotos_estruturas').delete().eq('id', foto.id);
  if (error) { alert(error.message); return; }
  await carregarFotografias();
}

function criarCamposCategorias() {
  const area = $('categoryFields');
  if (!area) return;
  area.replaceChildren();

  for (const categoria of CATEGORIAS) {
    const bloco = document.createElement('div');
    bloco.className = 'category-field';
    const titulo = document.createElement('h4');
    titulo.textContent = categoria;
    const condicao = document.createElement('select');
    condicao.id = `condicao_${categoria}`;
    condicao.innerHTML = '<option value="">Condição</option><option value="Boa">Boa</option><option value="Regular">Regular</option><option value="Ruim">Ruim</option><option value="Crítica">Crítica</option>';
    const descricao = document.createElement('textarea');
    descricao.id = `descricao_${categoria}`;
    descricao.rows = 2;
    descricao.placeholder = 'Descrição da categoria';
    const anomalia = document.createElement('textarea');
    anomalia.id = `anomalia_${categoria}`;
    anomalia.rows = 2;
    anomalia.placeholder = 'Anomalias identificadas';
    const label = document.createElement('label');
    label.textContent = 'Fotografias da categoria';
    const fotos = document.createElement('input');
    fotos.id = `fotos_${categoria}`;
    fotos.type = 'file';
    fotos.accept = 'image/*';
    fotos.multiple = true;
    bloco.append(titulo, condicao, descricao, anomalia, label, fotos);
    area.appendChild(bloco);
  }
}

function limparFormularioInspecao() {
  $('inspectionForm')?.reset();
  for (const categoria of CATEGORIAS) {
    if ($(`condicao_${categoria}`)) $(`condicao_${categoria}`).value = '';
  }
  inspecaoEditando = null;
  if ($('inspectionFormTitle')) $('inspectionFormTitle').textContent = 'Nova inspeção';
  if ($('saveInspectionBtn')) $('saveInspectionBtn').textContent = 'Salvar inspeção';
  if ($('cancelInspectionBtn')) $('cancelInspectionBtn').hidden = true;
}

function coletarItensInspecao() {
  return CATEGORIAS.map(categoria => ({
    categoria,
    condicao: $(`condicao_${categoria}`)?.value || null,
    descricao: $(`descricao_${categoria}`)?.value.trim() || '',
    anomalia: $(`anomalia_${categoria}`)?.value.trim() || ''
  }));
}

function coletarFotosInspecao() {
  const fotos = [];
  for (const categoria of CATEGORIAS) {
    for (const arquivo of [...($(`fotos_${categoria}`)?.files || [])]) {
      fotos.push({ categoria, arquivo });
    }
  }
  return fotos;
}

function montarRegistroInspecao() {
  return {
    estrutura_id: estruturaAtual.id,
    data_inspecao: $('inspectionDate').value,
    responsavel: $('inspectionResponsible').value.trim(),
    condicao_geral: $('inspectionCondition').value || null,
    anomalias: $('inspectionAnomalies').value.trim(),
    servicos_executados: $('inspectionServices').value.trim(),
    observacoes: $('inspectionNotes').value.trim()
  };
}

async function salvarInspecao(evento) {
  evento.preventDefault();
  if (!administrador() || !estruturaAtual) return;
  const registro = montarRegistroInspecao();
  if (!registro.data_inspecao || !registro.responsavel) {
    mensagem('inspectionMsg', 'Informe a data e o responsável.', true);
    return;
  }
  const itens = coletarItensInspecao();
  const fotos = coletarFotosInspecao();

  if (inspecaoEditando) {
    await atualizarInspecao(registro, itens, fotos);
    return;
  }

  const pendente = {
    localId: crypto.randomUUID(),
    registro,
    itens,
    fotos,
    criadoLocalmente: new Date().toISOString()
  };
  try {
    await salvarPendente(pendente);
  } catch (erro) {
    mensagem('inspectionMsg', `Erro ao salvar localmente: ${erro.message}`, true);
    return;
  }

  limparFormularioInspecao();
  mensagem('inspectionMsg', 'Inspeção salva neste aparelho. Verificando sincronização...');
  if (await verificarConexaoServidor(true)) {
    const resultado = await sincronizarPendentes();
    if (resultado.erro) {
      mensagem('inspectionMsg', `Inspeção salva localmente. Sincronização pendente: ${resultado.erro}`, true);
    } else {
      mensagem('inspectionMsg', 'Inspeção sincronizada com sucesso.');
    }
  } else {
    mensagem('inspectionMsg', 'Inspeção salva no aparelho. Será enviada quando houver conexão.');
  }
  await carregarInspecoes();
  await atualizarPainelSincronizacao();
}

async function atualizarInspecao(registro, itens, fotos) {
  if (!(await verificarConexaoServidor(true))) {
    mensagem('inspectionMsg', 'É necessário estar conectado para editar inspeções.', true);
    return;
  }
  const id = inspecaoEditando.id;
  const { error } = await supabase.from('inspecoes').update(registro).eq('id', id);
  if (error) { mensagem('inspectionMsg', error.message, true); return; }

  for (const item of itens) {
    const { error: erroItem } = await supabase.from('itens_inspecao')
      .upsert({ inspecao_id: id, ...item }, { onConflict: 'inspecao_id,categoria' });
    if (erroItem) { mensagem('inspectionMsg', erroItem.message, true); return; }
  }
  const erroFotos = await enviarFotosInspecao(id, fotos);
  if (erroFotos) { mensagem('inspectionMsg', erroFotos, true); return; }

  mensagem('inspectionMsg', 'Inspeção atualizada com sucesso.');
  limparFormularioInspecao();
  await carregarInspecoes();
}

async function enviarFotosInspecao(inspecaoId, fotos) {
  for (const foto of fotos || []) {
    const caminho = `inspecoes/${inspecaoId}/${Date.now()}-${crypto.randomUUID()}-${foto.arquivo.name}`;
    const { error: erroUpload } = await supabase.storage.from(BUCKET).upload(caminho, foto.arquivo);
    if (erroUpload) return erroUpload.message;
    const { error: erroRegistro } = await supabase.from('fotos_inspecoes').insert({
      inspecao_id: inspecaoId,
      categoria: foto.categoria,
      nome_arquivo: foto.arquivo.name,
      caminho_arquivo: caminho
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
}      const editar = document.createElement('button');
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

  const registro = { numero, tipo, latitude, longitude, linha_id: linha.id };
  const resultado = estruturaEditando
    ? await supabase.from('estruturas').update(registro).eq('id', estruturaEditando.id)
    : await supabase.from('estruturas').insert(registro);

  if (resultado.error) { mensagem('formMsg', resultado.error.message, true); return; }
  mensagem('formMsg', estruturaEditando ? 'Estrutura atualizada com sucesso.' : 'Estrutura cadastrada com sucesso.');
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
    pos => {
      $('lat').value = pos.coords.latitude;
      $('lon').value = pos.coords.longitude;
      mensagem('formMsg', 'Localização obtida.');
    },
    erro => mensagem('formMsg', `Erro ao obter GPS: ${erro.message}`, true),
    { enableHighAccuracy: true, timeout: 20000 }
  );
}

async function migrarFotosAntigasDaEstrutura(fotos) {
  // Migra registros antigos que apontam para a raiz do bucket ou para pastas
  // como "8/arquivo.jpg" para o padrão "estruturas/ID/arquivo.jpg".
  // A cópia é confirmada antes de atualizar o banco; o original só é removido
  // depois que o novo caminho estiver gravado.
  const erros = [];
  for (const foto of fotos || []) {
    const caminhoAntigo = String(foto.caminho_arquivo || '').replace(/^\/+/, '');
    if (!caminhoAntigo || caminhoAntigo.startsWith('estruturas/') || caminhoAntigo.startsWith('inspecoes/')) continue;

    const nomeBase = caminhoAntigo.split('/').filter(Boolean).pop();
    if (!nomeBase) continue;
    const nomeSeguro = nomeBase.replace(/[^a-zA-Z0-9._-]/g, '_');
    const caminhoNovo = `estruturas/${estruturaAtual.id}/${Date.now()}-${crypto.randomUUID()}-${nomeSeguro}`;

    const { error: erroCopia } = await supabase.storage.from(BUCKET)
      .copy(caminhoAntigo, caminhoNovo);
    if (erroCopia) {
      erros.push(`${nomeBase}: ${erroCopia.message}`);
      continue;
    }

    const { error: erroAtualizacao } = await supabase.from('fotos_estruturas')
      .update({ caminho_arquivo: caminhoNovo })
      .eq('id', foto.id);
    if (erroAtualizacao) {
      await supabase.storage.from(BUCKET).remove([caminhoNovo]);
      erros.push(`${nomeBase}: não foi possível atualizar o registro (${erroAtualizacao.message})`);
      continue;
    }

    const { error: erroRemocao } = await supabase.storage.from(BUCKET)
      .remove([caminhoAntigo]);
    if (erroRemocao) erros.push(`${nomeBase}: foi migrada, mas a cópia antiga não pôde ser removida (${erroRemocao.message})`);
  }
  return erros;
}

async function carregarFotografias() {
  if (!administrador() || !estruturaAtual) return;
  if (!(await verificarConexaoServidor())) {
    mensagem('photoMsg', 'Fotografias precisam de conexão com o servidor.');
    return;
  }
  let { data, error } = await supabase.from('fotos_estruturas').select('*')
    .eq('estrutura_id', estruturaAtual.id).order('criado_em', { ascending: false });
  if (error) { mensagem('photoMsg', error.message, true); return; }

  const errosMigracao = await migrarFotosAntigasDaEstrutura(data || []);
  if (errosMigracao.length) {
    mensagem('photoMsg', `Algumas fotografias não puderam ser organizadas: ${errosMigracao.join(' | ')}`, true);
  }

  // Reconsulta para usar os caminhos atualizados após a migração.
  const consultaAtualizada = await supabase.from('fotos_estruturas').select('*')
    .eq('estrutura_id', estruturaAtual.id).order('criado_em', { ascending: false });
  if (consultaAtualizada.error) {
    mensagem('photoMsg', consultaAtualizada.error.message, true);
    return;
  }
  data = consultaAtualizada.data || [];

  const galeria = $('photoGallery');
  galeria.replaceChildren();
  for (const foto of data || []) {
    const { data: urlData, error: erroUrl } = await supabase.storage.from(BUCKET)
      .createSignedUrl(foto.caminho_arquivo, 3600);
    if (erroUrl) continue;
    const bloco = document.createElement('div');
    bloco.className = 'photo-item';
    const imagem = document.createElement('img');
    imagem.src = urlData.signedUrl;
    imagem.alt = foto.nome_arquivo || 'Fotografia da estrutura';async function carregarInspecoes() {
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
    document.body.appendChild(fundo);
    fundo.addEventListener('click', evento => {
      if (evento.target === fundo) fundo.hidden = true;
    });
    $('menuAppFechar').addEventListener('click', () => { fundo.hidden = true; });
  }
  $('menuAppTitulo').textContent = titulo;
  $('menuAppConteudo').replaceChildren();
  $('menuAppConteudo').appendChild(conteudo);
  fundo.hidden = false;
}

function mostrarConfiguracoes() {
  const conteudo = document.createElement('div');
  const descricao = document.createElement('p');
  descricao.textContent = 'Personalize a aparência do aplicativo neste aparelho.';
  const linha = document.createElement('label');
  linha.style.display = 'flex';
  linha.style.alignItems = 'center';
  linha.style.gap = '10px';
  linha.style.padding = '12px 0';
  const alternar = document.createElement('input');
  alternar.type = 'checkbox';
  alternar.checked = document.body.classList.contains('tema-escuro');
  alternar.addEventListener('change', () => {
    document.body.classList.toggle('tema-escuro', alternar.checked);
    try { localStorage.setItem('transmissao-tema', alternar.checked ? 'escuro' : 'claro'); } catch (e) {}
  });
  const texto = document.createElement('span');
  texto.textContent = 'Ativar tema escuro';
  linha.append(alternar, texto);
  const versao = document.createElement('p');
  versao.textContent = 'Transmissão de Energia — versão 1.0';
  conteudo.append(descricao, linha, versao);
  abrirJanelaMenu('Configurações', conteudo);
}

function mostrarMinhaConta() {
  const conteudo = document.createElement('div');
  const email = document.createElement('p');
  email.textContent = `Conta: ${usuarioAtual?.email || 'Não identificada'}`;
  const perfil = document.createElement('p');
  perfil.textContent = `Perfil: ${administrador() ? 'Administrador' : 'Usuário'}`;
  const sairBotao = document.createElement('button');
  sairBotao.type = 'button';
  sairBotao.className = 'menuAppAcao';
  sairBotao.textContent = 'Sair da conta';
  sairBotao.addEventListener('click', async () => {
    $('menuAppFundo').hidden = true;
    await sair();
  });
  conteudo.append(email, perfil, sairBotao);
  abrirJanelaMenu('Minha conta', conteudo);
}

function executarItemMenu(acao) {
  $('menuAppLista').hidden = true;
  if (acao === 'estruturas') {
    if ($('detailPanel')) $('detailPanel').hidden = true;
    if ($('app')) $('app').hidden = false;
    estruturaAtual = null;
    const destino = $('records');
    destino?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (acao === 'configuracoes') {
    mostrarConfiguracoes();
  } else if (acao === 'sincronizacao') {
    const destino = $('syncPanel');
    destino?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    sincronizarAgora();
  } else if (acao === 'conta') {
    mostrarMinhaConta();
  } else if (acao === 'sobre') {
    const conteudo = document.createElement('div');
    const nome = document.createElement('p');
    nome.textContent = 'TRANSMISSÃO DE ENERGIA';
    const subtitulo = document.createElement('p');
    subtitulo.textContent = 'Gestão de Linhas de Energia';
    const versao = document.createElement('p');
    versao.textContent = 'Versão 1.0';
    conteudo.append(nome, subtitulo, versao);
    abrirJanelaMenu('Sobre o aplicativo', conteudo);
  }
}

function criarMenuAplicativo() {
  instalarEstilosMenu();
  if ($('menuAppArea')) return;

  const area = document.createElement('div');
  area.id = 'menuAppArea';
  area.hidden = true;
  const botao = document.createElement('button');
  botao.id = 'menuAppBotao';
  botao.type = 'button';
  botao.textContent = '⋮';
  botao.title = 'Abrir menu';
  botao.setAttribute('aria-label', 'Abrir menu do aplicativo');
  botao.setAttribute('aria-expanded', 'false');

  const lista = document.createElement('nav');
  lista.id = 'menuAppLista';
  lista.hidden = true;
  lista.setAttribute('aria-label', 'Menu do aplicativo');

  const opcoes = [
    ['▦', 'Estruturas cadastradas', 'estruturas'],
    ['⚙', 'Configurações', 'configuracoes'],
    ['↻', 'Sincronização', 'sincronizacao'],
    ['♙', 'Minha conta', 'conta'],
    ['ⓘ', 'Sobre o aplicativo', 'sobre']
  ];
  for (const [icone, rotulo, acao] of opcoes) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'menuAppItem';
    const simbolo = document.createElement('span');
    simbolo.className = 'menuAppIcone';
    simbolo.textContent = icone;
    const texto = document.createElement('span');
    texto.textContent = rotulo;
    item.append(simbolo, texto);
    item.addEventListener('click', () => executarItemMenu(acao));
    lista.appendChild(item);
  }

  botao.addEventListener('click', () => {
    lista.hidden = !lista.hidden;
    botao.setAttribute('aria-expanded', String(!lista.hidden));
  });
  document.addEventListener('click', evento => {
    if (!area.contains(evento.target)) {
      lista.hidden = true;
      botao.setAttribute('aria-expanded', 'false');
    }
  });
  area.append(botao, lista);
  document.body.appendChild(area);

  try {
    document.body.classList.toggle('tema-escuro', localStorage.getItem('transmissao-tema') === 'escuro');
  } catch (e) {}
}

async function iniciarAplicacao() {
  criarMenuAplicativo();
  criarCamposCategorias();
  criarPainelSincronizacao();
  configurarCadastroLinhas();

  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (data.session?.user) {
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
