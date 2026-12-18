// Multiverso Fundido — fichas, rolagens e regras.
// Tudo o que vem do banco é tratado como texto (esc/textContent), nunca como HTML.
{
const AT=[["FOR","Força","#ff2e88"],["AGI","Agilidade","#22d3ee"],["RES","Resistência","#a3e635"],["POD","Poder","#ffd23f"],["INT","Inteligência","#a78bfa"],["CAR","Carisma","#fb923c"]];
const KEYS=AT.map(a=>a[0]);
const PAT=[[1,"Fragmento"],[6,"Mesclado"],[11,"Ressonante"],[21,"Convergente"],[31,"Singularidade"]];
const LUTAS=[["Capanga",40,15],["Inimigo",80,30],["Chefe",150,60],["PvP",100,40]];
const TREINO_MS=20*3600*1000;
const TEXT_FIELDS=["nome","tipo","origens","tracos","habs","fraq"];
const $=i=>document.getElementById(i);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const mod=v=>Math.floor((v-10)/2);
const sg=n=>(n>=0?"+":"")+n;
const rnd=s=>{const a=new Uint32Array(1);crypto.getRandomValues(a);return a[0]%s+1};
const pat=n=>PAT.filter(p=>n>=p[0]).pop()[1];
const cap=n=>10+n*2;
const clone=o=>JSON.parse(JSON.stringify(o));
const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
const aName=k=>AT.find(a=>a[0]===k)[1];

let db=null,FS=null,me=null,owner=false,canW=true,online=false,unsubs=[];
let chars={},feeds={},viewId=null,last=null,editing=null,query="",onlyPending=false;
const saving={},queued={},tsMap={},nowTreino={};

const blank=()=>({nome:"",tipo:"Fusão",origens:"",faccao:"Independente",conceito:"",tracos:"",habs:"",fraq:"",hist:"",nivel:1,xp:0,bonus:0,maes:0,attrs:{FOR:10,AGI:10,RES:10,POD:10,INT:10,CAR:10},treinos:{FOR:0,AGI:0,RES:0,POD:0,INT:0,CAR:0},hp:null,en:null,vit:0,der:0,ultTreino:"",aprovado:false});
const hpMax=c=>50+c.attrs.RES*5+10*(c.nivel-1);
const enMax=c=>c.attrs.POD*5;
const def=c=>10+mod(c.attrs.AGI)+mod(c.attrs.RES);
const livres=c=>3*(c.nivel-1)+(c.tipo==="Puro"?2:0)+(c.bonus|0)+(c.maes|0)-KEYS.reduce((s,k)=>s+(c.attrs[k]-10),0);
const cur=(c,k)=>{const m=k==="hp"?hpMax(c):enMax(c);return c[k]==null?m:Math.max(0,Math.min(m,c[k]))};
const treinoLeft=c=>c.treinoAtMs?Math.max(0,c.treinoAtMs+TREINO_MS-Date.now()):0;
const fmtLeft=ms=>{const m=Math.ceil(ms/60000);return m>=60?Math.floor(m/60)+"h "+(m%60)+"min":m+"min"};
const ago=t=>{const s=Math.round((Date.now()-t)/1000);return s<60?"agora":s<3600?"há "+Math.floor(s/60)+" min":s<86400?"há "+Math.floor(s/3600)+" h":new Date(t).toLocaleDateString("pt-BR")};

/* ---------- avisos e desfazer ---------- */
let undoFn=null;
function toast(t,undo){
  const e=$("toast");$("toastT").textContent=t;undoFn=undo||null;$("undoBtn").hidden=!undo;
  e.classList.add("show");clearTimeout(toast.t);toast.t=setTimeout(()=>{e.classList.remove("show");undoFn=null},undo?6000:3500);
}
$("undoBtn").addEventListener("click",()=>{if(undoFn){const f=undoFn;undoFn=null;f();$("toast").classList.remove("show")}});

/* ---------- gravação ---------- */
function payload(id,c){
  const d=clone(c);delete d.treinoAtMs;d.upd=Date.now();
  if(nowTreino[id]){d.treinoAt=FS.serverTimestamp()}
  else d.treinoAt=tsMap[id]||null;
  return d;
}
async function save(id){
  const c=chars[id];if(!c)return;
  if(!db){try{localStorage.setItem("mf-chars",JSON.stringify(chars))}catch(e){}return}
  if(saving[id]){queued[id]=1;return}
  saving[id]=1;
  try{await FS.setDoc(FS.doc(db,"chars",id),payload(id,c));nowTreino[id]=0}
  catch(e){nowTreino[id]=0;toast(e&&e.code==="permission-denied"?"O servidor recusou a alteração: está fora das regras.":"Não deu para salvar. Verifique sua conexão.")}
  saving[id]=0;
  const n=chars[id];
  if(n&&n.xp>=n.nivel*100&&(id===me||owner)){levelUp(n);queued[id]=1}
  if(queued[id]){queued[id]=0;save(id)}
}
let feedBusy=false,feedQ=false;
async function pushFeed(entry){
  const mine=(feeds[me]||[]).slice();mine.unshift(entry);feeds[me]=mine.slice(0,20);renderFeed();
  if(!db){try{localStorage.setItem("mf-feed",JSON.stringify(feeds[me]))}catch(e){}return}
  if(feedBusy){feedQ=true;return}
  feedBusy=true;
  const w=()=>FS.setDoc(FS.doc(db,"rolls",me),{list:feeds[me]}).catch(()=>{});
  await w();
  while(feedQ){feedQ=false;await w()}
  feedBusy=false;
}

/* ---------- dados ---------- */
function parse(expr){
  const m=String(expr).replace(/\s/g,"").toLowerCase().match(/^(\d{0,2})d(\d{1,3})([+-]\d{1,3})?$/);
  if(!m)return null;const n=Math.max(1,Math.min(20,+(m[1]||1))),s=+m[2];if(s<2)return null;
  return{n,s,b:+(m[3]||0)};
}
function roll(expr){const p=parse(expr);if(!p)return null;const r=[];for(let i=0;i<p.n;i++)r.push(rnd(p.s));return{expr:p.n+"d"+p.s+(p.b?sg(p.b):""),rolls:r,total:r.reduce((a,b)=>a+b,0)+p.b,nat:p.n===1&&p.s===20?r[0]:null}}

function animate(el,to){
  if(reduced){el.textContent=to;return}
  let i=0;clearInterval(animate.t);
  animate.t=setInterval(()=>{el.textContent=++i<9?rnd(20):to;if(i>=9)clearInterval(animate.t)},35);
}
// parts: [{t:"Acerto",r,attack:true}]
function show(label,parts,extra){
  const main=parts[0].r,c=chars[viewId]||{};
  const vs=parseInt($("vsDef").value,10),atk=parts[0].attack&&vs>0;
  const hit=atk?(main.nat===20||(main.nat!==1&&main.total>=vs)):null;
  const die=$("die");die.classList.remove("spin");void die.offsetWidth;die.classList.add("spin");
  $("rLbl").textContent=label;
  const big=$("rBig");big.className="big"+(main.nat===20?" crit":main.nat===1?" fail":"");animate(big,main.total);
  const det=parts.map(p=>(p.t?p.t+": ":"")+p.r.expr+" ["+p.r.rolls.join(", ")+"] = "+p.r.total).join(" · ")+(extra?" · "+extra:"");
  $("rDet").textContent=det;
  const flags=[];
  if(main.nat===20)flags.push(["CRÍTICO! Dano dobrado","var(--ye)"]);
  else if(main.nat===1)flags.push(["FALHA CRÍTICA"+(c.tipo&&c.tipo!=="Puro"?" · Instabilidade!":""),"var(--bad)"]);
  else if(c.tipo==="Mistureba"&&main.nat===2)flags.push(["Instabilidade (Mistureba)!","var(--bad)"]);
  if(hit!==null)flags.push([(hit?"ACERTOU":"ERROU")+" vs DEF "+vs,hit?"var(--li)":"var(--bad)"]);
  const fl=$("rFlag");fl.textContent="";
  flags.forEach(([t,col])=>{const s=document.createElement("span");s.className="flag";s.style.color=col;s.textContent=t;fl.appendChild(s)});
  const who=c.nome||"Alguém";
  last="**"+who+"** — "+label+"\n"+parts.map(p=>(p.t?p.t+": ":"")+"`"+p.r.expr+"` → **"+p.r.total+"**"+(p.r.rolls.length>1||/[+-]/.test(p.r.expr)?" ("+p.r.rolls.join(", ")+")":"")).join(" | ")+(hit!==null?" | vs DEF "+vs+": **"+(hit?"ACERTOU":"ERROU")+"**":"")+(main.nat===20?" | CRÍTICO!":main.nat===1?" | FALHA CRÍTICA":"")+(extra?"\n"+extra:"");
  $("copyBtn").disabled=false;$("copyBox").hidden=true;
  // barra fixa no celular
  $("rbT").textContent=label;$("rbN").textContent=main.total;$("rbN").style.color=main.nat===20?"var(--ye)":main.nat===1?"var(--bad)":"";
  $("rbF").textContent=flags.map(f=>f[0]).join(" · ");
  rbarShow();
  pushFeed({t:Date.now(),who,label,total:main.total,det,nat:main.nat});
}
let trayVisible=true;
const rbarShow=()=>{$("rbar").hidden=trayVisible};
new IntersectionObserver(es=>{trayVisible=es[0].isIntersecting;if(trayVisible)$("rbar").hidden=true},{threshold:.4}).observe($("tray"));

/* ---------- habilidades com dados ---------- */
function habList(c){
  return String(c.habs||"").split(/\n+/).map(l=>l.trim()).filter(Boolean).map(l=>{
    const d=l.match(/(\d{0,2}d\d{1,3})(?:\s*([+-])\s*(\d{1,3}|FOR|AGI|RES|POD|INT|CAR))?/i);
    const en=l.match(/(\d{1,3})\s*EN\b/i);
    const nome=(l.split(/[:(·|-]/)[0]||l).trim().slice(0,40)||"Habilidade";
    if(!d)return{nome,line:l};
    let attr=null,bonus=0;
    if(d[3]){if(/^\d+$/.test(d[3]))bonus=(d[2]==="-"?-1:1)*+d[3];else attr=d[3].toUpperCase()}
    if(!attr){const m=l.match(/\b(FOR|AGI|RES|POD|INT|CAR)\b/i);attr=m?m[1].toUpperCase():(/f[ií]sic/i.test(l)?"FOR":"POD")}
    return{nome,line:l,dice:d[1].toLowerCase(),attr,bonus,en:en?+en[1]:0};
  });
}

/* ---------- ações ---------- */
const mine=()=>viewId&&(viewId===me||owner);
function levelUp(c){
  if(c.xp<c.nivel*100)return false;
  c.xp-=c.nivel*100;c.nivel++;
  if(c.hp!=null)c.hp=Math.min(hpMax(c),c.hp+10);
  toast(c.nome+" subiu para o nível "+c.nivel+" ("+pat(c.nivel)+")! +3 pontos de atributo"+(c.nivel%3===0?" e uma nova habilidade":"")+".");
  return true;
}
function upd(fn,undoMsg){
  const id=viewId,c=chars[id];if(!c||!mine())return;
  const prev=clone(c);fn(c);levelUp(c);render();save(id);
  if(undoMsg)toast(undoMsg,()=>{if(!chars[id])return;chars[id]=Object.assign(prev,{treinoAtMs:chars[id].treinoAtMs});render();save(id)});
}
const A={
  test(k){const c=chars[viewId];show("Teste de "+aName(k),[{r:roll("1d20"+sg(mod(c.attrs[k])))}])},
  ini(){const c=chars[viewId];show("Iniciativa",[{r:roll("1d20"+sg(mod(c.attrs.AGI)))}])},
  fis(){const c=chars[viewId],m=mod(c.attrs.FOR),a=roll("1d20"+sg(m)),d=roll("1d10"+sg(m));if(a.nat===20)d.total*=2;show("Ataque físico",[{t:"Acerto",r:a,attack:true},{t:"Dano",r:d}],a.nat===20?"dano dobrado: "+d.total:"")},
  pod(){const c=chars[viewId];if(cur(c,"en")<10){toast("Energia insuficiente: precisa de 10 EN.");return}const m=mod(c.attrs.POD),a=roll("1d20"+sg(m)),d=roll("2d8"+sg(m));if(a.nat===20)d.total*=2;upd(x=>x.en=cur(x,"en")-10);show("Ataque de Poder (−10 EN)",[{t:"Acerto",r:a,attack:true},{t:"Dano",r:d}],a.nat===20?"dano dobrado: "+d.total:"")},
  hab(i){
    const c=chars[viewId],h=habList(c)[+i];if(!h||!h.dice)return;
    if(h.en&&cur(c,"en")<h.en){toast("Energia insuficiente: "+h.nome+" custa "+h.en+" EN.");return}
    const m=mod(c.attrs[h.attr]),a=roll("1d20"+sg(m)),dr=roll(h.dice+sg(m+h.bonus));if(!dr){toast("Não entendi os dados dessa habilidade.");return}
    if(a.nat===20)dr.total*=2;
    if(h.en)upd(x=>x.en=cur(x,"en")-h.en);
    show(h.nome+(h.en?" (−"+h.en+" EN)":""),[{t:"Acerto ("+h.attr+")",r:a,attack:true},{t:"Efeito",r:dr}],a.nat===20?"dobrado: "+dr.total:"");
  },
  esq(){const c=chars[viewId];show("Esquiva",[{r:roll("1d20"+sg(mod(c.attrs.AGI)))}])},
  soc(){const c=chars[viewId],k=c.attrs.CAR>=c.attrs.INT?"CAR":"INT";show("Ação social ("+k+")",[{r:roll("1d20"+sg(mod(c.attrs[k])))}])},
  conc(){upd(c=>c.en=Math.min(enMax(c),cur(c,"en")+15),"Concentrar: +15 EN.")},
  def(){toast("Defender: +4 DEF até o seu próximo turno (DEF "+(def(chars[viewId])+4)+").")},
  blq(){const c=chars[viewId];toast("Bloquear: reduz o dano recebido em "+(mod(c.attrs.RES)+3)+".")},
  custom(){
    const v=$("cExpr").value,r=roll(v),en=Math.max(0,parseInt($("cEn").value,10)||0),c=chars[viewId];
    if(!r){toast("Use o formato 2d6+3, 1d20 ou d8-1.");$("cExpr").focus();return}
    if(en&&cur(c,"en")<en){toast("Energia insuficiente: precisa de "+en+" EN.");return}
    if(en)upd(x=>x.en=cur(x,"en")-en);
    show("Rolagem livre"+(en?" (−"+en+" EN)":""),[{r}]);
  },
  hp(n){upd(c=>c.hp=Math.max(0,Math.min(hpMax(c),cur(c,"hp")+n)),"HP "+sg(n)+".");const c=chars[viewId];if(c&&cur(c,"hp")===0)toast("0 HP: inconsciente. Desfusão Temporária por 24h (−2 em tudo).")},
  en(n){upd(c=>c.en=Math.max(0,Math.min(enMax(c),cur(c,"en")+n)),"EN "+sg(n)+".")},
  rest(){upd(c=>{c.hp=null;c.en=null},"Descanso completo: HP e EN no máximo.")},
  plus(k){upd(c=>{if(livres(c)>0&&c.attrs[k]<cap(c.nivel))c.attrs[k]++})},
  minus(k){upd(c=>{if(c.attrs[k]>10)c.attrs[k]--})},
  treino(k){
    const c=chars[viewId],left=treinoLeft(c);
    if(left>0&&!owner){toast("Próximo treino em "+fmtLeft(left)+".");return}
    const r=roll("1d20"+sg(mod(c.attrs[k]))),t=r.total;let xp=t<=9?15:t<=15?25:35,extra="";
    if(r.nat===20){xp=50;extra=" e +1 ponto de atributo"}
    const id=viewId;nowTreino[id]=1;
    upd(x=>{x.xp+=xp;x.treinoAtMs=Date.now();if(r.nat===20)x.bonus=(x.bonus|0)+1;x.treinos[k]=(x.treinos[k]|0)+1;
      if(x.treinos[k]>=5){x.treinos[k]=0;if(x.attrs[k]<cap(x.nivel)){x.attrs[k]++;x.maes=(x.maes|0)+1;extra+=" · MAESTRIA: +1 "+k}else{x.bonus=(x.bonus|0)+1;extra+=" · MAESTRIA: +1 ponto livre (teto atingido)"}}});
    show("Treino de "+aName(k),[{r}],"+"+xp+" XP"+extra);
  },
  luta(i,win){const [n,v,d]=LUTAS[i],xp=win?v:d;upd(c=>{c.xp+=xp;win?c.vit++:c.der++},(win?"Vitória":"Derrota")+" contra "+n+": +"+xp+" XP.")},
  xp(n){upd(c=>c.xp=Math.max(0,c.xp+n),"XP "+sg(n)+".")},
  aprovar(){if(!owner)return;upd(c=>c.aprovado=!c.aprovado)},
  sheet(){
    const c=chars[viewId];if(!c)return;
    const t="```\n=== FICHA — MULTIVERSO FUNDIDO ===\nNome: "+c.nome+"\nTipo: "+c.tipo+"   Origens: "+c.origens+"\nConceito: "+c.conceito+"\nFacção: "+c.faccao+"\nNível: "+c.nivel+"   Patente: "+pat(c.nivel)+"   XP: "+c.xp+" / "+c.nivel*100+"\n\n--- ATRIBUTOS ---\n"+KEYS.map(k=>k+": "+c.attrs[k]+" | "+sg(mod(c.attrs[k]))).join("\n")+"\n\n--- STATUS ---\nHP: "+cur(c,"hp")+" / "+hpMax(c)+"   EN: "+cur(c,"en")+" / "+enMax(c)+"   DEF: "+def(c)+"\n\n--- TRAÇOS ---\n"+c.tracos+"\n\n--- HABILIDADES ---\n"+c.habs+"\n\n--- FRAQUEZA ---\n"+c.fraq+"\n\n--- REGISTRO ---\nVitórias: "+c.vit+"   Derrotas: "+c.der+"   "+(c.aprovado?"Ficha aprovada":"Aguardando aprovação")+"\n```";
    copyText(t,"Ficha copiada! Cole no Discord.");
  },
};
async function copyText(t,ok){
  try{await navigator.clipboard.writeText(t);toast(ok)}
  catch(e){const b=$("copyBox");b.value=t;b.hidden=false;b.focus();b.select();toast("Selecione o texto e copie com Ctrl+C.")}
}

/* ---------- desenho ---------- */
function bar(label,val,max,color,ctrl){
  return `<div class="bar"><div class="top"><span class="k" style="color:${color}">${label}</span><span class="v">${val} <span class="muted" style="font-size:16px">/ ${max}</span></span></div><div class="track" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${val}"><div class="fill" style="width:${max?Math.round(val/max*100):0}%;background:${color}"></div></div>${ctrl}</div>`;
}
function render(){
  renderRoster();
  const el=$("sheet"),c=chars[viewId];
  if(!c){
    if(db&&!me){el.innerHTML=`<div class="card empty hero-mini"><div class="hero-art" data-art></div><h2>Atravesse o portal</h2><p class="muted">Entre com sua conta Google para criar sua ficha, ver a mesa e rolar os dados. O livro de regras está aberto para todos.</p><div class="row" style="justify-content:center"><button class="pri" data-a="login">Entrar com Google</button><a class="btn" href="#livro">Ler o livro de regras</a></div></div>`;art();return}
    const canCreate=online||!db;
    el.innerHTML=`<div class="card empty hero-mini"><div class="hero-art" data-art></div><h2>${me&&chars[me]?"Escolha um personagem":"Crie seu personagem"}</h2><p class="muted">Todos começam no nível 1 com 10 em cada atributo. Leia a <a href="#criacao">criação de personagem</a> antes de começar.</p>${canW&&me&&!chars[me]&&canCreate?'<button class="pri" data-a="new">Criar ficha</button>':""}</div>`;
    art();return;
  }
  const ed=mine(),hp=cur(c,"hp"),en=cur(c,"en"),lv=livres(c),need=c.nivel*100,left=treinoLeft(c),habs=habList(c);
  const dis=(x)=>ed&&!x?"":" disabled";
  const btn=(a,t,x,lab)=>`<button data-a="${a}"${dis(x)}${lab?` aria-label="${lab}"`:""}>${t}</button>`;
  el.innerHTML=`
  <div class="card">
    <div class="head">
      <div>
        <h2>${esc(c.nome)}</h2>
        <div class="tags"><span class="tag">${esc(c.tipo)}</span>${c.origens?`<span class="tag">${esc(c.origens)}</span>`:""}<span class="tag">${esc(c.faccao)}</span><span class="tag ${c.aprovado?"ok":"wait"}">${c.aprovado?"Ficha aprovada":"Aguardando o mestre"}</span></div>
      </div>
      <div class="row">${owner?`<button data-a="aprovar" class="${c.aprovado?"":"pri"}">${c.aprovado?"Tirar aprovação":"Aprovar ficha"}</button>`:""}<button data-a="sheet">Copiar ficha</button>${ed?'<button data-a="xml">Exportar XML</button><button data-a="edit">Editar ficha</button>':""}</div>
    </div>
    ${c.conceito?`<p class="concept">${esc(c.conceito)}</p>`:""}
    <div class="bars">
      ${bar("Vida · HP",hp,hpMax(c),"var(--mag)",`<div class="row">${btn("hp:-10","−10",0,"Tirar 10 de HP")}${btn("hp:-1","−1",0,"Tirar 1 de HP")}${btn("hp:1","+1",0,"Somar 1 de HP")}${btn("hp:10","+10",0,"Somar 10 de HP")}</div>`)}
      ${bar("Energia · EN",en,enMax(c),"var(--ye)",`<div class="row">${btn("en:-10","−10",0,"Tirar 10 de EN")}${btn("en:10","+10",0,"Somar 10 de EN")}${btn("rest","Descansar")}</div>`)}
      ${bar("Nível "+c.nivel+" · "+pat(c.nivel),c.xp,need,"var(--cy)",`<div class="muted" style="font-size:14px">DEF <b style="color:var(--ink)">${def(c)}</b> · Teto ${cap(c.nivel)} · ${c.vit}V ${c.der}D</div>`)}
    </div>
  </div>

  <div class="card">
    <h3 class="sec">Atributos <span class="hint">· clique para rolar 1d20 + mod</span></h3>
    <div class="attrs">${AT.map(([k,n,col])=>{const v=c.attrs[k],t=c.treinos[k]|0;return `<div class="at">
      <div class="ab" style="color:${col}">${k}</div><div class="nm">${n}</div>
      <div class="val">${v}<small>${sg(mod(v))}</small></div>
      <button class="roll" data-a="test:${k}"${ed?"":" disabled"}>Rolar ${k}</button>
      <div class="sub">${btn("treino:"+k,"Treinar",left>0&&!owner,"Treinar "+n)}<span class="dots" role="img" aria-label="${t} de 5 treinos para Maestria">${"●".repeat(t)}${"○".repeat(5-t)}</span></div>
      ${ed&&(lv>0||v>10)?`<div class="sub">${btn("minus:"+k,"−",v<=10,"Tirar 1 de "+n)}${btn("plus:"+k,"+",lv<=0||v>=cap(c.nivel),"Somar 1 em "+n)}</div>`:""}
    </div>`}).join("")}</div>
    ${lv>0&&ed?`<p class="free">${lv} ponto${lv>1?"s":""} de atributo para distribuir. Use os botões + (teto ${cap(c.nivel)}).</p>`:""}
    ${lv<0?`<p class="warn">Atributos acima do permitido em ${-lv} ponto${lv<-1?"s":""}. Use − para corrigir.</p>`:""}
    ${left>0?`<p class="hint" style="margin:10px 0 0">Próximo treino em ${fmtLeft(left)}.${owner?" Como mestre, você pode treinar antes.":""}</p>`:""}
  </div>

  <div class="card">
    <h3 class="sec">Ações de combate</h3>
    <div class="acts">
      <button class="act" data-a="ini"${dis()}><b>Iniciativa</b><span>1d20 ${sg(mod(c.attrs.AGI))}</span></button>
      <button class="act" data-a="fis"${dis()}><b>Ataque físico</b><span>1d20 ${sg(mod(c.attrs.FOR))} · dano 1d10 ${sg(mod(c.attrs.FOR))}</span></button>
      <button class="act" data-a="pod"${dis()}><b>Ataque de Poder</b><span>1d20 ${sg(mod(c.attrs.POD))} · dano 2d8 ${sg(mod(c.attrs.POD))} · 10 EN</span></button>
      <button class="act" data-a="esq"${dis()}><b>Esquivar</b><span>reação · 1d20 ${sg(mod(c.attrs.AGI))}</span></button>
      <button class="act" data-a="blq"${dis()}><b>Bloquear</b><span>reação · −${mod(c.attrs.RES)+3} de dano</span></button>
      <button class="act" data-a="def"${dis()}><b>Defender</b><span>+4 DEF até seu turno</span></button>
      <button class="act" data-a="conc"${dis()}><b>Concentrar</b><span>+15 EN</span></button>
      <button class="act" data-a="soc"${dis()}><b>Ação social</b><span>1d20 ${sg(mod(Math.max(c.attrs.CAR,c.attrs.INT)))}</span></button>
    </div>
    ${habs.some(h=>h.dice)?`<h4 class="sub-h">Habilidades</h4><div class="acts">${habs.map((h,i)=>h.dice?`<button class="act hab" data-a="hab:${i}"${dis()}><b>${esc(h.nome)}</b><span>1d20 ${sg(mod(c.attrs[h.attr]))} (${h.attr}) · ${esc(h.dice)} ${sg(mod(c.attrs[h.attr])+h.bonus)}${h.en?" · "+h.en+" EN":""}</span></button>`:"").join("")}</div>`:""}
    <form class="custom" id="cForm">
      <div style="flex:2"><label for="cExpr">Rolagem livre</label><input id="cExpr" placeholder="2d6+3" autocomplete="off"${dis()}></div>
      <div style="flex:1"><label for="cEn">Custo em EN</label><input id="cEn" type="number" inputmode="numeric" min="0" max="999" placeholder="0"${dis()}></div>
      <button class="pri" type="submit"${dis()}>Rolar</button>
    </form>
  </div>

  ${ed?`<div class="card">
    <h3 class="sec">Lutas e XP</h3>
    <div class="xpb">${LUTAS.map(([n,v,d],i)=>`<button data-a="luta:${i}:1">Venceu ${n} · +${v}</button><button class="l" data-a="luta:${i}:0">Perdeu ${n} · +${d}</button>`).join("")}
      <button data-a="xp:10">Bônus +10 XP</button><button data-a="xp:20">Bônus +20 XP</button>${owner?'<button class="l" data-a="xp:-10">Corrigir −10 XP</button>':""}</div>
  </div>`:""}

  <div class="card">
    <h3 class="sec">Traços, habilidades e história</h3>
    <div class="notes">
      <div class="note"><h4>Traços de origem</h4><p>${esc(c.tracos)||"—"}</p></div>
      <div class="note"><h4>Fraqueza</h4><p style="color:var(--mag)">${esc(c.fraq)||"—"}</p></div>
      <div class="note"><h4>Habilidades</h4><p>${esc(c.habs)||"—"}</p></div>
      <div class="note"><h4>História</h4><p>${esc(c.hist)||"—"}</p></div>
    </div>
  </div>`;
}
function renderRoster(){
  renderRanking();
  $("xmlAll").hidden=!owner||!Object.keys(chars).length;
  const q=query.trim().toLowerCase();
  const ids=Object.keys(chars).filter(id=>{const c=chars[id];return(!q||String(c.nome).toLowerCase().includes(q)||String(c.origens).toLowerCase().includes(q))&&(!onlyPending||!c.aprovado)})
    .sort((a,b)=>(chars[b].nivel-chars[a].nivel)||String(chars[a].nome).localeCompare(chars[b].nome));
  const pend=Object.values(chars).filter(c=>!c.aprovado).length;
  $("pendBox").hidden=!owner;$("pendN").textContent=pend;
  $("roster").innerHTML=ids.length?ids.map(id=>{const c=chars[id];return `<button class="ro${id===viewId?" cur":""}" data-v="${esc(id)}" aria-current="${id===viewId}"><span class="n">${esc(c.nome)}${id===me?' <span class="muted" style="font-weight:500">(você)</span>':""}${c.aprovado?"":' <span class="dot-w" title="Aguardando aprovação">●</span>'}</span><span class="l">NV ${c.nivel|0}</span></button>`}).join(""):`<span class="muted">${Object.keys(chars).length?"Nenhum personagem encontrado.":"Nenhum personagem registrado."}</span>`;
}
/* ---------- Top 100 ---------- */
const poder=c=>KEYS.reduce((s,k)=>s+c.attrs[k],0);
function ranking(){
  return Object.entries(chars).filter(([,c])=>c.aprovado)
    .sort(([,a],[,b])=>(b.nivel-a.nivel)||(b.xp-a.xp)||(poder(b)-poder(a))||String(a.nome).localeCompare(b.nome)).slice(0,100);
}
function renderRanking(){
  if($("ranking").hidden)return;
  const r=ranking();
  $("podium").innerHTML=r.slice(0,3).map(([id,c],i)=>`<button class="pd p${i+1}" data-v="${esc(id)}"><span class="pos">${i+1}º</span><span class="nm">${esc(c.nome)}</span><span class="meta">Nível ${c.nivel} · ${pat(c.nivel)}</span><span class="meta">Poder ${poder(c)}</span></button>`).join("");
  $("rkBody").innerHTML=r.length?r.map(([id,c],i)=>`<tr${id===me?' class="meu"':""}><td class="pos">${i+1}</td><td><button data-v="${esc(id)}">${esc(c.nome)}</button></td><td>${pat(c.nivel)}</td><td>${c.nivel}</td><td>${c.xp}</td><td>${poder(c)}</td><td>${c.vit}/${c.der}</td></tr>`).join(""):`<tr><td colspan="7" class="muted" style="padding:18px">${me||!db?"Nenhuma ficha aprovada ainda.":"Entre com Google para ver o ranking."}</td></tr>`;
}

/* ---------- exportar em XML ---------- */
const xe=s=>String(s??"").replace(/[<>&'"]/g,c=>({"<":"&lt;",">":"&gt;","&":"&amp;","'":"&apos;",'"':"&quot;"}[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,"");
function xmlChar(id,c){
  const t=(k,v)=>`    <${k}>${xe(v)}</${k}>`;
  return `  <personagem id="${xe(id)}" aprovado="${c.aprovado}">
${t("nome",c.nome)}
${t("tipo",c.tipo)}
${t("origens",c.origens)}
${t("faccao",c.faccao)}
${t("conceito",c.conceito)}
    <progresso nivel="${c.nivel}" patente="${xe(pat(c.nivel))}" xp="${c.xp}" xpProximo="${c.nivel*100}" vitorias="${c.vit}" derrotas="${c.der}"/>
    <atributos>
${KEYS.map(k=>`      <atributo sigla="${k}" valor="${c.attrs[k]}" mod="${mod(c.attrs[k])}" treinos="${c.treinos[k]|0}"/>`).join("\n")}
    </atributos>
    <status hp="${cur(c,"hp")}" hpMax="${hpMax(c)}" en="${cur(c,"en")}" enMax="${enMax(c)}" def="${def(c)}" pontosLivres="${livres(c)}"/>
${t("tracos",c.tracos)}
${t("habilidades",c.habs)}
${t("fraqueza",c.fraq)}
${t("historia",c.hist)}
  </personagem>`;
}
function download(name,text){
  const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([text],{type:"application/xml;charset=utf-8"}));
  a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1000);
}
const slug=s=>String(s).normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/gi,"-").replace(/^-|-$/g,"").toLowerCase()||"ficha";
const xmlDoc=list=>`<?xml version="1.0" encoding="UTF-8"?>\n<multiversoFundido exportado="${new Date().toISOString()}" total="${list.length}">\n${list.map(([id,c])=>xmlChar(id,c)).join("\n")}\n</multiversoFundido>\n`;
A.xml=()=>{const c=chars[viewId];if(!c)return;download(slug(c.nome)+".xml",xmlDoc([[viewId,c]]));toast("Ficha exportada em XML.")};
$("xmlAll").addEventListener("click",()=>{const l=Object.entries(chars);if(!l.length){toast("Nenhuma ficha para exportar.");return}download("multiverso-fundido-fichas.xml",xmlDoc(l));toast(l.length+" fichas exportadas em XML.")});

function renderFeed(){
  const all=Object.values(feeds).flat().filter(e=>e&&typeof e.t==="number").sort((a,b)=>b.t-a.t).slice(0,30);
  $("feed").innerHTML=all.length?all.map(e=>`<li><span class="who">${esc(e.who)} <span class="w">· ${esc(e.label)}</span></span><span class="tot" style="color:${e.nat===20?"var(--ye)":e.nat===1?"var(--bad)":"var(--ink)"}">${esc(e.total)}</span><span class="w">${esc(e.det)} · ${ago(e.t)}</span></li>`).join(""):'<li><span class="w">Nenhuma rolagem ainda.</span></li>';
}
setInterval(()=>{renderFeed();const c=chars[viewId];if(c&&c.treinoAtMs&&treinoLeft(c)<61000&&!$("modal").classList.contains("open"))render()},60000);
let artN=0;
function art(){document.querySelectorAll("[data-art]").forEach(n=>{if(!n.firstChild){artN++;n.innerHTML=$("blender").innerHTML.replaceAll("bg-","bg"+artN+"-")}})}

/* ---------- formulário ---------- */
const F=["nome","tipo","origens","faccao","conceito","tracos","habs","fraq","hist"],FID={habs:"f-habs",fraq:"f-fraq",hist:"f-hist"};
const fid=k=>FID[k]||"f-"+k;
let lastFocus=null;
function openForm(id){
  editing=id;lastFocus=document.activeElement;const c=chars[id]||blank();
  F.forEach(k=>$(fid(k)).value=c[k]||(k==="tipo"?"Fusão":k==="faccao"?"Independente":""));
  $("mTitle").textContent=chars[id]?"Editar ficha":"Nova ficha";
  $("fNote").hidden=!(chars[id]&&chars[id].aprovado&&!owner);
  $("fDel").hidden=!chars[id];$("fErr").hidden=true;$("fDel").textContent="Apagar ficha";
  $("modal").classList.add("open");document.body.style.overflow="hidden";$("f-nome").focus();
}
function closeForm(){$("modal").classList.remove("open");document.body.style.overflow="";editing=null;if(lastFocus&&lastFocus.focus)lastFocus.focus()}
$("form").addEventListener("submit",e=>{
  e.preventDefault();
  const v={};F.forEach(k=>v[k]=$(fid(k)).value.trim());
  if(!v.nome||!v.fraq){$("fErr").textContent="Nome e fraqueza são obrigatórios.";$("fErr").hidden=false;$(v.nome?"f-fraq":"f-nome").focus();return}
  const id=editing,old=chars[id],c=Object.assign(old?clone(old):blank(),v);
  if(old)c.treinoAtMs=old.treinoAtMs;
  let reap=false;
  if(old&&old.aprovado&&!owner&&TEXT_FIELDS.some(k=>old[k]!==c[k])){c.aprovado=false;reap=true}
  if(!old)c.criado=Date.now();
  chars[id]=c;viewId=id;closeForm();render();save(id);
  toast(reap?"Ficha salva. Como você mudou o personagem, ela volta para aprovação do mestre.":old?"Ficha salva.":"Ficha criada! O mestre precisa aprovar.");
  $("form").reset();
});
$("fCancel").addEventListener("click",closeForm);
let delArm=0;
$("fDel").addEventListener("click",async()=>{
  const b=$("fDel");if(Date.now()-delArm>4000){delArm=Date.now();b.textContent="Clique de novo para apagar de vez";return}
  const id=editing;delete chars[id];closeForm();viewId=chars[me]?me:null;render();
  if(db){try{await FS.deleteDoc(FS.doc(db,"chars",id));toast("Ficha apagada.")}catch(e){toast("Não deu para apagar.")}}else save(id);
});
$("modal").addEventListener("click",e=>{if(e.target===$("modal"))closeForm()});
addEventListener("keydown",e=>{
  if(!$("modal").classList.contains("open"))return;
  if(e.key==="Escape")closeForm();
  if(e.key==="Tab"){const f=[...$("form").querySelectorAll("input,select,textarea,button:not([hidden])")].filter(x=>!x.disabled&&x.offsetParent);const a=f[0],z=f[f.length-1];
    if(e.shiftKey&&document.activeElement===a){e.preventDefault();z.focus()}else if(!e.shiftKey&&document.activeElement===z){e.preventDefault();a.focus()}}
});

/* ---------- eventos ---------- */
document.addEventListener("click",e=>{
  const v=e.target.closest("[data-v]");if(v){viewId=v.dataset.v;if(location.hash!=="#fichas"&&location.hash)location.hash="fichas";render();$("sheet").scrollIntoView({behavior:reduced?"auto":"smooth"});return}
  const b=e.target.closest("[data-a]");if(!b||b.disabled)return;
  const [a,x,y]=b.dataset.a.split(":");
  if(a==="login")return $("loginBtn").click();
  if(a==="new")return openForm(me);
  if(a==="edit")return openForm(viewId);
  if(!chars[viewId])return;
  if(a==="hp"||a==="en"||a==="xp")return A[a](+x);
  if(a==="luta")return A.luta(+x,y==="1");
  if(A[a])A[a](x);
});
document.addEventListener("submit",e=>{if(e.target.id==="cForm"){e.preventDefault();if(mine())A.custom()}});
$("copyBtn").addEventListener("click",()=>{if(last)copyText(last,"Copiado! Cole no Discord.")});
$("rbCopy").addEventListener("click",()=>{if(last)copyText(last,"Copiado! Cole no Discord.")});
$("rbGo").addEventListener("click",()=>$("tray").scrollIntoView({behavior:reduced?"auto":"smooth"}));
$("rq").addEventListener("input",e=>{query=e.target.value;renderRoster()});
$("pendOnly").addEventListener("change",e=>{onlyPending=e.target.checked;renderRoster()});

/* tabelas empilhadas no celular */
for(const c of document.querySelectorAll(".stack td")){let i=0,p=c;while(p=p.previousElementSibling)i+=p.colSpan;c.dataset.l=c.closest("table").rows[0].cells[i]?.textContent||""}

/* ---------- abas ---------- */
const CH=["lore","criacao","atributos","combate","progressao","regras","ficha-modelo"];
function route(){
  const h=location.hash.slice(1),book=h==="livro"||CH.includes(h),rk=h==="ranking",fi=!book&&!rk;
  $("livro").hidden=!book;$("ranking").hidden=!rk;$("fichas").hidden=!fi;$("rbar").hidden=true;
  [["tLivro",book],["tRank",rk],["tFichas",fi]].forEach(([i,on])=>{$(i).classList.toggle("on",on);$(i).setAttribute("aria-current",on?"page":"false")});
  if(rk)renderRanking();
  if(book&&CH.includes(h)){const t=$(h);if(t)t.scrollIntoView()}else scrollTo(0,0);
}
addEventListener("hashchange",route);route();art();
$("copyModel").addEventListener("click",()=>copyText($("modelTxt").textContent,"Modelo copiado!"));

/* ---------- início ---------- */
const setStatus=(t,on)=>{const s=$("status");s.textContent=t;s.classList.toggle("on",!!on)};
function localBoot(){
  me="local";canW=true;owner=true;
  try{chars=JSON.parse(localStorage.getItem("mf-chars")||"{}")||{};feeds.local=JSON.parse(localStorage.getItem("mf-feed")||"[]")}catch(e){}
  viewId=chars.local?"local":null;render();renderFeed();
}
const G="https://www.gstatic.com/firebasejs/10.12.2/";
function fromDoc(id,v){
  const c=Object.assign(blank(),clone(Object.assign({},v,{treinoAt:null})));
  c.attrs=Object.assign(blank().attrs,c.attrs);c.treinos=Object.assign(blank().treinos,c.treinos);
  tsMap[id]=v.treinoAt||null;c.treinoAtMs=v.treinoAt&&v.treinoAt.toMillis?v.treinoAt.toMillis():0;delete c.treinoAt;
  return c;
}
function subscribe(){
  unsubs.forEach(u=>u());unsubs=[];chars={};feeds={};online=false;
  const timer=setTimeout(()=>{if(!online)setStatus("Sem conexão com as fichas ainda")},10000);
  unsubs.push(FS.onSnapshot(FS.collection(db,"chars"),s=>{
    const next={};s.docs.forEach(x=>{const v=x.data();if(v&&typeof v.nome==="string"&&v.nome)next[x.id]=fromDoc(x.id,v)});
    for(const id in chars)if(saving[id])next[id]=chars[id];
    chars=next;
    if(!s.metadata.fromCache){online=true;clearTimeout(timer);setStatus(owner?"Online · você é o mestre":"Online",true)}
    if(!viewId||!chars[viewId])viewId=me&&chars[me]?me:null;
    if(!$("modal").classList.contains("open"))render();else renderRoster();
  },()=>{clearTimeout(timer);setStatus("Fichas indisponíveis agora")}));
  unsubs.push(FS.onSnapshot(FS.collection(db,"rolls"),s=>{
    s.docs.forEach(x=>{if(x.id===me&&feedBusy)return;const v=x.data();feeds[x.id]=Array.isArray(v&&v.list)?v.list.slice(0,20):[]});renderFeed();
  },()=>{}));
}
(async()=>{
  render();
  const cfg=window.MF_FIREBASE;
  if(!cfg||!cfg.apiKey||/COLE/.test(cfg.apiKey)){localBoot();setStatus("Firebase não configurado: modo local");return}
  let A_,AU;
  try{[A_,AU,FS]=await Promise.all([import(G+"firebase-app.js"),import(G+"firebase-auth.js"),import(G+"firebase-firestore.js")])}
  catch(e){setStatus("Não deu para carregar o Firebase");return}
  const app=A_.initializeApp(cfg),auth=AU.getAuth(app);db=FS.getFirestore(app);
  $("loginBtn").addEventListener("click",()=>AU.signInWithPopup(auth,new AU.GoogleAuthProvider()).catch(e=>{if(e&&e.code!=="auth/popup-closed-by-user")toast("Não deu para entrar: "+(e.code||"erro"))}));
  $("logoutBtn").addEventListener("click",()=>AU.signOut(auth));
  $("idBtn").addEventListener("click",()=>copyText(me,"Seu ID foi copiado."));
  AU.onAuthStateChanged(auth,async u=>{
    me=u?u.uid:null;owner=false;canW=!!u;viewId=null;
    $("loginBtn").hidden=!!u;$("logoutBtn").hidden=!u;$("idBtn").hidden=!u;
    if(!u){unsubs.forEach(x=>x());unsubs=[];chars={};feeds={};setStatus("Entre com Google para ver as fichas");render();renderFeed();return}
    try{const m=await FS.getDoc(FS.doc(db,"config","mestres"));owner=!!(m.exists()&&Array.isArray(m.data().uids)&&m.data().uids.includes(me))}catch(e){}
    setStatus("Conectando…");subscribe();
  });
})();
}
