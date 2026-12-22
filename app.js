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

function mensagem(id, texto, erro = false) {
  const elemento = $(id);
  if (!elemento) return;
  elemento.textContent = texto;
  elemento.style.color = erro ? '#c62828' : '#167a42';
}

function elemento(tag, texto = '') {
  const el = document.createElement(tag);
  el.textContent = texto;
  return el;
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
  $('photoAccessMsg').textContent = administrador
    ? 'Você pode cadastrar e excluir fotografias.'
    : 'Acesso às fotografias restrito ao administrador.';
}

function mostrarLogin() {
  usuarioAtual = null;
  administrador = false;
  estruturaSelecionada = null;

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
      id,
      numero,
      tipo,
      latitude,
      longitude,
      linha_id,
      linhas_transmissao (
        nome,
        tensao_kv
      )
    `)
    .order('numero');

  if (error) {
    $('records').textContent =
      'Erro ao consultar estruturas: ' + error.message;
    return;
  }

  $('records').replaceChildren();

  if (!data || data.length === 0) {
    $('records').textContent = 'Nenhuma estrutura cadastrada.';
    return;
  }

  data.forEach(registro => {
    const card = elemento('div');
    card.className = 'record';
    card.style.cursor = 'pointer';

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
    abrir.addEventListener('click', () => abrirFicha(registro));

    card.append(titulo, linha, gps, abrir);
    $('records').append(card);
  });
}

async function abrirFicha(registro) {
  estruturaSelecionada = registro;

  $('detailPanel').hidden = false;
  $('detailInfo').replaceChildren();

  const linha = registro.linhas_transmissao?.nome ||
    'Linha não identificada';

  const dados = [
    `Número: ${registro.numero}`,
    `Linha: ${linha}`,
    `Tipo: ${registro.tipo}`,
    `Latitude: ${registro.latitude}`,
    `Longitude: ${registro.longitude}`
  ];

  dados.forEach(item => {
    const p = elemento('p', item);
    $('detailInfo').append(p);
  });

  $('mapBtn').onclick = () => {
    const url = `https://www.google.com/maps?q=${registro.latitude},${registro.longitude}`;
    window.open(url, '_blank');
  };

  await carregarFotos(registro.id);

  $('detailPanel').scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  });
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

  if (!data || data.length === 0) {
    galeria.textContent = 'Nenhuma fotografia cadastrada.';
    return;
  }

  for (const foto of data) {
    const { data: imagem, error: erroImagem } = await supabase
      .storage
      .from(BUCKET)
      .createSignedUrl(foto.caminho_arquivo, 3600);

    const card = elemento('div');
    card.className = 'record';

    if (erroImagem) {
      card.append(elemento('p', 'Não foi possível abrir esta fotografia.'));
    } else {
      const img = document.createElement('img');
      img.src = imagem.signedUrl;
      img.alt = foto.nome_arquivo || 'Fotografia da estrutura';
      img.style.width = '100%';
      img.style.maxWidth = '450px';
      img.style.borderRadius = '8px';
      img.style.display = 'block';
      img.style.marginBottom = '10px';
      card.append(img);
    }

    card.append(
      elemento('b', foto.nome_arquivo || 'Fotografia'),
      elemento(
        'small',
        foto.criado_em
          ? new Date(foto.criado_em).toLocaleString('pt-BR')
          : ''
      )
    );

    const excluir = elemento('button', 'Excluir fotografia');
    excluir.type = 'button';
    excluir.className = 'danger';

    excluir.addEventListener('click', async () => {
      if (!confirm('Deseja realmente excluir esta fotografia?')) return;

      excluir.disabled = true;

      const { error: erroArquivo } = await supabase
        .storage
        .from(BUCKET)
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
        mensagem(
          'photoMsg',
          'Arquivo excluído, mas houve erro ao atualizar o cadastro: ' +
            erroBanco.message,
          true
        );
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

$('loginBtn').addEventListener('click', async () => {
  const email = $('email').value.trim();
  const password = $('password').value;

  if (!email || !password) {
    mensagem('loginMsg', 'Informe o e-mail e a senha.', true);
    return;
  }

  const botao = $('loginBtn');
  botao.disabled = true;
  mensagem('loginMsg', 'Entrando...');

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password
  });

  botao.disabled = false;

  if (error) {
    mensagem('loginMsg', error.message, true);
    return;
  }

  mostrarAplicativo(data.user);
  await carregarEstruturas();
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
});

$('gpsBtn').addEventListener('click', () => {
  if (!navigator.geolocation) {
    mensagem('formMsg', 'GPS não disponível neste navegador.', true);
    return;
  }

  mensagem('formMsg', 'Obtendo localização...');

  navigator.geolocation.getCurrentPosition(
    position => {
      $('lat').value = position.coords.latitude;
      $('lon').value = position.coords.longitude;
      mensagem('formMsg', 'Localização obtida com sucesso.');
    },
    error => {
      mensagem(
        'formMsg',
        'Não foi possível obter o GPS: ' + error.message,
        true
      );
    },
    {
      enableHighAccuracy: true,
      timeout: 20000
    }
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
      mensagem(
        'formMsg',
        'Linha não encontrada no banco de dados. Confira o nome da linha.',
        true
      );
      return;
    }

    const estrutura = {
      numero: $('numero').value.trim(),
      linha_id: linha.id,
      tipo: $('tipo').value,
      latitude: Number($('lat').value),
      longitude: Number($('lon').value)
    };

    const { error } = await supabase
      .from('estruturas')
      .insert(estrutura);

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

  if (arquivos.length === 0) {
    mensagem('photoMsg', 'Selecione pelo menos uma fotografia.', true);
    return;
  }

  const botao = $('uploadPhotoBtn');
  botao.disabled = true;

  let enviados = 0;

  try {
    for (const arquivo of arquivos) {
      if (!arquivo.type.startsWith('image/')) {
        mensagem(
          'photoMsg',
          `Arquivo ignorado: ${arquivo.name} não é uma imagem.`,
          true
        );
        continue;
      }

      const nomeSeguro = arquivo.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const caminho =
        `estruturas/${estruturaSelecionada.id}/${Date.now()}-${nomeSeguro}`;

      const { error: erroUpload } = await supabase
        .storage
        .from(BUCKET)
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
      mensagem(
        'photoMsg',
        `${enviados} fotografia(s) enviada(s) com sucesso.`
      );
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

