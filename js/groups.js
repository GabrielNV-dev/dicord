import { db } from "./firebase.js";
import { collection, doc, addDoc, getDoc, getDocs, query, where, orderBy, limitToLast, onSnapshot, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { $, toast } from "./utils.js";
import { state } from "./state.js";
import { friendList } from "./friends.js";

const MAX_MEMBERS = 10;
let unsubGroups = null, stopMessages = null, activeGroup = null;
let groups = [];
const el = (tag, cls, text) => { const n=document.createElement(tag); if(cls)n.className=cls; if(text!==undefined)n.textContent=text; return n; };
const button = (text, cls, fn) => { const b=el('button',cls,text); b.type='button'; b.onclick=fn; return b; };

function ensureUI(){
  if ($('group-list')) return;
  const list=el('div'); list.id='group-list'; $('friends').after(list);
  const create=button('＋ Criar grupo','group-create',openCreate); create.id='create-group'; $('new-dm').parentElement.append(create);
  const overlay=el('div','group-overlay hidden'); overlay.id='group-overlay';
  const panel=el('section','group-panel');
  const head=el('header','group-head'); const title=el('b','','Grupos'); const close=button('×','icon',closeGroup); close.setAttribute('aria-label','Fechar'); head.append(title,close);
  const body=el('div','group-body'); body.id='group-body';
  const form=el('form','group-compose'); form.id='group-compose';
  const input=el('input'); input.id='group-message'; input.maxLength=1000; input.placeholder='Enviar mensagem ao grupo…'; input.autocomplete='off';
  const send=button('Enviar','primary',()=>form.requestSubmit()); send.type='submit'; form.append(input,send);
  form.onsubmit=sendMessage;
  panel.append(head,body,form); overlay.append(panel); document.body.append(overlay);
}
function openCreate(){
  ensureUI();
  const overlay=el('div','group-overlay'); overlay.id='group-create-overlay';
  const panel=el('section','group-create-panel');
  const head=el('header','group-head'); head.append(el('b','','Nova mensagem em grupo'),button('×','icon',()=>overlay.remove()));
  const name=el('input'); name.id='group-name'; name.placeholder='Nome do grupo (opcional)'; name.maxLength=40;
  const search=el('input'); search.placeholder='Buscar amigos'; search.type='search';
  const counter=el('small','group-counter','Selecione até 9 amigos (10 pessoas contando você).');
  const choices=el('div','group-choices'); choices.id='group-choices';
  const selected=new Set();
  const paint=()=>{
    choices.replaceChildren();
    friendList().filter(f=>f.username.toLowerCase().includes(search.value.toLowerCase())).forEach(f=>{
      const label=el('label','group-choice'); const check=el('input'); check.type='checkbox'; check.checked=selected.has(f.uid); check.disabled=!check.checked&&selected.size>=MAX_MEMBERS-1;
      check.onchange=()=>{if(check.checked)selected.add(f.uid);else selected.delete(f.uid);counter.textContent=`${selected.size}/9 amigos selecionados · ${selected.size+1}/10 participantes`;paint();};
      label.append(check,el('span','',f.username)); choices.append(label);
    });
    counter.textContent=`${selected.size}/9 amigos selecionados · ${selected.size+1}/10 participantes`;
  };
  search.oninput=paint; paint();
  const create=button('Criar mensagem','primary',async()=>{
    if(!selected.size)return toast('Selecione pelo menos um amigo.');
    const members=[state.me.uid,...selected];
    const memberNames={[state.me.uid]:state.me.username};
    for(const f of friendList()) if(selected.has(f.uid)) memberNames[f.uid]=f.username;
    create.disabled=true;
    try{
      const ref=await addDoc(collection(db,'groups'),{name:name.value.trim()||'',owner:state.me.uid,members,memberNames,createdAt:serverTimestamp(),last:{text:'Grupo criado',uid:state.me.uid,at:serverTimestamp()}});
      overlay.remove(); openGroup({id:ref.id,name:name.value.trim()||members.map(uid=>memberNames[uid]).join(', '),members,memberNames});
    }catch(e){console.error(e);toast('Não foi possível criar o grupo. Verifique as regras do Firestore.');create.disabled=false;}
  });
  const footer=el('footer','group-create-footer'); footer.append(counter,create);
  panel.append(head,name,search,choices,footer); overlay.append(panel); document.body.append(overlay);
}
function renderGroupList(){
  const box=$('group-list'); if(!box)return; box.replaceChildren();
  if(!groups.length)return;
  box.append(el('div','group-list-title','Grupos'));
  groups.forEach(g=>box.append(button('👥  '+(g.name||g.members.map(uid=>g.memberNames?.[uid]||'Membro').join(', ')),'group-list-item',()=>openGroup(g))));
}
function openGroup(g){
  ensureUI(); activeGroup=g; $('group-overlay').classList.remove('hidden'); $('group-body').replaceChildren();
  $('group-body').append(el('div','group-chat-title',g.name||'Grupo'),el('small','group-members',`${g.members.length}/10 participantes`));
  const messages=el('div','group-messages'); messages.id='group-messages'; $('group-body').append(messages);
  if(stopMessages)stopMessages();
  const q=query(collection(db,'groups',g.id,'messages'),orderBy('createdAt','asc'),limitToLast(100));
  stopMessages=onSnapshot(q,snap=>{
    messages.replaceChildren();
    snap.forEach(d=>{const m=d.data();const row=el('article',`group-msg ${m.uid===state.me.uid?'mine':''}`);row.append(el('b','',m.uid===state.me.uid?'Você':(g.memberNames?.[m.uid]||'Membro')),el('p','',m.text||''));if(m.createdAt?.toDate)row.append(el('time','',m.createdAt.toDate().toLocaleString('pt-BR')));messages.append(row);});
    messages.scrollTop=messages.scrollHeight;
  },e=>{console.error(e);toast('Não foi possível carregar as mensagens do grupo.');});
  $('group-message').focus();
}
async function sendMessage(e){
  e.preventDefault();const text=$('group-message').value.trim();if(!text||!activeGroup)return;
  const g=activeGroup;$('group-message').value='';
  try{await addDoc(collection(db,'groups',g.id,'messages'),{uid:state.me.uid,text,createdAt:serverTimestamp()});}
  catch(err){console.error(err);$('group-message').value=text;toast('Não foi possível enviar a mensagem.');}
}
function closeGroup(){ $('group-overlay')?.classList.add('hidden'); if(stopMessages)stopMessages();stopMessages=null;activeGroup=null; }
export function initGroups(){
  ensureUI();
  document.addEventListener('authchange',()=>{});
}
export function startGroups(){
  if(!state.me)return;ensureUI();if(unsubGroups)unsubGroups();
  const q=query(collection(db,'groups'),where('members','array-contains',state.me.uid));
  unsubGroups=onSnapshot(q,snap=>{groups=snap.docs.map(d=>({id:d.id,...d.data()}));renderGroupList();},e=>console.warn('Grupos:',e));
}
export function stopGroups(){if(unsubGroups)unsubGroups();unsubGroups=null;if(stopMessages)stopMessages();stopMessages=null;groups=[];renderGroupList();closeGroup();}
