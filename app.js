import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY
} from './config.js';
import { salvarOffline, buscarTodosOffline } from './offline-db.js';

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
let administrador = false;
let estruturaSelecionada = null;
let inspecaoEditando = null;
let estruturaEditando = null;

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

function dataLocalISO() {
  const agora = new Date();
  const ano = agora.getFullYear();
  const mes = String(agora.getMonth() + 1).padStart(2, '0');
  const dia = String(agora.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}


function mostrarAplicativo(usuario) {
  usuarioAtual = usuario;
  administrador = usuario?.app_metadata?.role === 'admin';

  $('login').hidden = true;
  $('app').hidden = false;
  $('detailPanel').hidden = true;

  $('photoAccessMsg').textContent = administrador
    ? 'Você pode cadastrar e excluir fotografias.'
    : 'Acesso às fotografias restrito ao administrador.';

  $('photoAdmin').hidden = !administrador;
  $('inspectionAdmin').hidden = !administrador;

  $('session').textContent = administrador
    ? 'Administrador conectado'
    : 'Usuário conectado';

  atualizarEstadoConexao();
}


  

/* LOGIN */

$('loginBtn').addEventListener('click', async () => {
  const email = $('email').value.trim();
  const password = $('password').value;
  const botao = $('loginBtn');

  if (!email || !password) {
    mensagem('loginMsg', 'Informe e-mail e senha.', true);
    return;
  }

  botao.disabled = true;
  mensagem('loginMsg', 'Conectando ao Supabase...');

  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password
    });

    if (error) {
      mensagem('loginMsg', error.message, true);
      return;
    }

    if (!data?.user) {
      mensagem('loginMsg', 'Usuário não retornado pelo servidor.', true);
      return;
    }

    mostrarAplicativo(data.user);
    mensagem('loginMsg', '');
    await carregarEstruturas();

  } catch (error) {
    console.error('Erro no login:', error);
    mensagem(
      'loginMsg',
      'Falha de conexão: ' +
        (error.message || 'Não foi possível acessar o Supabase.'),
      true
    );
  } finally {
    botao.disabled = false;
  }
});


    if (error) {
      mensagem('loginMsg', error.message, true);
      return;
    }

    mostrarAplicativo(data.user);
    await carregarEstruturas();

  } catch (error) {
    console.error('Falha no login:', error);
    mensagem(
      'loginMsg',
      'Falha de conexão: ' +
        (error.message || 'Não foi possível acessar o Supabase.'),
      true
    );
  } finally {
    botao.disabled = false;
  }
});


function mostrarLogin() {
  usuarioAtual = null;
  administrador = false;
  estruturaSelecionada = null;
  inspecaoEditando = null;
  estruturaEditando = null;

  $('login').hidden = false;
  $('app').hidden = true;
  $('detailPanel').hidden = true;
  $('session').textContent = 'Não conectado';
}

async function carregarEstruturas() {
  const registros = $('records');
  registros.textContent = 'Carregando estruturas...';

  if (navigator.onLine) {
    try {
      const { data, error } = await supabase
        .from('estruturas')
        .select(`
          id, numero, tipo, latitude, longitude, linha_id,
          linhas_transmissao(nome, tensao_kv)
        `)
        .order('numero');

      if (error) throw error;

      for (const registro of (data || [])) {
        await salvarOffline('estruturas', registro);
      }
      exibirEstruturas(data || [], false);
      return;
    } catch (error) {
      console.warn('Falha ao consultar estruturas online:', error);
    }
  }

  try {
    const locais = await buscarTodosOffline('estruturas');
    if (locais?.length) {
      exibirEstruturas(locais, true);
    } else {
      registros.textContent = navigator.onLine
        ? 'Não foi possível consultar as estruturas. Verifique a conexão e tente novamente.'
        : 'Nenhuma estrutura foi salva neste aparelho. Conecte-se à internet para carregar a lista pela primeira vez.';
    }
  } catch (error) {
    console.error('Falha ao ler estruturas locais:', error);
    registros.textContent = 'Não foi possível acessar as estruturas salvas neste aparelho.';
  }
}

function exibirEstruturas(data, modoOffline = false) {
  const registros = $('records');
  registros.replaceChildren();

  if (modoOffline) {
    const aviso = elemento('p', 'MODO OFFLINE — exibindo estruturas salvas neste aparelho.');
    aviso.className = 'offline-notice';
    registros.append(aviso);
  }

  if (!data?.length) {
    registros.append(elemento('p', 'Nenhuma estrutura cadastrada.'));
    return;
  }

  data.sort((a, b) => String(a.numero).localeCompare(String(b.numero), 'pt-BR', { numeric: true }));

  data.forEach(registro => {
    const card = elemento('div');
    card.className = 'record';
    card.style.cursor = 'pointer';
    card.style.padding = '15px';
    card.style.marginBottom = '12px';

    card.append(
      elemento('b', `Estrutura ${registro.numero} • ${registro.tipo}`),
      elemento('small', registro.linhas_transmissao?.nome || 'Linha não identificada'),
      elemento('small', `GPS: ${registro.latitude}, ${registro.longitude}`)
    );

    const abrir = elemento('button', 'Abrir ficha da estrutura');
    abrir.type = 'button';
    const executar = () => abrirFicha(registro);
    card.addEventListener('click', executar);
    abrir.addEventListener('click', event => { event.stopPropagation(); executar(); });

    const editar = elemento('button', '✏️ Editar estrutura');
    editar.type = 'button';
    editar.className = 'secondary';
    editar.disabled = modoOffline;
    editar.title = modoOffline ? 'A edição exige conexão com a internet.' : 'Editar estrutura';
    editar.addEventListener('click', event => {
      event.stopPropagation();
      if (!navigator.onLine) {
        alert('A edição de estruturas ainda exige conexão com a internet.');
        return;
      }
      preencherFormularioEstrutura(registro);
    });

    card.append(abrir, editar);
    registros.append(card);
  });
}

function atualizarEstadoConexao() {
  const indicador = $('connectionStatus');
  if (!indicador) return;
  const online = navigator.onLine;
  indicador.textContent = online ? 'ONLINE' : 'OFFLINE';
  indicador.classList.toggle('is-offline', !online);
}

function preencherFormularioEstrutura(registro) {
  estruturaEditando = registro.id;
  $('numero').value = registro.numero || '';
  $('linha').value = registro.linhas_transmissao?.nome || '';
  $('tipo').value = registro.tipo || '';
  $('lat').value = registro.latitude ?? '';
  $('lon').value = registro.longitude ?? '';
  $('towerFormTitle').textContent = `Editar estrutura ${registro.numero}`;
  $('saveTowerBtn').textContent = 'Salvar alterações';
  $('cancelTowerEditBtn').hidden = false;
  mensagem('formMsg', 'Altere os dados da estrutura e salve as alterações.');
  $('towerForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function cancelarEdicaoEstrutura(mostrarAviso = true) {
  estruturaEditando = null;
  if ($('towerForm')) $('towerForm').reset();
  if ($('towerFormTitle')) $('towerFormTitle').textContent = 'Cadastrar estrutura';
  if ($('saveTowerBtn')) $('saveTowerBtn').textContent = 'Salvar estrutura';
  if ($('saveTowerBtn')) $('saveTowerBtn').disabled = false;
  if ($('cancelTowerEditBtn')) $('cancelTowerEditBtn').hidden = true;
  if (mostrarAviso) mensagem('formMsg', 'Edição cancelada.');
}

$('cancelTowerEditBtn')?.addEventListener('click', () => cancelarEdicaoEstrutura(true));

async function abrirFicha(registro) {
  try {
    estruturaSelecionada = registro;
    inspecaoEditando = null;
    $('detailPanel').hidden = false;
    $('detailInfo').replaceChildren();

    [
      `Número: ${registro.numero}`,
      `Linha: ${registro.linhas_transmissao?.nome || 'Não identificada'}`,
      `Tensão: ${registro.linhas_transmissao?.tensao_kv || 'Não informada'} kV`,
      `Tipo: ${registro.tipo}`,
      `Latitude: ${registro.latitude}`,
      `Longitude: ${registro.longitude}`
    ].forEach(item => $('detailInfo').append(elemento('p', item)));

    $('mapBtn').onclick = () => {
      const url = `https://www.google.com/maps?q=${registro.latitude},${registro.longitude}`;
      window.open(url, '_blank');
    };

    $('photoGallery').textContent = 'Preparando fotografias...';
    $('detailPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });

    limparFormularioInspecao();
    if (!navigator.onLine) {
      $('photoGallery').textContent = 'Fotografias exigem conexão com a internet nesta versão.';
      $('inspectionHistory').textContent = 'Histórico de inspeções exige conexão com a internet nesta versão.';
    } else {
      await carregarFotos(registro.id);
      if (administrador) await carregarInspecoes(registro.id);
    }
  } catch (error) {
    alert('Erro ao abrir ficha: ' + error.message);
  }
}

async function carregarFotos(estruturaId) {
  const galeria = $('photoGallery');
  galeria.textContent = 'Carregando fotografias...';

  if (!administrador) {
    galeria.textContent = 'Acesso às fotografias restrito ao administrador.';
    return;
  }

  const { data, error } = await supabase
    .from('fotos_estruturas')
    .select('id, nome_arquivo, caminho_arquivo, criado_em')
    .eq('estrutura_id', estruturaId)
    .order('criado_em', { ascending: false });

  if (error) {
    galeria.textContent = 'Erro ao consultar fotografias: ' + error.message;
    return;
  }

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
      foto.criado_em ? new Date(foto.criado_em).toLocaleString('pt-BR') : ''
    ));

    const excluir = elemento('button', 'Excluir fotografia');
    excluir.type = 'button';
    excluir.className = 'danger';

    excluir.addEventListener('click', async () => {
      if (!confirm('Deseja realmente excluir esta fotografia?')) return;

      excluir.disabled = true;

      const { error: erroArquivo } = await supabase
        .storage.from(BUCKET)
        .remove([foto.caminho_arquivo]);

      if (erroArquivo) {
        mensagem('photoMsg', erroArquivo.message, true);
        excluir.disabled = false;
        return;
      }

      const { error: erroBanco } = await supabase
        .from('fotos_estruturas')
        .delete()
        .eq('id', foto.id);

      if (erroBanco) {
        mensagem('photoMsg', erroBanco.message, true);
        excluir.disabled = false;
        return;
      }

      mensagem('photoMsg', 'Fotografia excluída.');
      await carregarFotos(estruturaId);
    });

    card.append(excluir);
    galeria.append(card);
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
    descricao.placeholder = `Descreva a situação de ${categoria.toLowerCase()}...`;
    labelDescricao.append(descricao);

    const labelAnomalia = elemento('label', 'Anomalia identificada');
    const anomalia = document.createElement('textarea');
    anomalia.id = `cat${numero}Anomaly`;
    anomalia.rows = 2;
    anomalia.placeholder = 'Informe a anomalia ou deixe em branco se não houver.';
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
      'Fotografe pelo celular ou selecione imagens da galeria. Você pode adicionar mais de uma foto.'
    );
    ajudaFotos.style.display = 'block';
    ajudaFotos.style.marginTop = '6px';

    const contadorFotos = elemento('small', 'Nenhuma fotografia selecionada.');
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

  $('inspectionForm').reset();
  $('inspectionDate').value = dataLocalISO();
  $('inspectionFormTitle').textContent = 'Nova inspeção';
  $('saveInspectionBtn').textContent = 'Salvar inspeção';
  $('cancelInspectionBtn').hidden = true;

  CATEGORIAS.forEach((categoria, indice) => {
    const n = indice + 1;

    $(`cat${n}Condition`).value = '';
    $(`cat${n}Description`).value = '';
    $(`cat${n}Anomaly`).value = '';

    const campoFotos = $(`cat${n}Photos`);
    if (campoFotos) campoFotos.value = '';

    const contador = campoFotos?.parentElement?.querySelector('small:last-child');
    if (contador) contador.textContent = 'Nenhuma fotografia selecionada.';
  });

  mensagem('inspectionMsg', '');
}

function lerItensFormulario() {
  return CATEGORIAS.map((categoria, indice) => {
    const n = indice + 1;

    return {
      categoria,
      condicao: $(`cat${n}Condition`).value || null,
      descricao: $(`cat${n}Description`).value.trim() || null,
      anomalia: $(`cat${n}Anomaly`).value.trim() || null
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
    const item = itens.find(registro => registro.categoria === categoria);

    $(`cat${n}Condition`).value = item?.condicao || '';
    $(`cat${n}Description`).value = item?.descricao || '';
    $(`cat${n}Anomaly`).value = item?.anomalia || '';
  });
}

async function salvarItensInspecao(inspecaoId) {
  const itens = lerItensFormulario().map(item => ({
    ...item,
    inspecao_id: inspecaoId
  }));

  const { error } = await supabase
    .from('itens_inspecao')
    .upsert(itens, { onConflict: 'inspecao_id,categoria' });

  if (error) throw error;
}

/* ENVIO DAS FOTOS SELECIONADAS NA FICHA */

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

      const nomeSeguro = arquivo.name.replace(/[^a-zA-Z0-9._-]/g, '_');

      const caminho =
        `inspecoes/${inspecaoId}/${pastaCategoria}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${nomeSeguro}`;

      const { error: erroUpload } = await supabase
        .storage.from(BUCKET)
        .upload(caminho, arquivo, {
          contentType: arquivo.type,
          upsert: false
        });

      if (erroUpload) {
        falhas++;
        erros.push(`${categoria} / ${arquivo.name}: ${erroUpload.message}`);
        continue;
      }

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
        falhas++;
        erros.push(`${categoria} / ${arquivo.name}: ${erroCadastro.message}`);
        continue;
      }

      enviados++;
    }
  }

  return { enviados, falhas, erros };
}

/* EXIBIÇÃO DO HISTÓRICO DE INSPEÇÕES */

async function carregarInspecoes(estruturaId) {
  const historico = $('inspectionHistory');
  historico.textContent = 'Carregando histórico...';

  if (!administrador) {
    historico.textContent = 'Acesso restrito ao administrador.';
    return;
  }

  const { data, error } = await supabase
    .from('inspecoes')
    .select(`
      id, estrutura_id, data_inspecao, responsavel,
      condicao_geral, anomalias, servicos_executados,
      observacoes, criado_em
    `)
    .eq('estrutura_id', estruturaId)
    .order('data_inspecao', { ascending: false });

  if (error) {
    historico.textContent = 'Erro ao consultar inspeções: ' + error.message;
    return;
  }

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
      elemento('p', `Responsável: ${inspecao.responsavel || 'Não informado'}`)
    );

    const gerais = elemento('section');
    gerais.style.padding = '12px';
    gerais.style.background = '#f1f5f8';
    gerais.style.borderRadius = '10px';
    gerais.style.marginBottom = '14px';

    gerais.append(
      elemento('h4', 'Dados gerais da inspeção'),
      elemento('p', `Condição geral: ${inspecao.condicao_geral || 'Não informada'}`),
      elemento('p', `Anomalias gerais: ${inspecao.anomalias || 'Nenhuma informação'}`),
      elemento('p', `Serviços executados: ${inspecao.servicos_executados || 'Nenhuma informação'}`),
      elemento('p', `Observações: ${inspecao.observacoes || 'Nenhuma informação'}`)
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
        'Erro ao consultar categorias: ' + resultadoItens.error.message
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
        'Erro ao consultar fotografias: ' + resultadoFotos.error.message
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
          itemFoto.append(elemento('p', 'Não foi possível abrir a fotografia.'));
        } else {
          const img = document.createElement('img');
          img.src = imagem.signedUrl;
          img.alt = foto.nome_arquivo || 'Foto da inspeção';
          img.style.width = '100%';
          img.style.maxWidth = '450px';
          img.style.borderRadius = '8px';
          img.style.display = 'block';

          const links = criarLinkFoto(imagem.signedUrl, foto.nome_arquivo, img);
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
          if (!confirm('Deseja realmente excluir esta fotografia?')) return;

          excluirFoto.disabled = true;

          const { error: erroArquivo } = await supabase
            .storage.from(BUCKET)
            .remove([foto.caminho_arquivo]);

          if (erroArquivo) {
            mensagem('inspectionMsg', erroArquivo.message, true);
            excluirFoto.disabled = false;
            return;
          }

          const { error: erroBanco } = await supabase
            .from('fotos_inspecoes')
            .delete()
            .eq('id', foto.id);

          if (erroBanco) {
            mensagem('inspectionMsg', erroBanco.message, true);
            excluirFoto.disabled = false;
            return;
          }

          mensagem('inspectionMsg', 'Fotografia excluída.');
          await carregarInspecoes(estruturaId);
        });

        itemFoto.append(excluirFoto);
        galeria.append(itemFoto);
      }
    }

    card.append(elemento('h4', 'Avaliação por categoria'));

    for (const categoria of CATEGORIAS) {
      const item = itens.find(registro => registro.categoria === categoria);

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

      const tituloFotos = elemento('b', `Fotografias de ${categoria}`);
      tituloFotos.style.display = 'block';
      tituloFotos.style.marginTop = '12px';

      const galeria = elemento('div');
      galeria.className = 'inspectionPhotos';
      galeria.dataset.categoria = categoria;

      const fotosCategoria = fotos.filter(
        foto => foto.categoria === categoria
      );

      await exibirFotos(fotosCategoria, galeria);

      // O histórico apenas exibe as fotografias já cadastradas.
      // Novas fotografias são anexadas somente na ficha de inspeção.

      bloco.append(
        tituloFotos,
        galeria
      );

      card.append(bloco);
    }

    // FOTOS ANTIGAS SEM CATEGORIA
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
      if (!confirm('Deseja realmente excluir esta inspeção e suas fotografias?')) {
        return;
      }

      excluir.disabled = true;

      const { data: fotosInspecao, error: erroConsulta } = await supabase
        .from('fotos_inspecoes')
        .select('caminho_arquivo')
        .eq('inspecao_id', inspecao.id);

      if (erroConsulta) {
        mensagem('inspectionMsg', erroConsulta.message, true);
        excluir.disabled = false;
        return;
      }

      if (fotosInspecao?.length) {
        const { error: erroArquivos } = await supabase
          .storage.from(BUCKET)
          .remove(fotosInspecao.map(foto => foto.caminho_arquivo));

        if (erroArquivos) {
          mensagem('inspectionMsg', erroArquivos.message, true);
          excluir.disabled = false;
          return;
        }
      }

      const { error: erroExclusao } = await supabase
        .from('inspecoes')
        .delete()
        .eq('id', inspecao.id)
        .eq('estrutura_id', estruturaId);

      if (erroExclusao) {
        mensagem('inspectionMsg', erroExclusao.message, true);
        excluir.disabled = false;
        return;
      }

      mensagem('inspectionMsg', 'Inspeção e fotografias excluídas.');
      await carregarInspecoes(estruturaId);
    });

    card.append(editar, excluir);
    historico.append(card);
  }
}

async function preencherFormularioInspecao(inspecao) {
  try {
    const itens = await carregarItensInspecao(inspecao.id);

    limparFormularioInspecao();
    inspecaoEditando = inspecao.id;

    $('inspectionDate').value = inspecao.data_inspecao || '';
    $('inspectionResponsible').value = inspecao.responsavel || '';
    $('inspectionCondition').value = inspecao.condicao_geral || '';
    $('inspectionAnomalies').value = inspecao.anomalias || '';
    $('inspectionServices').value = inspecao.servicos_executados || '';
    $('inspectionNotes').value = inspecao.observacoes || '';

    preencherItensFormulario(itens);

    $('inspectionFormTitle').textContent = 'Editar inspeção';
    $('saveInspectionBtn').textContent = 'Salvar alterações';
    $('cancelInspectionBtn').hidden = false;

    $('inspectionForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    mensagem('inspectionMsg', 'Erro ao carregar itens: ' + error.message, true);
  }
}

/* SALVAR OU ATUALIZAR INSPEÇÃO E SUAS FOTOS */

$('inspectionForm').addEventListener('submit', async event => {
  event.preventDefault();

  if (!administrador || !estruturaSelecionada) {
    mensagem('inspectionMsg', 'Acesso não autorizado.', true);
    return;
  }
  if (!navigator.onLine) {
    mensagem('inspectionMsg', 'O salvamento offline de inspeções será habilitado na próxima etapa. Nenhum dado foi enviado.', true);
    return;
  }

  const botao = $('saveInspectionBtn');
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
    }

    await salvarItensInspecao(inspecaoId);

    const resultadoFotos = await salvarFotosSelecionadas(inspecaoId);

    if (resultadoFotos.falhas > 0) {
      inspecaoEditando = inspecaoId;

      $('inspectionFormTitle').textContent = 'Inspeção salva — revisar fotografias';
      $('saveInspectionBtn').textContent = 'Salvar alterações e enviar fotos';

      CATEGORIAS.forEach((categoria, indice) => {
        const campo = $(`cat${indice + 1}Photos`);
        if (campo) campo.value = '';
      });

      await carregarInspecoes(estruturaSelecionada.id);

      mensagem(
        'inspectionMsg',
        `Os dados da inspeção foram salvos. ${resultadoFotos.enviados} foto(s) enviada(s), mas ${resultadoFotos.falhas} não foram enviadas. Selecione novamente as fotos que faltaram e salve as alterações. Detalhes: ${resultadoFotos.erros.join(' | ')}`,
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
    mensagem('inspectionMsg', 'Erro ao salvar: ' + error.message, true);
  } finally {
    botao.disabled = false;

    if (inspecaoEditando !== null) {
      $('saveInspectionBtn').textContent = 'Salvar alterações e enviar fotos';
    } else {
      $('saveInspectionBtn').textContent = 'Salvar inspeção';
    }
  }
});

$('cancelInspectionBtn').addEventListener('click', limparFormularioInspecao);

/* LOGIN */

$('loginBtn').addEventListener('click', async () => {
  const email = $('email').value.trim();
  const password = $('password').value;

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

    if (error) {
      mensagem('loginMsg', error.message, true);
      return;
    }

    mostrarAplicativo(data.user);
    await carregarEstruturas();

  } finally {
    botao.disabled = false;
  }
});

$('logoutBtn').addEventListener('click', async () => {
  const { error } = await supabase.auth.signOut();

  if (error) {
    alert('Erro ao sair: ' + error.message);
    return;
  }

  mostrarLogin();
});

$('refreshBtn').addEventListener('click', carregarEstruturas);

$('backBtn').addEventListener('click', () => {
  $('detailPanel').hidden = true;
  estruturaSelecionada = null;
  limparFormularioInspecao();
});

/* GPS */

$('gpsBtn').addEventListener('click', () => {
  if (!navigator.geolocation) {
    mensagem('formMsg', 'GPS não disponível.', true);
    return;
  }

  mensagem('formMsg', 'Obtendo localização...');

  navigator.geolocation.getCurrentPosition(
    position => {
      $('lat').value = position.coords.latitude;
      $('lon').value = position.coords.longitude;
      mensagem('formMsg', 'Localização obtida com sucesso.');
    },
    error => mensagem('formMsg', 'Erro no GPS: ' + error.message, true),
    { enableHighAccuracy: true, timeout: 20000 }
  );
});

/* CADASTRO DE ESTRUTURAS */

$('towerForm').addEventListener('submit', async event => {
  event.preventDefault();
  if (!navigator.onLine) {
    mensagem('formMsg', 'O cadastro e a edição de estruturas ainda exigem conexão com a internet.', true);
    return;
  }

  const botao = $('saveTowerBtn');
  botao.disabled = true;
  try {
    const numero = $('numero').value.trim();
    const nomeLinha = $('linha').value.trim();
    const tipo = $('tipo').value;
    const latitude = Number($('lat').value);
    const longitude = Number($('lon').value);

    if (!numero || !nomeLinha || !tipo || $('lat').value === '' || $('lon').value === '') {
      mensagem('formMsg', 'Preencha todos os campos obrigatórios.', true);
      return;
    }
    if (!['Autoportante', 'Estaiada'].includes(tipo)) {
      mensagem('formMsg', 'Selecione um tipo de estrutura válido.', true);
      return;
    }
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
      mensagem('formMsg', 'Confira as coordenadas GPS informadas.', true);
      return;
    }

    const { data: linha, error: erroLinha } = await supabase
      .from('linhas_transmissao').select('id').eq('nome', nomeLinha).single();
    if (erroLinha || !linha) {
      mensagem('formMsg', 'Linha não encontrada: confira o nome.', true);
      return;
    }

    const dados = { numero, linha_id: linha.id, tipo, latitude, longitude };
    if (estruturaEditando !== null) {
      const { error } = await supabase.from('estruturas').update(dados).eq('id', estruturaEditando);
      if (error) throw error;
      cancelarEdicaoEstrutura(false);
      mensagem('formMsg', 'Estrutura atualizada com sucesso!');
    } else {
      const { error } = await supabase.from('estruturas').insert(dados);
      if (error) throw error;
      $('towerForm').reset();
      mensagem('formMsg', 'Estrutura cadastrada com sucesso!');
    }
    await carregarEstruturas();
  } catch (error) {
    mensagem('formMsg', 'Erro ao salvar estrutura: ' + error.message, true);
  } finally {
    botao.disabled = false;
  }
});

/* FOTOGRAFIAS DAS ESTRUTURAS */

$('uploadPhotoBtn').addEventListener('click', async () => {
  if (!navigator.onLine) {
    mensagem('photoMsg', 'O envio offline de fotografias será habilitado na próxima etapa.', true);
    return;
  }
  if (!administrador || !estruturaSelecionada) {
    mensagem('photoMsg', 'Acesso não autorizado.', true);
    return;
  }

  const arquivos = Array.from($('photoInput').files || []);

  if (!arquivos.length) {
    mensagem('photoMsg', 'Selecione fotografias.', true);
    return;
  }

  const botao = $('uploadPhotoBtn');
  botao.disabled = true;
  let enviados = 0;
  let falhas = 0;

  try {
    for (const arquivo of arquivos) {
      if (!arquivo.type.startsWith('image/')) {
        falhas++;
        continue;
      }

      const nomeSeguro = arquivo.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const caminho =
        `estruturas/${estruturaSelecionada.id}/${Date.now()}-${nomeSeguro}`;

      const { error: erroUpload } = await supabase
        .storage.from(BUCKET)
        .upload(caminho, arquivo, {
          contentType: arquivo.type,
          upsert: false
        });

      if (erroUpload) {
        falhas++;
        mensagem('photoMsg', erroUpload.message, true);
        continue;
      }

      const { error: erroCadastro } = await supabase
        .from('fotos_estruturas')
        .insert({
          estrutura_id: estruturaSelecionada.id,
          nome_arquivo: arquivo.name,
          caminho_arquivo: caminho
        });

      if (erroCadastro) {
        await supabase.storage.from(BUCKET).remove([caminho]);
        falhas++;
        mensagem('photoMsg', erroCadastro.message, true);
        continue;
      }

      enviados++;
    }

    $('photoInput').value = '';

    if (enviados > 0) {
      mensagem('photoMsg', `${enviados} fotografia(s) enviada(s).`);
    }

    if (falhas > 0 && enviados === 0) {
      mensagem('photoMsg', `${falhas} arquivo(s) não enviado(s).`, true);
    }

    await carregarFotos(estruturaSelecionada.id);

  } finally {
    botao.disabled = false;
  }
});

/* INICIALIZAÇÃO */

async function iniciar() {
  criarCamposCategorias();

  const { data, error } = await supabase.auth.getSession();

  if (error) {
    mensagem('loginMsg', error.message, true);
    mostrarLogin();
    return;
  }

  if (data.session?.user) {
    mostrarAplicativo(data.session.user);
    await carregarEstruturas();
  } else {
    mostrarLogin();
  }
}

window.addEventListener('online', () => {
  atualizarEstadoConexao();
  if (usuarioAtual) carregarEstruturas();
});
window.addEventListener('offline', () => {
  atualizarEstadoConexao();
  if (usuarioAtual) carregarEstruturas();
});

iniciar().catch(error => {
  console.error('Erro ao iniciar aplicativo:', error);
  mensagem(
    'loginMsg',
    'Erro ao iniciar: ' + (error.message || 'Falha de conexão.'),
    true
  );
  mostrarLogin();
});
