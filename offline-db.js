const DB_NAME = 'transmissao-energia-cache';
const DB_VERSION = 1;
const STORE = 'estruturas';

function abrirBanco() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(
        new Error('Armazenamento local não disponível neste navegador.')
      );
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);

    request.onerror = () => {
      reject(
        request.error ||
        new Error('Não foi possível abrir o armazenamento local.')
      );
    };
  });
}

/* SALVAR UMA ESTRUTURA */

export async function salvarOffline(nome, registro) {
  if (nome !== STORE) {
    throw new Error('Armazenamento não reconhecido.');
  }

  if (!registro || registro.id === undefined || registro.id === null) {
    throw new Error('Registro sem identificação.');
  }

  const db = await abrirBanco();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');

    tx.objectStore(STORE).put(registro);

    tx.oncomplete = () => {
      db.close();
      resolve(true);
    };

    tx.onabort = () => {
      db.close();
      reject(tx.error);
    };
  });
}

/* BUSCAR TODAS AS ESTRUTURAS */

export async function buscarTodosOffline(nome) {
  if (nome !== STORE) {
    throw new Error('Armazenamento não reconhecido.');
  }

  const db = await abrirBanco();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const request = tx.objectStore(STORE).getAll();

    tx.oncomplete = () => {
      db.close();

      const registros = request.result || [];

      registros.sort((a, b) =>
        String(a.numero).localeCompare(String(b.numero), 'pt-BR', {
          numeric: true
        })
      );

      resolve(registros);
    };

    tx.onabort = () => {
      db.close();
      reject(tx.error);
    };
  });
}

/* SALVAR A LISTA COMPLETA RECEBIDA DO SUPABASE */

export async function salvarEstruturasOffline(estruturas) {
  if (!Array.isArray(estruturas)) {
    throw new Error('A lista de estruturas é inválida.');
  }

  const db = await abrirBanco();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);

    store.clear(); // remove a lista antiga antes de gravar a nova

    estruturas.forEach(registro => {
      if (registro && registro.id !== undefined && registro.id !== null) {
        store.put(registro);
      }
    });

    tx.oncomplete = () => {
      db.close();
      resolve(true);
    };

    tx.onabort = () => {
      db.close();
      reject(tx.error);
    };
  });
}

/* BUSCAR A LISTA COMPLETA PARA O APP */

export async function buscarEstruturasOffline() {
  return buscarTodosOffline(STORE);
}
