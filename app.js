
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY
} from './config.js';

const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY
);

const BUCKET = 'fotos-estruturas';
const $ = id => document.getElementById(id);

let usuarioAtual = null;
let administrador = false;
let estruturaSelecionada = null;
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

// Cria um link seguro para abrir a fotografia em outra aba.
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

  $('login').hidden = true;
  $('app').hidden = false;
  $('detailPanel').hidden = true;

  $('session').textContent = administrador
    ? 'Administrador conectado'
    : 'Usuário conectado';

  $('photoAdmin').hidden = !administrador;
  $('inspectionAdmin').hidden = !administrador;

  $('photoAccessMsg').textContent = administrador
    ? 'Você pode cadastrar e excluir fotografias.'
    : 'Acesso às fotografias restrito ao administrador.';
}

function mostrarLogin() {
  usuarioAtual = null;
  administrador = false;
  estruturaSelecionada = null;
  inspecaoEditando = null;

  $('login').hidden = false;
  $('app').hidden = true;
  $('detailPanel').hidden = true;
  $('session').textContent = 'Não conectado';
}

async function carregarEstruturas() {
  $('records').textContent = 'Carregando estruturas...';

  const { data, error } = await supabase
    .from('estruturas')
    .select(`
      id, numero, tipo, latitude, longitude, linha_id,
      linhas_transmissao(nome, tensao_kv)
    `)
    .order('numero');

  if (error) {
    $('records').textContent = 'Erro: ' + error.message;
    return;
  }

  $('records').replaceChildren();

  if (!data?.length) {
    $('records').textContent = 'Nenhuma estrutura cadastrada.';
    return;
  }

  data.forEach(registro => {
    const card = elemento('div');
    card.className = 'record';
    card.style.cursor = 'pointer';
    card.style.padding = '15px';
    card.style.marginBottom = '12px';

    const titulo = elemento(
      'b',
      `Estrutura ${registro.numero} • ${registro.tipo}`
    );

    const linha = elemento(
      'small',
      registro.linhas_transmissao?.nome || 'Linha não identificada'
    );

    const gps = elemento(
      'small',
      `GPS: ${registro.latitude}, ${registro.longitude}`
    );

    const abrir = elemento('button', 'Abrir ficha da estrutura');
    abrir.type = 'button';

    const executarAbertura = () => abrirFicha(registro);

    card.addEventListener('click', executarAbertura);

    abrir.addEventListener('click', event => {
      event.stopPropagation();
      executarAbertura();
    });

    card.append(titulo, linha, gps, abrir);
    $('records').append(card);
  });
}

async function abrirFicha(registro) {
  try {
    estruturaSelecionada = registro;
    inspecaoEditando = null;

    $('detailPanel').hidden = false;
    $('detailInfo').replaceChildren();

    const dados = [
      `Número: ${registro.numero}`,
      `Linha: ${registro.linhas_transmissao?.nome || 'Não identificada'}`,
      `Tensão: ${registro.linhas_transmissao?.tensao_kv || 'Não informada'} kV`,
      `Tipo: ${registro.tipo}`,
      `Latitude: ${registro.latitude}`,
      `Longitude: ${registro.longitude}`
    ];

    dados.forEach(item => {
      $('detailInfo').append(elemento('p', item));
    });

    $('mapBtn').onclick = () => {
      const url =
        `https://www.google.com/maps?q=${registro.latitude},${registro.longitude}`;
      window.open(url, '_blank');
    };

    $('photoGallery').textContent = 'Preparando fotografias...';

    $('detailPanel').scrollIntoView({
      behavior: 'smooth',
      block: 'start'
    });

    limparFormularioInspecao();

    await carregarFotos(registro.id);

    if (administrador) {
      await carregarInspecoes(registro.id);
    }
  } catch (error) {
    alert('Erro ao abrir ficha: ' + error.message);
  }
}

async function carregarFotos(estruturaId) {
  const galeria = $('photoGallery');
  galeria.textContent = 'Carregando fotografias...';

  if (!administrador) {
    galeria.textContent =
      'Acesso às fotografias restrito ao administrador.';
    return;
  }

  const { data, error } = await supabase
    .from('fotos_estruturas')
    .select('id, nome_arquivo, caminho_arquivo, criado_em')
    .eq('estrutura_id', estruturaId)
    .order('criado_em', { ascending: false });

  if (error) {
    galeria.textContent =
      'Erro ao consultar fotografias: ' + error.message;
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

      const links = criarLinkFoto(
        imagem.signedUrl,
        foto.nome_arquivo || 'Abrir fotografia',
        img
      );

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

function dataLocalISO() {
  const agora = new Date();
  const ano = agora.getFullYear();
  const mes = String(agora.getMonth() + 1).padStart(2, '0');
  const dia = String(agora.getDate()).padStart(2, '0');

  return `${ano}-${mes}-${dia}`;
}

function limparFormularioInspecao() {
  inspecaoEditando = null;
  $('inspectionForm').reset();
  $('inspectionDate').value = dataLocalISO();
  $('inspectionFormTitle').textContent = 'Nova inspeção';
  $('saveInspectionBtn').textContent = 'Salvar inspeção';
  $('cancelInspectionBtn').hidden = true;
  mensagem('inspectionMsg', '');
}

async function carregarFotosInspecao(inspecaoId, galeria) {
  galeria.textContent = 'Carregando fotos da inspeção...';

  const { data, error } = await supabase
    .from('fotos_inspecoes')
    .select('id, nome_arquivo, caminho_arquivo, criado_em')
    .eq('inspecao_id', inspecaoId)
    .order('criado_em', { ascending: false });

  if (error) {
    galeria.textContent = 'Erro ao consultar fotos: ' + error.message;
    return;
  }

  galeria.replaceChildren();

  if (!data?.length) {
    galeria.textContent = 'Nenhuma fotografia anexada a esta inspeção.';
    return;
  }

  for (const foto of data) {
    const item = elemento('div');
    item.style.marginTop = '10px';

    const { data: imagem, error: erroImagem } = await supabase
      .storage.from(BUCKET)
      .createSignedUrl(foto.caminho_arquivo, 3600);

    if (erroImagem) {
      item.append(elemento('p', 'Não foi possível abrir a fotografia.'));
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
        foto.nome_arquivo || 'Abrir fotografia',
        img
      );

      item.append(links.linkImagem, links.link);
    }

    const excluir = elemento('button', 'Excluir foto da inspeção');
    excluir.type = 'button';
    excluir.className = 'danger';

    excluir.addEventListener('click', async () => {
      if (!confirm('Deseja excluir esta foto da inspeção?')) return;

      excluir.disabled = true;

      const { error: erroArquivo } = await supabase
        .storage.from(BUCKET)
        .remove([foto.caminho_arquivo]);

      if (erroArquivo) {
        mensagem('inspectionMsg', erroArquivo.message, true);
        excluir.disabled = false;
        return;
      }

      const { error: erroBanco } = await supabase
        .from('fotos_inspecoes')
        .delete()
        .eq('id', foto.id);

      if (erroBanco) {
        mensagem('inspectionMsg', erroBanco.message, true);
        excluir.disabled = false;
        return;
      }

      mensagem('inspectionMsg', 'Foto excluída da inspeção.');
      await carregarFotosInspecao(inspecaoId, galeria);
    });

    item.append(excluir);
    galeria.append(item);
  }
}

async function enviarFotosInspecao(inspecao, arquivos, botao, mensagemLocal) {
  if (!administrador || !estruturaSelecionada) {
    mensagem('inspectionMsg', 'Acesso não autorizado.', true);
    return;
  }

  if (!arquivos.length) {
    mensagem('inspectionMsg', 'Selecione pelo menos uma fotografia.', true);
    return;
  }

  botao.disabled = true;
  let enviados = 0;
  let falhas = 0;

  try {
    for (const arquivo of arquivos) {
      if (!arquivo.type.startsWith('image/')) {
        falhas++;
        continue;
      }

      const nomeSeguro =
        arquivo.name.replace(/[^a-zA-Z0-9._-]/g, '_');

      const caminho =
        `inspecoes/${inspecao.id}/${Date.now()}-${nomeSeguro}`;

      const { error: erroUpload } = await supabase
        .storage.from(BUCKET)
        .upload(caminho, arquivo, {
          contentType: arquivo.type,
          upsert: false
        });

      if (erroUpload) {
        falhas++;
        mensagemLocal.textContent = erroUpload.message;
        continue;
      }

      const { error: erroCadastro } = await supabase
        .from('fotos_inspecoes')
        .insert({
          inspecao_id: inspecao.id,
          nome_arquivo: arquivo.name,
          caminho_arquivo: caminho
        });

      if (erroCadastro) {
        await supabase.storage.from(BUCKET).remove([caminho]);
        falhas++;
        mensagemLocal.textContent = erroCadastro.message;
        continue;
      }

      enviados++;
    }

    if (enviados > 0) {
      mensagemLocal.textContent =
        `${enviados} fotografia(s) anexada(s) à inspeção.`;
      mensagemLocal.style.color = '#167a42';
    }

    if (falhas > 0) {
      mensagemLocal.textContent += ` ${falhas} arquivo(s) não enviado(s).`;
      mensagemLocal.style.color = '#c62828';
    }

    const galeria = mensagemLocal.parentElement.querySelector('.inspectionPhotos');
    if (galeria) {
      await carregarFotosInspecao(inspecao.id, galeria);
    }
  } finally {
    botao.disabled = false;
  }
}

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
      id,
      estrutura_id,
      data_inspecao,
      responsavel,
      condicao_geral,
      anomalias,
      servicos_executados,
      observacoes,
      criado_em
    `)
    .eq('estrutura_id', estruturaId)
    .order('data_inspecao', { ascending: false });

  if (error) {
    historico.textContent =
      'Erro ao consultar inspeções: ' + error.message;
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
    card.style.padding = '15px';
    card.style.marginBottom = '12px';

    card.append(elemento(
      'b',
      `Inspeção • ${inspecao.data_inspecao}`
    ));

    card.append(elemento(
      'p',
      `Responsável: ${inspecao.responsavel || 'Não informado'}`
    ));

    card.append(elemento(
      'p',
      `Condição geral: ${inspecao.condicao_geral || 'Não informada'}`
    ));

    card.append(elemento(
      'p',
      `Anomalias: ${inspecao.anomalias || 'Nenhuma informação'}`
    ));

    card.append(elemento(
      'p',
      `Serviços executados: ${inspecao.servicos_executados || 'Nenhuma informação'}`
    ));

    card.append(elemento(
      'p',
      `Observações: ${inspecao.observacoes || 'Nenhuma informação'}`
    ));

    const tituloFotos = elemento('h4', 'Fotografias desta inspeção');
    card.append(tituloFotos);

    const galeria = elemento('div');
    galeria.className = 'inspectionPhotos';
    card.append(galeria);

    const campoFotos = document.createElement('input');
    campoFotos.type = 'file';
    campoFotos.accept = 'image/*';
    campoFotos.multiple = true;
    campoFotos.style.display = 'block';
    campoFotos.style.marginTop = '10px';

    const enviar = elemento('button', 'Anexar fotos à inspeção');
    enviar.type = 'button';

    const statusFoto = elemento('p');
    statusFoto.className = 'msg';

    enviar.addEventListener('click', async () => {
      await enviarFotosInspecao(
        inspecao,
        Array.from(campoFotos.files || []),
        enviar,
        statusFoto
      );
      campoFotos.value = '';
    });

    card.append(campoFotos, enviar, statusFoto);

    await carregarFotosInspecao(inspecao.id, galeria);

    const editar = elemento('button', 'Editar inspeção');
    editar.type = 'button';
    editar.className = 'secondary';

    editar.addEventListener('click', () => {
      preencherFormularioInspecao(inspecao);
    });

    const excluir = elemento('button', 'Excluir inspeção');
    excluir.type = 'button';
    excluir.className = 'danger';

    excluir.addEventListener('click', async () => {
      if (!confirm('Deseja realmente excluir esta inspeção e suas fotografias?')) return;

      excluir.disabled = true;

      const { data: fotos, error: erroConsulta } = await supabase
        .from('fotos_inspecoes')
        .select('caminho_arquivo')
        .eq('inspecao_id', inspecao.id);

      if (erroConsulta) {
        mensagem('inspectionMsg', erroConsulta.message, true);
        excluir.disabled = false;
        return;
      }

      if (fotos?.length) {
        const caminhos = fotos.map(foto => foto.caminho_arquivo);

        const { error: erroArquivos } = await supabase
          .storage.from(BUCKET)
          .remove(caminhos);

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

      mensagem('inspectionMsg', 'Inspeção e suas fotografias excluídas.');
      await carregarInspecoes(estruturaId);
    });

    card.append(editar, excluir);
    historico.append(card);
  }
}

function preencherFormularioInspecao(inspecao) {
  inspecaoEditando = inspecao.id;

  $('inspectionDate').value = inspecao.data_inspecao || '';
  $('inspectionResponsible').value = inspecao.responsavel || '';
  $('inspectionCondition').value = inspecao.condicao_geral || '';
  $('inspectionAnomalies').value = inspecao.anomalias || '';
  $('inspectionServices').value = inspecao.servicos_executados || '';
  $('inspectionNotes').value = inspecao.observacoes || '';

  $('inspectionFormTitle').textContent = 'Editar inspeção';
  $('saveInspectionBtn').textContent = 'Salvar alterações';
  $('cancelInspectionBtn').hidden = false;

  $('inspectionForm').scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  });
}

$('inspectionForm').addEventListener('submit', async event => {
  event.preventDefault();

  if (!administrador || !estruturaSelecionada) {
    mensagem('inspectionMsg', 'Acesso não autorizado.', true);
    return;
  }

  const botao = $('saveInspectionBtn');
  botao.disabled = true;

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
    let error;

    if (inspecaoEditando !== null) {
      ({ error } = await supabase
        .from('inspecoes')
        .update(dados)
        .eq('id', inspecaoEditando)
        .eq('estrutura_id', estruturaSelecionada.id));
    } else {
      ({ error } = await supabase
        .from('inspecoes')
        .insert(dados));
    }

    if (error) {
      mensagem('inspectionMsg', 'Erro ao salvar: ' + error.message, true);
      return;
    }

    mensagem(
      'inspectionMsg',
      inspecaoEditando !== null
        ? 'Inspeção atualizada com sucesso!'
        : 'Inspeção cadastrada com sucesso!'
    );

    limparFormularioInspecao();
    await carregarInspecoes(estruturaSelecionada.id);
  } catch (error) {
    mensagem('inspectionMsg', error.message, true);
  } finally {
    botao.disabled = false;
  }
});

$('cancelInspectionBtn').addEventListener('click', () => {
  limparFormularioInspecao();
});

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

$('towerForm').addEventListener('submit', async event => {
  event.preventDefault();

  const botao = event.submitter;
  if (botao) botao.disabled = true;

  try {
    const nomeLinha = $('linha').value.trim();

    const { data: linha, error: erroLinha } = await supabase
      .from('linhas_transmissao')
      .select('id')
      .eq('nome', nomeLinha)
      .single();

    if (erroLinha || !linha) {
      mensagem('formMsg', 'Linha não encontrada: confira o nome.', true);
      return;
    }

    const { error } = await supabase
      .from('estruturas')
      .insert({
        numero: $('numero').value.trim(),
        linha_id: linha.id,
        tipo: $('tipo').value,
        latitude: Number($('lat').value),
        longitude: Number($('lon').value)
      });

    if (error) {
      mensagem('formMsg', 'Erro ao salvar: ' + error.message, true);
      return;
    }

    mensagem('formMsg', 'Estrutura cadastrada com sucesso!');
    $('towerForm').reset();
    $('linha').value = nomeLinha;
    await carregarEstruturas();
  } finally {
    if (botao) botao.disabled = false;
  }
});

$('uploadPhotoBtn').addEventListener('click', async () => {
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

  try {
    for (const arquivo of arquivos) {
      if (!arquivo.type.startsWith('image/')) continue;

      const nomeSeguro =
        arquivo.name.replace(/[^a-zA-Z0-9._-]/g, '_');

      const caminho =
        `estruturas/${estruturaSelecionada.id}/${Date.now()}-${nomeSeguro}`;

      const { error: erroUpload } = await supabase
        .storage.from(BUCKET)
        .upload(caminho, arquivo, {
          contentType: arquivo.type,
          upsert: false
        });

      if (erroUpload) {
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
        mensagem('photoMsg', erroCadastro.message, true);
        continue;
      }

      enviados++;
    }

    $('photoInput').value = '';

    if (enviados > 0) {
      mensagem('photoMsg', `${enviados} fotografia(s) enviada(s).`);
    }

    await carregarFotos(estruturaSelecionada.id);
  } finally {
    botao.disabled = false;
  }
});

async function iniciar() {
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

iniciar();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(error => {
      console.error('Erro no Service Worker:', error);
    });
  });
}
