import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY
} from './config.js';

// Compatibilidade com as versões anteriores do offline-db.js.
import * as offlineDB from './offline-db.js';

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

const BUCKET = 'fotos-estruturas';
const $ = id => document.getElementById(id);

const salvarEstruturasOffline =
  offlineDB.salvarEstruturasOffline ||
  (async estruturas => {
    if (typeof offlineDB.salvarOffline !== 'function') return;

    for (const registro of estruturas) {
      await offlineDB.salvarOffline('estruturas', registro);
    }
  });

const buscarEstruturasOffline =
  offlineDB.buscarEstruturasOffline ||
  (() => offlineDB.buscarTodosOffline('estruturas'));

const CATEGORIAS = [
  'Acesso',
  'Aterramento',
  'Fundação',
  'Estrutura',
  'Cabos',
  'Acessórios'
];

let usuarioAtual = null;
let administrador = false;
let estruturaSelecionada = null;
let estruturaEditando = null;
let inspecaoEditando = null;

function mensagem(id, texto, erro = false) {
  const el = $(id);
  if (!el) return;

  el.textContent = texto;
  el.style.color = erro ? '#c62828' : '#167a42';
}

function elemento(tag, texto = '') {
  const el = document.createElement(tag);
  el.textContent = texto;
  return el;
}

function registrarEvento(id, evento, callback) {
  const el = $(id);

  if (!el) {
    console.warn(`Elemento #${id} não encontrado no index.html.`);
    return;
  }

  el.addEventListener(evento, callback);
}

function dataLocalISO() {
  const agora = new Date();
  const ano = agora.getFullYear();
  const mes = String(agora.getMonth() + 1).padStart(2, '0');
  const dia = String(agora.getDate()).padStart(2, '0');

  return `${ano}-${mes}-${dia}`;
}

function criarLinkFoto(url, nome, imagem = null) {
  const link = document.createElement('a');

  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = nome || 'Abrir fotografia';
  link.style.display = 'inline-block';
  link.style.color = '#1769aa';
  link.style.fontWeight = 'bold';
  link.style.textDecoration = 'underline';
  link.style.marginTop = '8px';

  if (imagem) {
    const linkImagem = document.createElement('a');

    linkImagem.href = url;
    linkImagem.target = '_blank';
    linkImagem.rel = 'noopener noreferrer';
    linkImagem.style.display = 'block';
    linkImagem.append(imagem);

    return { link, linkImagem };
  }

  return { link };
}

function mostrarAplicativo(usuario) {
  usuarioAtual = usuario;
  administrador = usuario?.app_metadata?.role === 'admin';

  if ($('login')) $('login').hidden = true;
  if ($('app')) $('app').hidden = false;
  if ($('detailPanel')) $('detailPanel').hidden = true;

  if ($('session')) {
    $('session').textContent = administrador
      ? 'Administrador conectado'
      : 'Usuário conectado';
  }

  if ($('photoAdmin')) $('photoAdmin').hidden = !administrador;
  if ($('inspectionAdmin')) $('inspectionAdmin').hidden = !administrador;

  mensagem(
    'photoAccessMsg',
    administrador
      ? 'Você pode cadastrar e excluir fotografias.'
      : 'Acesso às fotografias restrito ao administrador.'
  );

  atualizarEstadoConexao();
}

function mostrarLogin() {
  usuarioAtual = null;
  administrador = false;
  estruturaSelecionada = null;
  estruturaEditando = null;
  inspecaoEditando = null;

  if ($('login')) $('login').hidden = false;
  if ($('app')) $('app').hidden = true;
  if ($('detailPanel')) $('detailPanel').hidden = true;

  if ($('session')) $('session').textContent = 'Não conectado';

  if ($('records')) $('records').replaceChildren();
  if ($('photoGallery')) $('photoGallery').replaceChildren();
  if ($('inspectionHistory')) $('inspectionHistory').replaceChildren();

  limparEdicaoEstrutura();
  limparFormularioInspecao();
}

function atualizarEstadoConexao() {
  const indicador = $('connectionStatus');
  if (!indicador) return;

  const online = navigator.onLine;

  indicador.textContent = online
    ? 'Conectado à internet'
    : 'Sem internet — modo offline';

  indicador.style.color = online ? '#167a42' : '#c62828';
}

window.addEventListener('online', atualizarEstadoConexao);
window.addEventListener('offline', atualizarEstadoConexao);

function exibirEstruturas(data, origem = 'online') {
  const lista = $('records');
  if (!lista) return;

  lista.replaceChildren();

  if (!data?.length) {
    lista.textContent = 'Nenhuma estrutura cadastrada.';
    return;
  }

  data.forEach(registro => {
    const card = elemento('div');
    card.className = 'record';
    card.style.cursor = 'pointer';
    card.style.padding = '15px';
    card.style.marginBottom = '12px';

    card.append(
      elemento('b', `Estrutura ${registro.numero} • ${registro.tipo}`),
      elemento(
        'small',
        registro.linhas_transmissao?.nome || 'Linha não identificada'
      ),
      elemento(
        'small',
        `GPS: ${registro.latitude}, ${registro.longitude}`
      )
    );

    const abrir = elemento('button', 'Abrir ficha da estrutura');
    abrir.type = 'button';

    const executar = () => abrirFicha(registro);

    card.addEventListener('click', executar);

    abrir.addEventListener('click', event => {
      event.stopPropagation();
      executar();
    });

    card.append(abrir);

    if (administrador) {
      const editar = elemento('button', 'Editar estrutura');
      editar.type = 'button';
      editar.className = 'secondary';

      editar.addEventListener('click', event => {
        event.stopPropagation();
        iniciarEdicaoEstrutura(registro);
      });

      card.append(editar);
    }

    lista.append(card);
  });

  if ($('session')) {
    $('session').textContent =
      `${administrador ? 'Administrador' : 'Usuário'} conectado • ` +
      `Estruturas ${origem === 'offline'
        ? 'salvas no aparelho (offline)'
        : 'atualizadas'}`;
  }
}

async function carregarEstruturas() {
  const lista = $('records');

  if (lista) lista.textContent = 'Carregando estruturas...';

  try {
    if (!navigator.onLine) throw new Error('Sem internet');

    const { data, error } = await supabase
      .from('estruturas')
      .select(`
        id, numero, tipo, latitude, longitude, linha_id,
        linhas_transmissao(nome, tensao_kv)
      `)
      .order('numero');

    if (error) throw error;

    if (typeof salvarEstruturasOffline === 'function') {
      try {
        await salvarEstruturasOffline(data || []);
      } catch (erroOffline) {
        console.warn('Não foi possível atualizar o cache local:', erroOffline);
      }
    }

    exibirEstruturas(data || [], 'online');
  } catch (error) {
    console.warn('Falha ao consultar Supabase:', error);

    try {
      if (typeof buscarEstruturasOffline !== 'function') {
        throw new Error('Função de leitura offline não encontrada.');
      }

      const locais = await buscarEstruturasOffline();

      if (locais?.length) {
        exibirEstruturas(locais, 'offline');
      } else if (lista) {
        lista.textContent =
          'Sem conexão e ainda não há estruturas salvas neste aparelho. ' +
          'Conecte-se à internet para carregar a lista.';
      }
    } catch (erroLocal) {
      console.error('Falha ao consultar estruturas locais:', erroLocal);

      if (lista) {
        lista.textContent =
          'Não foi possível carregar as estruturas. ' +
          'Verifique a conexão e tente novamente.';
      }
    }
  }
}

async function abrirFicha(registro) {
  try {
    estruturaSelecionada = registro;
    inspecaoEditando = null;

    if ($('detailPanel')) $('detailPanel').hidden = false;

    const info = $('detailInfo');

    if (info) {
      info.replaceChildren();

      [
        `Número: ${registro.numero}`,
        `Linha: ${registro.linhas_transmissao?.nome || 'Não identificada'}`,
        `Tensão: ${registro.linhas_transmissao?.tensao_kv || 'Não informada'} kV`,
        `Tipo: ${registro.tipo}`,
        `Latitude: ${registro.latitude}`,
        `Longitude: ${registro.longitude}`
      ].forEach(item => info.append(elemento('p', item)));
    }

    if ($('mapBtn')) {
      $('mapBtn').onclick = () => {
        if (
          registro.latitude == null ||
          registro.longitude == null
        ) {
          alert('Esta estrutura não possui coordenadas cadastradas.');
          return;
        }

        const url =
          `https://www.google.com/maps?q=${registro.latitude},${registro.longitude}`;

        window.open(url, '_blank', 'noopener,noreferrer');
      };
    }

    if ($('photoGallery')) {
      $('photoGallery').textContent = 'Preparando fotografias...';
    }

    $('detailPanel')?.scrollIntoView({
      behavior: 'smooth',
      block: 'start'
    });

    if (administrador) {
      limparFormularioInspecao();
    }

    await carregarFotos(registro.id);

    if (administrador) {
      await carregarInspecoes(registro.id);
    }
  } catch (error) {
    alert('Erro ao abrir ficha: ' + error.message);
  }
}

/* FOTOGRAFIAS DA ESTRUTURA */

async function carregarFotos(estruturaId) {
  const galeria = $('photoGallery');
  if (!galeria) return;

  galeria.textContent = 'Carregando fotografias...';

  if (!administrador) {
    galeria.textContent =
      'Acesso às fotografias restrito ao administrador.';
    return;
  }

  if (!navigator.onLine) {
    galeria.textContent = 'Fotografias disponíveis quando houver internet.';
    return;
  }

  try {
    const { data, error } = await supabase
      .from('fotos_estruturas')
      .select('id, nome_arquivo, caminho_arquivo, criado_em')
      .eq('estrutura_id', estruturaId)
      .order('criado_em', { ascending: false });

    if (error) throw error;

    galeria.replaceChildren();

    if (!data?.length) {
      galeria.textContent = 'Nenhuma fotografia cadastrada.';
      return;
    }

    for (const foto of data) {
      const card = elemento('div');
      card.className = 'record';

      const { data: imagem, error: erroImagem } = await supabase
        .storage.from(BUCKET)
        .createSignedUrl(foto.caminho_arquivo, 3600);

      if (erroImagem) {
        card.append(elemento('p', 'Não foi possível abrir a fotografia.'));
      } else {
        const img = document.createElement('img');

        img.src = imagem.signedUrl;
        img.alt = foto.nome_arquivo || 'Fotografia da estrutura';
        img.style.width = '100%';
        img.style.maxWidth = '450px';
        img.style.borderRadius = '8px';

        const links = criarLinkFoto(imagem.signedUrl, foto.nome_arquivo, img);

        card.append(links.linkImagem, links.link);
      }

      card.append(elemento(
        'small',
        foto.criado_em
          ? new Date(foto.criado_em).toLocaleString('pt-BR')
          : ''
      ));

      const excluir = elemento('button', 'Excluir fotografia');
      excluir.type = 'button';
      excluir.className = 'danger';

      excluir.addEventListener('click', async () => {
        if (!administrador) return;

        if (!confirm('Deseja realmente excluir esta fotografia?')) return;

        excluir.disabled = true;

        try {
          const { error: erroArquivo } = await supabase
            .storage.from(BUCKET)
            .remove([foto.caminho_arquivo]);

          if (erroArquivo) throw erroArquivo;

          const { error: erroBanco } = await supabase
            .from('fotos_estruturas')
            .delete()
            .eq('id', foto.id);

          if (erroBanco) throw erroBanco;

          mensagem('photoMsg', 'Fotografia excluída com sucesso.');
          await carregarFotos(estruturaId);
        } catch (error) {
          mensagem('photoMsg', error.message, true);
          excluir.disabled = false;
        }
      });

      card.append(excluir);
      galeria.append(card);
    }
  } catch (error) {
    galeria.textContent =
      'Erro ao consultar fotografias: ' + error.message;
  }
}

/* FORMULÁRIO DAS SEIS CATEGORIAS */

function criarCamposCategorias() {
  const container = $('categoryFields');

  if (!container || container.dataset.criado === 'sim') return;

  container.replaceChildren();

  CATEGORIAS.forEach((categoria, indice) => {
    const numero = indice + 1;
    const bloco = elemento('section');
    bloco.className = 'category-card';

    const titulo = elemento('h3', categoria);

    const labelCondicao = elemento('label', 'Condição');
    const condicao = document.createElement('select');

    condicao.id = `cat${numero}Condition`;

    condicao.innerHTML = `
      <option value="">Selecione a condição</option>
      <option value="Boa">Boa</option>
      <option value="Regular">Regular</option>
      <option value="Ruim">Ruim</option>
      <option value="Crítica">Crítica</option>
    `;

    labelCondicao.append(condicao);

    const labelDescricao = elemento('label', 'Descrição');
    const descricao = document.createElement('textarea');

    descricao.id = `cat${numero}Description`;
    descricao.rows = 3;
    descricao.placeholder =
      `Descreva a situação de ${categoria.toLowerCase()}...`;

    labelDescricao.append(descricao);

    const labelAnomalia = elemento('label', 'Anomalia identificada');
    const anomalia = document.createElement('textarea');

    anomalia.id = `cat${numero}Anomaly`;
    anomalia.rows = 2;
    anomalia.placeholder =
      'Informe a anomalia ou deixe em branco se não houver.';

    labelAnomalia.append(anomalia);

    const tituloFotos = elemento('label', 'Fotografias');

    tituloFotos.style.display = 'block';
    tituloFotos.style.fontWeight = 'bold';
    tituloFotos.style.marginTop = '12px';

    const fotos = document.createElement('input');

    fotos.type = 'file';
    fotos.id = `cat${numero}Photos`;
    fotos.accept = 'image/*';
    fotos.multiple = true;
    fotos.style.display = 'block';
    fotos.style.width = '100%';
    fotos.style.marginTop = '8px';

    const ajudaFotos = elemento(
      'small',
      'Fotografe pelo celular ou selecione imagens da galeria. ' +
      'Você pode adicionar mais de uma foto.'
    );

    ajudaFotos.style.display = 'block';
    ajudaFotos.style.marginTop = '6px';

    const contadorFotos = elemento(
      'small',
      'Nenhuma fotografia selecionada.'
    );

    contadorFotos.style.display = 'block';
    contadorFotos.style.marginTop = '6px';

    fotos.addEventListener('change', () => {
      const quantidade = fotos.files?.length || 0;

      contadorFotos.textContent = quantidade
        ? `${quantidade} fotografia(s) selecionada(s).`
        : 'Nenhuma fotografia selecionada.';
    });

    bloco.append(
      titulo,
      labelCondicao,
      labelDescricao,
      labelAnomalia,
      tituloFotos,
      fotos,
      ajudaFotos,
      contadorFotos
    );

    container.append(bloco);
  });

  container.dataset.criado = 'sim';
}

function limparFormularioInspecao() {
  inspecaoEditando = null;

  const formulario = $('inspectionForm');
  if (!formulario) return;

  formulario.reset();

  if ($('inspectionDate')) {
    $('inspectionDate').value = dataLocalISO();
  }

  if ($('inspectionFormTitle')) {
    $('inspectionFormTitle').textContent = 'Nova inspeção';
  }

  if ($('saveInspectionBtn')) {
    $('saveInspectionBtn').textContent = 'Salvar inspeção';
  }

  if ($('cancelInspectionBtn')) {
    $('cancelInspectionBtn').hidden = true;
  }

  CATEGORIAS.forEach((categoria, indice) => {
    const n = indice + 1;

    if ($(`cat${n}Condition`)) $(`cat${n}Condition`).value = '';
    if ($(`cat${n}Description`)) $(`cat${n}Description`).value = '';
    if ($(`cat${n}Anomaly`)) $(`cat${n}Anomaly`).value = '';

    const campoFotos = $(`cat${n}Photos`);

    if (campoFotos) {
      campoFotos.value = '';

      const contador =
        campoFotos.parentElement?.querySelector('small:last-child');

      if (contador) {
        contador.textContent = 'Nenhuma fotografia selecionada.';
      }
    }
  });

  mensagem('inspectionMsg', '');
}

function lerItensFormulario() {
  return CATEGORIAS.map((categoria, indice) => {
    const n = indice + 1;

    return {
      categoria,
      condicao: $(`cat${n}Condition`)?.value || null,
      descricao: $(`cat${n}Description`)?.value.trim() || null,
      anomalia: $(`cat${n}Anomaly`)?.value.trim() || null
    };
  });
}

async function carregarItensInspecao(inspecaoId) {
  const { data, error } = await supabase
    .from('itens_inspecao')
    .select('id, categoria, condicao, descricao, anomalia')
    .eq('inspecao_id', inspecaoId);

  if (error) throw error;

  return data || [];
}

function preencherItensFormulario(itens) {
  CATEGORIAS.forEach((categoria, indice) => {
    const n = indice + 1;

    const item = itens.find(
      registro => registro.categoria === categoria
    );

    if ($(`cat${n}Condition`)) {
      $(`cat${n}Condition`).value = item?.condicao || '';
    }

    if ($(`cat${n}Description`)) {
      $(`cat${n}Description`).value = item?.descricao || '';
    }

    if ($(`cat${n}Anomaly`)) {
      $(`cat${n}Anomaly`).value = item?.anomalia || '';
    }
  });
}

async function salvarItensInspecao(inspecaoId) {
  const itens = lerItensFormulario().map(item => ({
    ...item,
    inspecao_id: inspecaoId
  }));

  const { error } = await supabase
    .from('itens_inspecao')
    .upsert(itens, {
      onConflict: 'inspecao_id,categoria'
    });

  if (error) throw error;
}

/* ENVIO DAS FOTOS DA INSPEÇÃO */

async function salvarFotosSelecionadas(inspecaoId) {
  let enviados = 0;
  let falhas = 0;
  const erros = [];

  for (let indice = 0; indice < CATEGORIAS.length; indice++) {
    const categoria = CATEGORIAS[indice];
    const numero = indice + 1;
    const campo = $(`cat${numero}Photos`);

    const arquivos = Array.from(campo?.files || []);

    if (!arquivos.length) continue;

    const pastaCategoria = categoria
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]/g, '');

    for (const arquivo of arquivos) {
      if (!arquivo.type.startsWith('image/')) {
        falhas++;
        erros.push(`${categoria}: ${arquivo.name} não é uma imagem.`);
        continue;
      }

      const nomeSeguro = arquivo.name.replace(
        /[^a-zA-Z0-9._-]/g,
        '_'
      );

      const caminho =
        `inspecoes/${inspecaoId}/${pastaCategoria}/` +
        `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${nomeSeguro}`;

      try {
        const { error: erroUpload } = await supabase
          .storage.from(BUCKET)
          .upload(caminho, arquivo, {
            contentType: arquivo.type,
            upsert: false
          });

        if (erroUpload) throw erroUpload;

        const { error: erroCadastro } = await supabase
          .from('fotos_inspecoes')
          .insert({
            inspecao_id: inspecaoId,
            categoria,
            nome_arquivo: arquivo.name,
            caminho_arquivo: caminho
          });

        if (erroCadastro) {
          await supabase.storage.from(BUCKET).remove([caminho]);
          throw erroCadastro;
        }

        enviados++;
      } catch (error) {
        falhas++;
        erros.push(`${categoria} / ${arquivo.name}: ${error.message}`);
      }
    }
  }

  return { enviados, falhas, erros };
}

/* FILA OFFLINE: a inspeção é guardada no celular e só sai daqui após o envio */

function operacaoFila(modo, acao) {
  return new Promise((resolve, reject) => {
    const abrir = indexedDB.open('lt-fila', 1);
    abrir.onupgradeneeded = () =>
      abrir.result.createObjectStore('pendentes', { keyPath: 'id' });
    abrir.onerror = () => reject(abrir.error);
    abrir.onsuccess = () => {
      const db = abrir.result;
      const tx = db.transaction('pendentes', modo);
      const pedido = acao(tx.objectStore('pendentes'));
      tx.oncomplete = () => { db.close(); resolve(pedido.result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

const gravarPendente = p => operacaoFila('readwrite', loja => loja.put(p));
const removerPendente = id => operacaoFila('readwrite', loja => loja.delete(id));
const listarPendentes = () => operacaoFila('readonly', loja => loja.getAll());

function montarPendente(dados) {
  const fotos = [];
  CATEGORIAS.forEach((categoria, indice) => {
    const pasta = categoria.normalize('NFD').replace(/[^a-zA-Z0-9]/g, '');
    for (const arquivo of $(`cat${indice + 1}Photos`)?.files || []) {
      const nome = arquivo.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const unico = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      fotos.push({ categoria, pasta, arquivo, nome: arquivo.name,
        sufixo: `${unico}-${nome}` });
    }
  });

  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    dados,
    itens: lerItensFormulario(),
    fotos,
    inspecaoId: null
  };
}

async function enviarPendente(p) {
  if (!p.inspecaoId) {
    const { data, error } = await supabase
      .from('inspecoes').insert(p.dados).select('id').single();
    if (error) throw error;
    p.inspecaoId = data.id;
    await gravarPendente(p);
  }

  const { error: erroItens } = await supabase
    .from('itens_inspecao')
    .upsert(p.itens.map(item => ({ ...item, inspecao_id: p.inspecaoId })),
      { onConflict: 'inspecao_id,categoria' });
  if (erroItens) throw erroItens;

  while (p.fotos.length) {
    const foto = p.fotos[0];
    const caminho = `inspecoes/${p.inspecaoId}/${foto.pasta}/${foto.sufixo}`;

    const { error: erroUpload } = await supabase.storage.from(BUCKET)
      .upload(caminho, foto.arquivo, { contentType: foto.arquivo.type });
    // "já existe" = o arquivo subiu numa tentativa anterior
    if (erroUpload && !/exist/i.test(erroUpload.message)) throw erroUpload;

    const { data: jaCadastrada, error: erroBusca } = await supabase
      .from('fotos_inspecoes').select('id').eq('caminho_arquivo', caminho);
    if (erroBusca) throw erroBusca;

    if (!jaCadastrada.length) {
      const { error } = await supabase.from('fotos_inspecoes').insert({
        inspecao_id: p.inspecaoId,
        categoria: foto.categoria,
        nome_arquivo: foto.nome,
        caminho_arquivo: caminho
      });
      if (error) throw error;
    }

    p.fotos.shift();
    await gravarPendente(p);
  }

  await removerPendente(p.id);
}

let filaAtual = Promise.resolve();

function sincronizarPendentes() {
  const executar = async () => {
    const resultado = { enviadas: 0, erro: null };
    if (!navigator.onLine || !administrador) return resultado;

    for (const p of await listarPendentes()) {
      try {
        await enviarPendente(p);
        resultado.enviadas++;
      } catch (error) {
        console.warn('Envio pendente:', error);
        resultado.erro = error.message;
      }
    }
    return resultado;
  };

  filaAtual = filaAtual.then(executar, executar);
  return filaAtual;
}

async function sincronizarEAtualizar() {
  const { enviadas } = await sincronizarPendentes();
  if (enviadas && estruturaSelecionada) {
    await carregarInspecoes(estruturaSelecionada.id);
  }
}

window.addEventListener('online', sincronizarEAtualizar);

/* HISTÓRICO DE INSPEÇÕES — SOMENTE ADMINISTRADOR */

async function carregarInspecoes(estruturaId) {
  if (navigator.onLine) {
    await carregarInspecoesServidor(estruturaId);
  } else if ($('inspectionHistory')) {
    $('inspectionHistory').textContent =
      'Sem internet: o histórico já enviado aparece quando houver conexão.';
  }

  if (!administrador) return;

  const pendentes = (await listarPendentes())
    .filter(p => p.dados.estrutura_id === estruturaId);

  for (const p of pendentes) {
    const card = elemento('div');
    card.className = 'record';
    card.append(
      elemento('h3', `⏳ Aguardando envio • ${p.dados.data_inspecao}`),
      elemento('p', `Responsável: ${p.dados.responsavel || 'Não informado'}`),
      elemento('p', `Fotos por enviar: ${p.fotos.length}`)
    );
    $('inspectionHistory')?.prepend(card);
  }
}

async function carregarInspecoesServidor(estruturaId) {
  const historico = $('inspectionHistory');
  if (!historico) return;

  historico.textContent = 'Carregando histórico...';

  if (!administrador) {
    historico.textContent = 'Acesso restrito ao administrador.';
    return;
  }

  try {
    const { data, error } = await supabase
      .from('inspecoes')
      .select(`
        id, estrutura_id, data_inspecao, responsavel,
        condicao_geral, anomalias, servicos_executados,
        observacoes, criado_em
      `)
      .eq('estrutura_id', estruturaId)
      .order('data_inspecao', { ascending: false });

    if (error) throw error;

    historico.replaceChildren();

    if (!data?.length) {
      historico.textContent = 'Nenhuma inspeção cadastrada.';
      return;
    }

    for (const inspecao of data) {
      const card = elemento('div');
      card.className = 'record';
      card.style.padding = '16px';
      card.style.marginBottom = '18px';

      card.append(
        elemento('h3', `Inspeção • ${inspecao.data_inspecao}`),
        elemento(
          'p',
          `Responsável: ${inspecao.responsavel || 'Não informado'}`
        )
      );

      const gerais = elemento('section');

      gerais.style.padding = '12px';
      gerais.style.background = '#f1f5f8';
      gerais.style.borderRadius = '10px';
      gerais.style.marginBottom = '14px';

      gerais.append(
        elemento('h4', 'Dados gerais da inspeção'),
        elemento(
          'p',
          `Condição geral: ${inspecao.condicao_geral || 'Não informada'}`
        ),
        elemento(
          'p',
          `Anomalias gerais: ${inspecao.anomalias || 'Nenhuma informação'}`
        ),
        elemento(
          'p',
          `Serviços executados: ${inspecao.servicos_executados || 'Nenhuma informação'}`
        ),
        elemento(
          'p',
          `Observações: ${inspecao.observacoes || 'Nenhuma informação'}`
        )
      );

      card.append(gerais);

      const resultadoItens = await supabase
        .from('itens_inspecao')
        .select('categoria, condicao, descricao, anomalia')
        .eq('inspecao_id', inspecao.id);

      const itens = resultadoItens.data || [];

      if (resultadoItens.error) {
        card.append(elemento(
          'p',
          'Erro ao consultar categorias: ' +
          resultadoItens.error.message
        ));
      }

      const resultadoFotos = await supabase
        .from('fotos_inspecoes')
        .select('id, nome_arquivo, caminho_arquivo, criado_em, categoria')
        .eq('inspecao_id', inspecao.id)
        .order('criado_em', { ascending: false });

      const fotos = resultadoFotos.data || [];

      if (resultadoFotos.error) {
        card.append(elemento(
          'p',
          'Erro ao consultar fotografias: ' +
          resultadoFotos.error.message
        ));
      }

      async function exibirFotos(listaFotos, galeria) {
        galeria.replaceChildren();

        if (!listaFotos.length) {
          galeria.append(elemento('p', 'Nenhuma fotografia anexada.'));
          return;
        }

        for (const foto of listaFotos) {
          const itemFoto = elemento('div');

          itemFoto.style.marginTop = '12px';
          itemFoto.style.padding = '10px';
          itemFoto.style.border = '1px solid #e0e0e0';
          itemFoto.style.borderRadius = '8px';

          const { data: imagem, error: erroImagem } = await supabase
            .storage.from(BUCKET)
            .createSignedUrl(foto.caminho_arquivo, 3600);

          if (erroImagem) {
            itemFoto.append(
              elemento('p', 'Não foi possível abrir a fotografia.')
            );
          } else {
            const img = document.createElement('img');

            img.src = imagem.signedUrl;
            img.alt = foto.nome_arquivo || 'Foto da inspeção';
            img.style.width = '100%';
            img.style.maxWidth = '450px';
            img.style.borderRadius = '8px';
            img.style.display = 'block';

            const links = criarLinkFoto(
              imagem.signedUrl,
              foto.nome_arquivo,
              img
            );

            itemFoto.append(links.linkImagem, links.link);
          }

          itemFoto.append(elemento(
            'small',
            foto.criado_em
              ? new Date(foto.criado_em).toLocaleString('pt-BR')
              : ''
          ));

          const excluirFoto = elemento('button', 'Excluir fotografia');

          excluirFoto.type = 'button';
          excluirFoto.className = 'danger';

          excluirFoto.addEventListener('click', async () => {
            if (!administrador) return;

            if (!confirm('Deseja realmente excluir esta fotografia?')) {
              return;
            }

            excluirFoto.disabled = true;

            try {
              const { error: erroArquivo } = await supabase
                .storage.from(BUCKET)
                .remove([foto.caminho_arquivo]);

              if (erroArquivo) throw erroArquivo;

              const { error: erroBanco } = await supabase
                .from('fotos_inspecoes')
                .delete()
                .eq('id', foto.id);

              if (erroBanco) throw erroBanco;

              mensagem('inspectionMsg', 'Fotografia excluída.');

              await carregarInspecoes(estruturaId);
            } catch (error) {
              mensagem('inspectionMsg', error.message, true);
              excluirFoto.disabled = false;
            }
          });

          itemFoto.append(excluirFoto);
          galeria.append(itemFoto);
        }
      }

      card.append(elemento('h4', 'Avaliação por categoria'));

      for (const categoria of CATEGORIAS) {
        const item = itens.find(
          registro => registro.categoria === categoria
        );

        const bloco = elemento('section');

        bloco.className = 'category-card';
        bloco.style.border = '1px solid #dce4ea';
        bloco.style.borderRadius = '10px';
        bloco.style.padding = '13px';
        bloco.style.marginBottom = '12px';
        bloco.style.background = '#ffffff';

        const nome = elemento('h4', categoria);
        nome.style.marginTop = '0';

        bloco.append(
          nome,
          elemento('p', `Condição: ${item?.condicao || 'Não registrada'}`),
          elemento('p', `Descrição: ${item?.descricao || 'Não informada'}`),
          elemento('p', `Anomalia: ${item?.anomalia || 'Nenhuma informada'}`)
        );

        const tituloFotos = elemento(
          'b',
          `Fotografias de ${categoria}`
        );

        tituloFotos.style.display = 'block';
        tituloFotos.style.marginTop = '12px';

        const galeria = elemento('div');
        galeria.className = 'inspectionPhotos';
        galeria.dataset.categoria = categoria;

        const fotosCategoria = fotos.filter(
          foto => foto.categoria === categoria
        );

        await exibirFotos(fotosCategoria, galeria);

        bloco.append(tituloFotos, galeria);
        card.append(bloco);
      }

      const fotosGerais = fotos.filter(foto => !foto.categoria);

      const secaoFotosGerais = elemento('section');

      secaoFotosGerais.style.padding = '12px';
      secaoFotosGerais.style.marginTop = '14px';
      secaoFotosGerais.style.border = '1px solid #dce4ea';
      secaoFotosGerais.style.borderRadius = '10px';

      secaoFotosGerais.append(
        elemento('h4', 'Fotos gerais da inspeção')
      );

      const galeriaGeral = elemento('div');

      await exibirFotos(fotosGerais, galeriaGeral);

      secaoFotosGerais.append(galeriaGeral);
      card.append(secaoFotosGerais);

      const editar = elemento('button', 'Editar inspeção');

      editar.type = 'button';
      editar.className = 'secondary';

      editar.addEventListener('click', async () => {
        await preencherFormularioInspecao(inspecao);
      });

      const excluir = elemento('button', 'Excluir inspeção');

      excluir.type = 'button';
      excluir.className = 'danger';

      excluir.addEventListener('click', async () => {
        if (!administrador) return;

        if (!confirm(
          'Deseja realmente excluir esta inspeção e suas fotografias?'
        )) {
          return;
        }

        excluir.disabled = true;

        try {
          const { data: fotosInspecao, error: erroConsulta } =
            await supabase
              .from('fotos_inspecoes')
              .select('caminho_arquivo')
              .eq('inspecao_id', inspecao.id);

          if (erroConsulta) throw erroConsulta;

          if (fotosInspecao?.length) {
            const { error: erroArquivos } = await supabase
              .storage.from(BUCKET)
              .remove(
                fotosInspecao.map(foto => foto.caminho_arquivo)
              );

            if (erroArquivos) throw erroArquivos;
          }

          const { error: erroExclusao } = await supabase
            .from('inspecoes')
            .delete()
            .eq('id', inspecao.id)
            .eq('estrutura_id', estruturaId);

          if (erroExclusao) throw erroExclusao;

          mensagem(
            'inspectionMsg',
            'Inspeção e fotografias excluídas.'
          );

          await carregarInspecoes(estruturaId);
        } catch (error) {
          mensagem('inspectionMsg', error.message, true);
          excluir.disabled = false;
        }
      });

      card.append(editar, excluir);
      historico.append(card);
    }
  } catch (error) {
    historico.textContent =
      'Erro ao carregar histórico: ' + error.message;
  }
}

async function preencherFormularioInspecao(inspecao) {
  try {
    const itens = await carregarItensInspecao(inspecao.id);

    limparFormularioInspecao();
    inspecaoEditando = inspecao.id;

    if ($('inspectionDate')) {
      $('inspectionDate').value = inspecao.data_inspecao || '';
    }

    if ($('inspectionResponsible')) {
      $('inspectionResponsible').value = inspecao.responsavel || '';
    }

    if ($('inspectionCondition')) {
      $('inspectionCondition').value = inspecao.condicao_geral || '';
    }

    if ($('inspectionAnomalies')) {
      $('inspectionAnomalies').value = inspecao.anomalias || '';
    }

    if ($('inspectionServices')) {
      $('inspectionServices').value =
        inspecao.servicos_executados || '';
    }

    if ($('inspectionNotes')) {
      $('inspectionNotes').value = inspecao.observacoes || '';
    }

    preencherItensFormulario(itens);

    if ($('inspectionFormTitle')) {
      $('inspectionFormTitle').textContent = 'Editar inspeção';
    }

    if ($('saveInspectionBtn')) {
      $('saveInspectionBtn').textContent = 'Salvar alterações';
    }

    if ($('cancelInspectionBtn')) {
      $('cancelInspectionBtn').hidden = false;
    }

    $('inspectionForm')?.scrollIntoView({
      behavior: 'smooth',
      block: 'start'
    });
  } catch (error) {
    mensagem(
      'inspectionMsg',
      'Erro ao carregar itens: ' + error.message,
      true
    );
  }
}

/* SALVAR OU ATUALIZAR INSPEÇÃO */

registrarEvento('inspectionForm', 'submit', async event => {
  event.preventDefault();

  if (!administrador || !estruturaSelecionada) {
    mensagem('inspectionMsg', 'Acesso não autorizado.', true);
    return;
  }

  const botao = $('saveInspectionBtn');

  if (!botao) return;

  botao.disabled = true;
  botao.textContent = 'Salvando inspeção e fotografias...';

  const estavaEditando = inspecaoEditando !== null;

  const dados = {
    estrutura_id: estruturaSelecionada.id,
    data_inspecao: $('inspectionDate').value,
    responsavel: $('inspectionResponsible').value.trim(),
    condicao_geral: $('inspectionCondition').value,
    anomalias: $('inspectionAnomalies').value.trim(),
    servicos_executados: $('inspectionServices').value.trim(),
    observacoes: $('inspectionNotes').value.trim()
  };

  try {
    // Inspeção nova: grava primeiro no celular, depois tenta enviar.
    if (!estavaEditando) {
      const pendente = montarPendente(dados);
      await gravarPendente(pendente);
      limparFormularioInspecao();

      const { erro } = await sincronizarPendentes();
      const aindaPendente = (await listarPendentes())
        .some(p => p.id === pendente.id);

      await carregarInspecoes(estruturaSelecionada.id);

      mensagem(
        'inspectionMsg',
        !aindaPendente
          ? 'Inspeção cadastrada com sucesso!'
          : 'Inspeção guardada no celular. Será enviada quando houver internet.' +
            (erro && navigator.onLine ? ` Detalhe: ${erro}` : '')
      );
      return;
    }

    if (!navigator.onLine) {
      throw new Error('Conecte-se à internet para editar uma inspeção.');
    }

    let inspecaoId = inspecaoEditando;

    if (estavaEditando) {
      const { error } = await supabase
        .from('inspecoes')
        .update(dados)
        .eq('id', inspecaoEditando)
        .eq('estrutura_id', estruturaSelecionada.id);

      if (error) throw error;
    } else {
      const { data, error } = await supabase
        .from('inspecoes')
        .insert(dados)
        .select('id')
        .single();

      if (error) throw error;

      inspecaoId = data.id;

      // Se uma etapa seguinte falhar, a próxima tentativa atualiza
      // a inspeção criada em vez de criar outra duplicada.
      inspecaoEditando = inspecaoId;
    }

    await salvarItensInspecao(inspecaoId);

    const resultadoFotos = await salvarFotosSelecionadas(inspecaoId);

    if (resultadoFotos.falhas > 0) {
      CATEGORIAS.forEach((categoria, indice) => {
        const campo = $(`cat${indice + 1}Photos`);
        if (campo) campo.value = '';
      });

      if ($('inspectionFormTitle')) {
        $('inspectionFormTitle').textContent =
          'Inspeção salva — revisar fotografias';
      }

      await carregarInspecoes(estruturaSelecionada.id);

      mensagem(
        'inspectionMsg',
        `Os dados foram salvos. ${resultadoFotos.enviados} foto(s) enviada(s), ` +
        `mas ${resultadoFotos.falhas} não foram enviadas. ` +
        `Selecione novamente as fotos que faltaram e salve as alterações. ` +
        `Detalhes: ${resultadoFotos.erros.join(' | ')}`,
        true
      );

      return;
    }

    const mensagemSucesso = estavaEditando
      ? 'Inspeção atualizada com sucesso!'
      : 'Inspeção cadastrada com sucesso!';

    limparFormularioInspecao();

    await carregarInspecoes(estruturaSelecionada.id);

    mensagem(
      'inspectionMsg',
      resultadoFotos.enviados > 0
        ? `${mensagemSucesso} ${resultadoFotos.enviados} fotografia(s) enviada(s).`
        : mensagemSucesso
    );
  } catch (error) {
    mensagem(
      'inspectionMsg',
      'Erro ao salvar: ' + error.message,
      true
    );
  } finally {
    botao.disabled = false;

    botao.textContent = inspecaoEditando !== null
      ? 'Salvar alterações e enviar fotos'
      : 'Salvar inspeção';
  }
});

registrarEvento(
  'cancelInspectionBtn',
  'click',
  limparFormularioInspecao
);

/* LOGIN */

registrarEvento('loginBtn', 'click', async () => {
  const email = $('email')?.value.trim();
  const password = $('password')?.value;

  if (!email || !password) {
    mensagem('loginMsg', 'Informe e-mail e senha.', true);
    return;
  }

  const botao = $('loginBtn');

  botao.disabled = true;
  mensagem('loginMsg', 'Entrando...');

  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password
    });

    if (error) throw error;

    mostrarAplicativo(data.user);
    mensagem('loginMsg', '');

    await carregarEstruturas();
    await sincronizarEAtualizar();
  } catch (error) {
    console.error('Erro no login:', error);

    mensagem(
      'loginMsg',
      'Não foi possível entrar: ' + error.message,
      true
    );
  } finally {
    botao.disabled = false;
  }
});

/* SAIR */

registrarEvento('logoutBtn', 'click', async () => {
  const botao = $('logoutBtn');

  if (!navigator.onLine) {
    alert('Sem internet: não saia, ou você não conseguirá entrar de novo.');
    return;
  }

  if (botao) botao.disabled = true;

  try {
    const { error } = await supabase.auth.signOut();

    if (error) throw error;

    mostrarLogin();
  } catch (error) {
    alert('Erro ao sair: ' + error.message);
  } finally {
    if (botao) botao.disabled = false;
  }
});

/* ATUALIZAR LISTA */

registrarEvento('refreshBtn', 'click', async () => {
  await carregarEstruturas();
  await sincronizarEAtualizar();
});

/* VOLTAR DA FICHA */

registrarEvento('backBtn', 'click', () => {
  if ($('detailPanel')) $('detailPanel').hidden = true;

  estruturaSelecionada = null;
  limparFormularioInspecao();
});

/* GPS */

registrarEvento('gpsBtn', 'click', () => {
  if (!navigator.geolocation) {
    mensagem('formMsg', 'GPS não disponível.', true);
    return;
  }

  mensagem('formMsg', 'Obtendo localização...');

  navigator.geolocation.getCurrentPosition(
    position => {
      if ($('lat')) {
        $('lat').value = position.coords.latitude;
      }

      if ($('lon')) {
        $('lon').value = position.coords.longitude;
      }

      mensagem('formMsg', 'Localização obtida com sucesso.');
    },
    error => {
      mensagem('formMsg', 'Erro no GPS: ' + error.message, true);
    },
    {
      enableHighAccuracy: true,
      timeout: 20000
    }
  );
});

/* EDIÇÃO DE ESTRUTURAS */

function limparEdicaoEstrutura() {
  estruturaEditando = null;

  $('towerForm')?.reset();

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

function iniciarEdicaoEstrutura(registro) {
  if (!administrador) {
    mensagem(
      'formMsg',
      'Somente o administrador pode editar estruturas.',
      true
    );
    return;
  }

  if (!navigator.onLine) {
    mensagem(
      'formMsg',
      'Conecte-se à internet para editar a estrutura.',
      true
    );
    return;
  }

  estruturaEditando = registro.id;

  $('numero').value = registro.numero ?? '';
  $('linha').value = registro.linhas_transmissao?.nome ?? '';
  $('tipo').value = registro.tipo ?? '';
  $('lat').value = registro.latitude ?? '';
  $('lon').value = registro.longitude ?? '';

  if ($('towerFormTitle')) {
    $('towerFormTitle').textContent =
      `Editar estrutura ${registro.numero}`;
  }

  if ($('saveTowerBtn')) {
    $('saveTowerBtn').textContent = 'Salvar alterações';
  }

  if ($('cancelTowerEditBtn')) {
    $('cancelTowerEditBtn').hidden = false;
  }

  mensagem('formMsg', 'Altere os campos necessários e salve.');

  $('towerForm')?.scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  });
}

registrarEvento(
  'cancelTowerEditBtn',
  'click',
  limparEdicaoEstrutura
);

/* CADASTRO E EDIÇÃO DE ESTRUTURAS */

registrarEvento('towerForm', 'submit', async event => {
  event.preventDefault();

  const botao = $('saveTowerBtn');

  if (botao) {
    botao.disabled = true;
    botao.textContent = 'Salvando...';
  }

  try {
    if (!navigator.onLine) {
      throw new Error('É necessário estar conectado à internet.');
    }

    if (estruturaEditando !== null && !administrador) {
      throw new Error('Somente o administrador pode editar estruturas.');
    }

    const nomeLinha = $('linha').value.trim();
    const numero = $('numero').value.trim();
    const tipo = $('tipo').value;

    const latitudeTexto = $('lat').value.trim();
    const longitudeTexto = $('lon').value.trim();

    const latitude = Number(latitudeTexto);
    const longitude = Number(longitudeTexto);

    if (!nomeLinha || !numero || !tipo) {
      throw new Error('Preencha todos os campos obrigatórios.');
    }

    if (
      !latitudeTexto ||
      !longitudeTexto ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      throw new Error('Informe coordenadas GPS válidas.');
    }

    const { data: linha, error: erroLinha } = await supabase
      .from('linhas_transmissao')
      .select('id')
      .eq('nome', nomeLinha)
      .single();

    if (erroLinha) throw erroLinha;

    if (!linha) {
      throw new Error('Linha não encontrada. Confira o nome.');
    }

    const dados = {
      numero,
      linha_id: linha.id,
      tipo,
      latitude,
      longitude
    };

    if (estruturaEditando !== null) {
      const { data, error } = await supabase
        .from('estruturas')
        .update(dados)
        .eq('id', estruturaEditando)
        .select('id')
        .single();

      if (error) throw error;

      if (!data) {
        throw new Error('Estrutura não encontrada para atualização.');
      }

      limparEdicaoEstrutura();
      mensagem('formMsg', 'Estrutura atualizada com sucesso!');
    } else {
      const { error } = await supabase
        .from('estruturas')
        .insert(dados);

      if (error) throw error;

      $('towerForm').reset();
      $('linha').value = nomeLinha;

      mensagem('formMsg', 'Estrutura cadastrada com sucesso!');
    }

    await carregarEstruturas();
  } catch (error) {
    mensagem(
      'formMsg',
      'Erro ao salvar: ' + error.message,
      true
    );
  } finally {
    if (botao) {
      botao.disabled = false;

      botao.textContent = estruturaEditando !== null
        ? 'Salvar alterações'
        : 'Salvar estrutura';
    }
  }
});

/* FOTOGRAFIAS DAS ESTRUTURAS */

registrarEvento('uploadPhotoBtn', 'click', async () => {
  if (!administrador || !estruturaSelecionada) {
    mensagem('photoMsg', 'Acesso não autorizado.', true);
    return;
  }

  if (!navigator.onLine) {
    mensagem(
      'photoMsg',
      'Conecte-se à internet para enviar fotografias.',
      true
    );
    return;
  }

  const arquivos = Array.from($('photoInput')?.files || []);

  if (!arquivos.length) {
    mensagem('photoMsg', 'Selecione fotografias.', true);
    return;
  }

  const botao = $('uploadPhotoBtn');

  botao.disabled = true;

  let enviados = 0;
  let falhas = 0;
  const erros = [];

  try {
    for (const arquivo of arquivos) {
      if (!arquivo.type.startsWith('image/')) {
        falhas++;
        erros.push(`${arquivo.name}: arquivo não é uma imagem.`);
        continue;
      }

      const nomeSeguro = arquivo.name.replace(
        /[^a-zA-Z0-9._-]/g,
        '_'
      );

      const caminho =
        `estruturas/${estruturaSelecionada.id}/` +
        `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${nomeSeguro}`;

      try {
        const { error: erroUpload } = await supabase
          .storage.from(BUCKET)
          .upload(caminho, arquivo, {
            contentType: arquivo.type,
            upsert: false
          });

        if (erroUpload) throw erroUpload;

        const { error: erroCadastro } = await supabase
          .from('fotos_estruturas')
          .insert({
            estrutura_id: estruturaSelecionada.id,
            nome_arquivo: arquivo.name,
            caminho_arquivo: caminho
          });

        if (erroCadastro) {
          await supabase.storage.from(BUCKET).remove([caminho]);
          throw erroCadastro;
        }

        enviados++;
      } catch (error) {
        falhas++;
        erros.push(`${arquivo.name}: ${error.message}`);
      }
    }

    if ($('photoInput')) $('photoInput').value = '';

    if (enviados > 0) {
      mensagem(
        'photoMsg',
        `${enviados} fotografia(s) enviada(s) com sucesso.`
      );
    }

    if (falhas > 0) {
      mensagem(
        'photoMsg',
        `${enviados} enviada(s) e ${falhas} não enviada(s). ` +
        erros.join(' | '),
        true
      );
    }

    await carregarFotos(estruturaSelecionada.id);
  } catch (error) {
    mensagem('photoMsg', error.message, true);
  } finally {
    botao.disabled = false;
  }
});

/* INICIALIZAÇÃO */

// Recupera o usuário salvo no aparelho (para uso sem internet).
function usuarioSalvo() {
  try {
    const ref = new URL(SUPABASE_URL).hostname.split('.')[0];
    const salvo = localStorage.getItem(`sb-${ref}-auth-token`);
    return JSON.parse(salvo)?.user || null;
  } catch {
    return null;
  }
}

async function iniciar() {
  try {
    criarCamposCategorias();
    atualizarEstadoConexao();

    // Sem internet: entra direto com o login guardado no aparelho.
    if (!navigator.onLine) {
      const salvo = usuarioSalvo();

      if (salvo) {
        mostrarAplicativo(salvo);
        await carregarEstruturas();
      } else {
        mostrarLogin();
        mensagem(
          'loginMsg',
          'Nenhum login salvo neste aparelho. Conecte-se e entre uma vez.',
          true
        );
      }

      return;
    }

    const { data, error } = await supabase.auth.getSession();

    const usuario = data.session?.user ||
      (error?.name === 'AuthRetryableFetchError' ? usuarioSalvo() : null);

    if (usuario) {
      mostrarAplicativo(usuario);
      await carregarEstruturas();
      await sincronizarEAtualizar();
    } else if (error) {
      throw error;
    } else {
      mostrarLogin();
    }
  } catch (error) {
    console.error('Erro ao iniciar o aplicativo:', error);

    mostrarLogin();

    mensagem(
      'loginMsg',
      'Erro ao iniciar o aplicativo: ' + error.message,
      true
    );
  }
}

/* ALTERAÇÕES DE SESSÃO */

supabase.auth.onAuthStateChange(evento => {
  if (evento === 'SIGNED_OUT') {
    mostrarLogin();
  }
});

/* SERVICE WORKER */

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .catch(error => {
        console.error('Erro no Service Worker:', error);
      });
  });
}

iniciar();
/* ==========================================
   PAINEL DE SINCRONIZAÇÃO MANUAL
========================================== */

function criarPainelSincronizacao() {
  const app = $('app');

  if (!app || $('syncPanel')) return;

  const painel = elemento('section');
  painel.id = 'syncPanel';
  painel.className = 'record';
  painel.style.padding = '16px';
  painel.style.margin = '15px 0';
  painel.style.border = '1px solid #cbd5e1';
  painel.style.borderRadius = '12px';

  const titulo = elemento('h3', 'Sincronização de dados');

  const descricao = elemento(
    'p',
    'Envie os registros pendentes e atualize os dados do servidor.'
  );

  const status = elemento(
    'p',
    'Verificando registros pendentes...'
  );
  status.id = 'syncStatus';

  const botao = elemento('button', 'SINCRONIZAR AGORA');
  botao.id = 'syncButton';
  botao.type = 'button';
  botao.style.width = '100%';
  botao.style.padding = '13px';
  botao.style.fontWeight = 'bold';

  botao.addEventListener('click', executarSincronizacaoManual);

  painel.append(titulo, descricao, status, botao);

  const referencia = $('connectionStatus')?.parentElement;

  if (referencia && app.contains(referencia)) {
    referencia.insertAdjacentElement('afterend', painel);
  } else {
    app.prepend(painel);
  }

  atualizarPainelSincronizacao();
}

async function atualizarPainelSincronizacao() {
  const status = $('syncStatus');
  if (!status) return;

  try {
    const pendentes = await listarPendentes();

    status.textContent =
      `Inspeções aguardando envio: ${pendentes.length}. ` +
      (navigator.onLine
        ? 'Internet disponível.'
        : 'Sem internet. Os dados permanecem salvos neste aparelho.');

    status.style.color = pendentes.length
      ? '#b7791f'
      : '#167a42';
  } catch (error) {
    status.textContent =
      'Não foi possível consultar os registros pendentes.';
    status.style.color = '#c62828';
  }
}

async function executarSincronizacaoManual() {
  const botao = $('syncButton');
  const status = $('syncStatus');

  if (!botao || !status) return;

  if (!navigator.onLine) {
    status.textContent =
      'Sem internet. Conecte-se para sincronizar os dados.';
    status.style.color = '#c62828';
    return;
  }

  if (!usuarioAtual) {
    status.textContent =
      'Entre no aplicativo para realizar a sincronização.';
    status.style.color = '#c62828';
    return;
  }

  botao.disabled = true;
  botao.textContent = 'SINCRONIZANDO...';

  status.textContent = 'Enviando registros pendentes...';
  status.style.color = '#1769aa';

  try {
    const antes = await listarPendentes();

    const resultado = await sincronizarPendentes();

    await carregarEstruturas();

    const depois = await listarPendentes();

    const enviadas = antes.length - depois.length;

    if (estruturaSelecionada) {
      await carregarInspecoes(estruturaSelecionada.id);
    }

    if (resultado.erro) {
      status.textContent =
        `${enviadas} inspeção(ões) sincronizada(s). ` +
        `Ainda existem ${depois.length} pendente(s). ` +
        `Erro: ${resultado.erro}`;

      status.style.color = '#c62828';
    } else {
      status.textContent =
        `Sincronização concluída. ${enviadas} inspeção(ões) enviada(s). ` +
        `${depois.length} pendente(s). Estruturas atualizadas.`;

      status.style.color = '#167a42';
    }
  } catch (error) {
    status.textContent =
      'Falha na sincronização: ' + error.message;
    status.style.color = '#c62828';
  } finally {
    botao.disabled = false;
    botao.textContent = 'SINCRONIZAR AGORA';
    await atualizarPainelSincronizacao();
  }
}

window.addEventListener('online', atualizarPainelSincronizacao);
window.addEventListener('offline', atualizarPainelSincronizacao);

criarPainelSincronizacao();

