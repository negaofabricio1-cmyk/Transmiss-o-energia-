import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';
const $ = id => document.getElementById(id);
const configured = SUPABASE_URL.startsWith('https://') && !SUPABASE_URL.includes('COLE_AQUI') && !SUPABASE_PUBLISHABLE_KEY.includes('COLE_AQUI');
let supabase = configured ? createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY) : null;console.log('Supabase configurado:', configured);
function message(id, text, ok=false){ const el=$(id); el.textContent=text; el.style.color=ok?'#176b4b':'#a12e2e'; }
function showApp(user){
  $('login').hidden=!!user;
  $('app').hidden=!user;
  $('session').textContent=user
    ? `Conectado: ${user.email} • ${user.app_metadata?.role === 'admin' ? 'ADMINISTRADOR' : 'USUÁRIO'}`
    : 'Não conectado';}
async function loadRows(){
  if(!supabase) return;
  $('records').textContent='Carregando...';
  const {data,error}=await supabase.from('estruturas').select('numero,tipo,latitude,longitude,linha_id,linhas_transmissao(nome,tensao_kv)').order('numero');
  if(error){$('records').textContent=`Erro ao consultar: ${error.message}`;return;}
  $('records').innerHTML='';
  if(!data?.length){$('records').textContent='Nenhuma estrutura encontrada.';return;}
  
data.forEach(r=>{
  const div=document.createElement('div');
  div.className='record';
  div.style.cursor='pointer';

  const b=document.createElement('b');
  b.textContent=`Estrutura ${r.numero} • ${r.tipo}`;

  const small=document.createElement('small');
  small.textContent=`${r.linhas_transmissao?.nome||'Linha não identificada'} • ${r.linhas_transmissao?.tensao_kv||''} kV\nGPS: ${r.latitude}, ${r.longitude}`;

  div.append(b,small);

  div.addEventListener('click',()=>{
    alert(
      `FICHA DA ESTRUTURA\n\n`+
      `Número: ${r.numero}\n`+
      `Linha: ${r.linhas_transmissao?.nome||'Não identificada'}\n`+
      `Tensão: ${r.linhas_transmissao?.tensao_kv||''} kV\n`+
      `Tipo: ${r.tipo}\n`+
      `Latitude: ${r.latitude}\n`+
      `Longitude: ${r.longitude}`
    );
  });

  $('records').append(div);
});
}
$('loginBtn')
div.addEventListener('click',()=>{
  alert(
    `FICHA DA ESTRUTURA\n\n`+});
    `Número: ${r.numero}\n`+
    `Linha: ${r.linhas_transmissao?.nome||'Não identificada'}\n`+
    `Tensão: ${r.linhas_transmissao?.tensao_kv||''} kV\n`+
    `Tipo: ${r.tipo}\n`+
    `Latitude: ${r.latitude}\n`+
    `Longitude: ${r.longitude}`
  );

  if(confirm('Deseja abrir a localização desta estrutura no Google Maps?')){
    window.open(`https://www.google.com/maps?q=${r.latitude},${r.longitude}`,'_blank');
  }
});

 if(error){message('loginMsg',error.message);return;} showApp(data.user); await loadRows();
});
$('logoutBtn').addEventListener('click',async()=>{await supabase.auth.signOut();showApp(null);});
$('refreshBtn').addEventListener('click',loadRows);
$('gpsBtn').addEventListener('click',()=>{
 if(!navigator.geolocation){message('formMsg','GPS não disponível neste navegador.');return;}
 navigator.geolocation.getCurrentPosition(p=>{$('lat').value=p.coords.latitude;$('lon').value=p.coords.longitude;message('formMsg','Coordenadas obtidas. Confira antes de salvar.',true);},e=>message('formMsg',`Não foi possível obter GPS: ${e.message}`),{enableHighAccuracy:true,timeout:15000});
});
$('towerForm').addEventListener('submit',async e=>{
 e.preventDefault(); if(!supabase){message('formMsg','Supabase não configurado.');return;}
 const {data:line,error:lineErr}=await supabase.from('linhas_transmissao').select('id').eq('nome',$('linha').value.trim()).single();
 if(lineErr||!line){message('formMsg','Linha não encontrada no banco. Confira o nome exato da linha.');return;}
 const payload={numero:$('numero').value.trim(),linha_id:line.id,tipo:$('tipo').value,latitude:Number($('lat').value),longitude:Number($('lon').value)};
 const {error}=await supabase.from('estruturas').insert(payload);
 if(error){message('formMsg',`Não foi possível salvar: ${error.message}`);return;}
 message('formMsg','Estrutura salva com sucesso.',true); $('towerForm').reset(); $('linha').value='LT 230 kV LV3–SM3 C1'; await loadRows();
});
if(supabase){supabase.auth.getSession().then(async({data})=>{showApp(data.session?.user||null);if(data.session)await loadRows();});}
else { $('session').textContent='Configuração pendente: inserir credenciais no config.js'; }
if('serviceWorker' in navigator) window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));// Identificação do administrador
const ADMIN_EMAIL = "negaofabricio1@gmail.com";

async function verificarAdministrador() {
  const { data: { user }, error } = await supabase.auth.getUser();

  if (error || !user) return false;

  return user.app_metadata?.role === "admin";
}
