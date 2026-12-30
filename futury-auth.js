"use strict";
const bcrypt=require("bcryptjs");
const {randomBytes,createHash}=require("node:crypto");
const {badgeToneOf,plans,activeSupportPlan,isOwnerAccount,supportRenewal,LIFETIME_UNTIL,PLAN_TIERS}=require("./support-plans");
const hash=value=>createHash("sha256").update(value).digest("hex");
const token=()=>randomBytes(32).toString("hex");
const key=name=>name.normalize("NFC").toLowerCase();
const temporary=a=>key(a.nick)==="pedrow"&&a.profileTeams?.length?"CEO":key(a.nick)==="dav"?"Colaborador":key(a.nick)==="lucas9"?"Idealizador":a.custom?a.nick+"-"+(a.tag||"FT"):a.nick+"-FT"; // conta criada no painel: NICK-TAG (ex.: WF9-INF); sem tag, NICK-FT
// nick = nome que aparece no site (display, se a conta especial trocou); login = nick de entrar, que nunca muda
let teamLookup=()=>null; // (tag, nomes...) => {role, logo} do time com essa tag; o servidor preenche
const {isMarinho,isManager,partnerMega}=require("./partner-accounts");
const specialOf=a=>{if(a.badge!==false&&isMarinho(a))return {role:a.role,tag:"",logo:"/marinho/logo.webp"};if(isManager(a))return null;const k=key(a.nick);if(k==="lucas9")return a.idealizadorBadge===false?null:{role:"Idealizador",tag:""};if(a.badge===false)return null;if(k==="dav")return {role:"Colaborador",tag:""};if(!a.custom)return null;const hit=a.roleOnly?{}:teamLookup(a.tag,a.display||a.nick,a.nick)||{};return {role:hit.role||a.role||"Membro",tag:(a.tag||hit.tag||"").toUpperCase(),logo:hit.logo||null};};
// escudos próprios (Apoiador Mega): até 2, cada um com imagem pequena e nome de time; servidos em /escudo/<id>
const SHIELD_SLOTS=2;
const shieldId=(a,slot)=>hash("escudo:"+key(a.nick)).slice(0,16)+slot;
const shieldUrl=(a,slot)=>a?.shields?.[slot]?"/escudo/"+shieldId(a,slot)+"?v="+a.shields[slot].v:null;
const shieldList=a=>Array.from({length:SHIELD_SLOTS},(_,slot)=>a?.shields?.[slot]?{slot,url:shieldUrl(a,slot),name:a.shields[slot].name||"",tag:a.shields[slot].tag||"",color:a.shields[slot].color||"",roster:rosterPublic(a,slot)}:null);
// elenco do time próprio (Apoiador Mega): 4 a 6 jogadores, 1 coach e 1 analista; todos começam com 85 e sobem com as partidas
const ROSTER_ROLES=["RUSHER","SNIPER","BOMBER"],ROSTER_BASE=85,ROSTER_XP_STEP=15;
const rosterOvr=xp=>Math.min(99,ROSTER_BASE+Math.floor((xp||0)/ROSTER_XP_STEP));
const rosterWho=r=>[...(r?.p||[]).map((_,i)=>"p"+i),...(r?.c?["c"]:[]),...(r?.a?["a"]:[])];
const rosterEntry=(r,who)=>who==="c"?r?.c:who==="a"?r?.a:/^p[0-5]$/.test(who)?r?.p?.[+who.slice(1)]:null;
const rosterPhotoUrl=(a,slot,who)=>{const e=rosterEntry(a?.shields?.[slot]?.roster,who);return e?.photo?"/elenco/"+shieldId(a,slot)+"/"+who+"?v="+e.photo.v:null};
const rosterPublic=(a,slot)=>{const r=a?.shields?.[slot]?.roster;if(!r)return null;const one=(e,who)=>e&&{n:e.n,ovr:rosterOvr(e.xp),xp:e.xp||0,photo:rosterPhotoUrl(a,slot,who),...(e.role&&{role:e.role}),...(e.igl&&{igl:1})};
  return {p:r.p.map((e,i)=>one(e,"p"+i)),c:one(r.c,"c"),a:one(r.a,"a")}};
const SHIELD_MAGIC={webp:b=>b.subarray(0,4).toString("latin1")==="RIFF"&&b.subarray(8,12).toString("latin1")==="WEBP",png:b=>b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),jpeg:b=>b[0]===0xff&&b[1]===0xd8&&b[2]===0xff};
// conta com plano ativo e cargo "Apoiador...": o selo do plano já diz isso, então não mostra o cargo repetido
const supportOnlyRole=a=>!!activeSupportPlan(a)&&/^apoiador/i.test(String(specialOf(a)?.role||"").trim());
const canRename=a=>!!a.custom||["dav","lucas9","pedrow"].includes(key(a.nick));
const publicAccount=a=>({hideSupportBadge:isOwnerAccount(a),nick:a.display||a.nick,login:a.nick,rename:canRename(a),role:a.role,photo:a.photo,active:a.active,first:!a.password,last:a.last||null,badge:(!a.custom||isManager(a))&&a.badge!==false,profileTeams:a.profileTeams||[],ownerRole:key(a.nick)==="pedrow"&&a.profileTeams?.length?"CEO":null,special:supportOnlyRole(a)?null:specialOf(a),supportPlan:activeSupportPlan(a)||undefined,badgeTone:badgeToneOf(a),shields:shieldList(a)});
module.exports=function install(socket,read,save,members,limited,onIdentity,sandbox=false,pilot=false){
  function accounts(){
    return {...Object.fromEntries(members.map(m=>[key(m.nick),{...m,active:false}])),...read().futuryAccounts};
  }
  function persist(all){save({...read(),futuryAccounts:all})}
  function reply(event,fn,admin=false){
    socket.on(event,(input,ack)=>{
      if(typeof ack!=="function")return;
      if((admin&&!socket.data.admin)||limited(event))return ack({ok:false});
      try{ack({ok:true,...fn(input||{})})}catch(e){ack({ok:false,...(e?.reason&&{reason:e.reason})})}
    });
  }
  function authenticated(raw,all){
    if(typeof raw!=="string"||raw.length!==64)throw Error();
    const digest=hash(raw);
    const account=Object.values(all).find(a=>a.active&&a.password&&a.sessions?.[digest]>Date.now());
    if(!account)throw Error();
    return [account,digest];
  }
  function session(a,all){
    const raw=token();
    const sessions=Object.fromEntries(Object.entries(a.sessions||{}).filter(([,end])=>end>Date.now()).slice(-7));
    sessions[hash(raw)]=Date.now()+7*86400000;
    a.sessions=sessions;a.last=Date.now();persist(all);onIdentity(raw);
    return {token:raw,account:publicAccount(a)};
  }
  function adminAccount(a){
    const support=a.support;
    const receipt=support && !support.startedAt && Object.values(read().supportPixReceipts||{}).find(r=>r.login===key(a.nick)&&r.plan===support.plan&&r.until===support.until);
    return {...publicAccount(a),createdAt:a.createdAt,supportStarted:support?.startedAt||receipt?.at,
    planName:plans[support?.plan]?.name,paidOn:support?.paidOn,supportTestEligible:sandbox&&!!a.custom&&!!a.active,
    supportEligible:pilot&&!!a.custom&&!!a.active,supportUntil:support?.until,
    canGrantPlus:!partnerMega(a) && !!a.custom && !!a.active && !(activeSupportPlan(a)==="mega" && support?.until>=LIFETIME_UNTIL),canEditRole:!!a.custom,tag:a.tag||"",roleOnly:!!a.roleOnly};
  }
  // planKind: "<plano>-life" ou "<plano>-month"; plano = supporter, plus, ultra ou mega
  function registerPlus(a,paidOn,planKind="plus-life",force=false){
    if(typeof paidOn!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(paidOn))throw Error();
    const m=/^(supporter|plus|ultra|mega)-(life|month)$/.exec(String(planKind||"plus-life"));if(!m)throw Error();
    const plan=m[1],monthly=m[2]==="month";
    const startedAt=Date.parse(paidOn+"T00:00:00-03:00");
    if(!Number.isFinite(startedAt)||startedAt>Date.now()||new Date(startedAt).toISOString().slice(0,10)!==paidOn)throw Error();
    const active=a.support?.until>Date.now()?a.support.plan:null,lifetime=active&&a.support.until>=LIFETIME_UNTIL;
    if(!force&&lifetime&&(monthly||PLAN_TIERS.indexOf(plan)<=PLAN_TIERS.indexOf(active)))throw Error(); // vitalício só sobe para um plano vitalício maior
    const base=!force&&monthly&&active===plan?Math.max(startedAt,a.support.until):startedAt; // mensal do mesmo plano: soma mais um mês
    a.support={plan,paidOn,startedAt,until:supportRenewal(base,monthly),...(monthly?{monthly:true}:{}),source:"manual"};
  }
  reply("ftAccounts",()=>({accounts:Object.values(accounts()).map(adminAccount),plans:sandbox||pilot?plans:undefined,
    supportClaims:pilot?Object.entries(read().supportClaims||{}).map(([id,claim])=>({id,...claim})):undefined}),true);
  if(sandbox)reply("ftTestSupport",({login,plan})=>{
    if(typeof login!=="string"||typeof plan!=="string"||(plan&&!Object.hasOwn(plans,plan)))throw Error();
    const all=accounts(),a=all[key(login)];
    if(!a?.active||!a.custom)throw Error();
    if(plan)a.testSupport={plan,until:Date.now()+30*86400000};
    else delete a.testSupport;
    persist(all);
    return {account:publicAccount(a)};
  },true);
  function registerPix(state,all,id,plan,payment,extra={}){
    if(typeof payment!=="string"||!/^\d{5,24}$/.test(payment))throw Error();
    const account=all[id],receipts=state.supportPixReceipts||{};
    const receipt=receipts[payment];
    if(receipt){
      if(receipt.login!==id||receipt.plan!==plan)return {ok:false,duplicate:true};
      return {account:publicAccount(account),alreadyRegistered:true};
    }
    const at=Date.now();
    const until=supportRenewal(Math.max(at,account.support?.until || 0));
    const updated={...account,support:{plan,until,startedAt:at}};
    save({...state,...extra,futuryAccounts:{...all,[id]:updated},supportPixReceipts:{...receipts,[payment]:{login:id,plan,at,until}}});
    return {account:publicAccount(updated)};
  }
  if(pilot)reply("ftRegisterSupportPix",({login,plan,payment})=>{
    if(typeof login!=="string"||typeof plan!=="string"||!Object.hasOwn(plans,plan))throw Error();
    const all=accounts(),id=key(login),account=Object.hasOwn(all,id)?all[id]:null;
    if(!account?.active||!account.custom)throw Error();
    return registerPix(read(),all,id,plan,payment);
  },true);
  if(pilot)reply("ftApproveSupportClaim",({claimId,payment,email})=>{
    if(typeof claimId!=="string"||!/^[a-f0-9]{32}$/.test(claimId)||typeof email!=="string")throw Error();
    const state=read(),claim=state.supportClaims?.[claimId];
    if(!claim||email.trim().toLowerCase()!==claim.email)return {ok:false,error:"Use o mesmo e-mail que aparece no Pix recebido no Asaas."};
    const all=accounts(),id=key(claim.nick);
    const existing=Object.hasOwn(all,id)?all[id]:null;
    const displayTaken=Object.entries(all).some(([other,account])=>other!==id&&key(account.display||account.nick)===id);
    if(displayTaken||(existing&&(!existing.active||!existing.custom||existing.supportEmail!==claim.email))) {
      return {ok:false,error:"Esse nick já pertence a outra conta. Confira o cadastro antes de liberar."};
    }
    let code;
    if(!existing){
      code=token();
      all[id]={createdAt:Date.now(),nick:claim.nick,custom:true,active:true,badge:false,tag:"",role:"Apoiador",supportEmail:claim.email,activation:hash(code),tagPw:true};
    }
    const pending={...state.supportClaims};
    delete pending[claimId];
    const result=registerPix(state,all,id,claim.plan,payment,{supportClaims:pending});
    if(result.duplicate||result.alreadyRegistered)return {ok:false,error:"Essa cobrança já foi registrada."};
    return {...result,email:claim.email,code};
  },true);
  reply("ftCreate",({nick,tag,role,paidOn,planKind})=>{
    if(![nick,tag,role].every(v=>typeof v==="string"))throw Error();
    nick=nick.trim();tag=tag.trim();role=role.trim();
    if(!nick||nick.length>18||!role||role.length>32||!/^[a-z0-9_-]{0,18}$/i.test(tag))throw Error();
    const all=accounts(),id=key(nick);
    if(Object.hasOwn(all,id)||["__proto__","constructor","prototype"].includes(id))throw Error();
    const code=token();
    const account={createdAt:Date.now(),nick,tag,role,custom:true,badge:true,active:true,activation:hash(code),tagPw:true};
    if(paidOn)registerPlus(account,paidOn,planKind);
    all[id]=account;persist(all);
    return {account:adminAccount(account),code,plans:sandbox||pilot?plans:undefined};
  },true);
  reply("ftAdmin",({nick,action,badge,paidOn,planKind,role,tag,roleOnly})=>{
    if(typeof nick!=="string")throw Error();
    const all=accounts(),a=all[key(nick)];
    if(!a)throw Error();
    let code;
    if(action==="reset"){a.tagPw=true;code=token();a.activation=hash(code);a.active=true;delete a.password;a.sessions={};}
    else if(action==="registerPaidPlus"){
      if(!a.custom || !a.active)throw Error();
      registerPlus(a,paidOn,planKind);
    }
    else if(action==="setPlan"){
      if(!a.custom || !a.active)throw Error();
      if(planKind==="none")delete a.support;
      else registerPlus(a,paidOn,planKind,true);
    }
    else if(action==="role"){
      if(!a.custom||typeof role!=="string")throw Error();
      role=role.trim().replace(/\s+/g," ");
      if(!role||[...role].length>32)throw Error();
      a.role=role;
    }
    else if(action==="tag"){
      if(!a.custom||typeof tag!=="string")throw Error();
      tag=tag.trim();
      if(!/^[a-z0-9_-]{0,18}$/i.test(tag))throw Error();
      a.tag=tag;
    }
    else if(action==="roleOnly"){
      if(!a.custom||typeof roleOnly!=="boolean")throw Error();
      if(roleOnly)a.roleOnly=true;else delete a.roleOnly;
    }
    else if(action==="disable"){a.active=false;delete a.activation;a.sessions={};}
    else if(action==="revoke"){a.sessions={};}
    else if(action==="badge"){
      if(key(a.nick)==="lucas9")a.idealizadorBadge=badge===true;
      else a.badge=badge===true;
    }
    else throw Error();
    persist(all);
    return {code,account:adminAccount(a)};
  },true);
  reply("ftLogin",({nick,password,code,next,confirmation})=>{
    if(typeof nick!=="string"||typeof password!=="string"||Buffer.byteLength(password)>72)throw Error();
    const all=accounts(),login=key(nick.trim());
    const aliases=Object.values(all).filter(account=>account.active&&account.display&&key(account.display)===login);
    const a=Object.hasOwn(all,login)?all[login]:aliases.length===1?aliases[0]:null;
    if(!a?.active)throw Error();
    const isTemporary=password===temporary(a)||(!!a.custom&&!a.tagPw&&password===a.role);
    if(a.password){
      // quem usa a senha provisória numa conta já ativada recebe o motivo, em vez de achar que precisa ativar de novo
      if(!bcrypt.compareSync(password,a.password))throw Object.assign(Error(),isTemporary?{reason:"activated"}:{});
      return session(a,all);
    }
    if(!isTemporary)throw Error(); // contas do painel criadas antes do NICK-TAG ainda entram com o cargo
    if(typeof code!=="string"||hash(code.trim())!==a.activation)throw Object.assign(Error(),{reason:"code"});
    if(next==null)return {change:true,account:publicAccount(a)};
    validate(a,next,confirmation);a.password=bcrypt.hashSync(next,10);delete a.activation;a.sessions={};
    return session(a,all);
  });
  reply("ftSession",({token:raw})=>{const [a]=authenticated(raw,accounts());onIdentity(raw);return {account:publicAccount(a)}});
  reply("ftPassword",({token:raw,password,next,confirmation})=>{
    const all=accounts(),[a]=authenticated(raw,all);
    if(typeof password!=="string"||Buffer.byteLength(password)>72||!bcrypt.compareSync(password,a.password))throw Error();
    validate(a,next,confirmation);a.password=bcrypt.hashSync(next,10);a.sessions={};return session(a,all);
  });
  // contas especiais (Colaborador, Idealizador, CEO e as criadas no painel) podem trocar o nome que aparece no site
  reply("ftRename",({token:raw,name})=>{
    const all=accounts(),[a]=authenticated(raw,all);
    if(!canRename(a)||typeof name!=="string")throw Error();
    name=name.normalize("NFC").trim().replace(/\s+/g," ");
    if(!name||[...name].length>18)throw Error();
    const taken=Object.entries(all).some(([id,b])=>b!==a&&(id===key(name)||key(b.display||"")===key(name)));
    if(taken)throw Error();
    if(key(name)===key(a.nick))delete a.display;else a.display=name;
    persist(all);return {account:publicAccount(a)};
  });
  // slot 0 ou 1; image null apaga o escudo; image string troca a imagem; name troca o nome do time
  reply("ftShield",({token:raw,slot,image,name,tag,color})=>{
    const all=accounts(),[a]=authenticated(raw,all);
    if(!Number.isInteger(slot)||slot<0||slot>=SHIELD_SLOTS)throw Error();
    a.shields=Array.from({length:SHIELD_SLOTS},(_,i)=>a.shields?.[i]||null);
    if(image===null){a.shields[slot]=null;if(!a.shields.some(Boolean))delete a.shields;persist(all);return {account:publicAccount(a)};}
    if(activeSupportPlan(a)!=="mega")throw Error();
    let next=a.shields[slot]?{...a.shields[slot]}:null;
    if(image!==undefined){
      if(typeof image!=="string")throw Error();
      const m=/^data:image\/(webp|png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(image);if(!m)throw Error();
      const bytes=Buffer.from(m[2],"base64");
      if(bytes.length<64||bytes.length>40000||!SHIELD_MAGIC[m[1]](bytes))throw Error();
      next={...next,type:m[1],data:m[2],v:Date.now()};
    }
    if(name!==undefined){
      if(typeof name!=="string")throw Error();
      name=name.normalize("NFC").trim().replace(/\s+/g," ");
      if([...name].length>18)throw Error();
      if(!next)throw Error();
      next.name=name;
    }
    if(tag!==undefined){ // TAG do time: 2 a 4 letras ou números
      if(typeof tag!=="string"||!next)throw Error();
      tag=tag.normalize("NFC").trim().toUpperCase();
      if(tag&&!/^[\p{L}\p{N}]{2,4}$/u.test(tag))throw Error();
      next.tag=tag;
    }
    if(color!==undefined){ // cor de destaque do time
      if(typeof color!=="string"||!next||(color&&!/^#[0-9a-f]{6}$/i.test(color)))throw Error();
      next.color=color.toLowerCase();
    }
    if(!next?.data)throw Error();
    a.shields[slot]=next;persist(all);return {account:publicAccount(a)};
  });
  // elenco do time próprio: troca nomes, funções e IGL; quem mantém o nick mantém a evolução e a foto
  reply("ftRoster",({token:raw,slot,roster})=>{
    const all=accounts(),[a]=authenticated(raw,all);
    if(!Number.isInteger(slot)||slot<0||slot>=SHIELD_SLOTS||activeSupportPlan(a)!=="mega")throw Error();
    const sh=a.shields?.[slot];if(!sh?.data)throw Error();
    if(roster===null){delete sh.roster;persist(all);return {account:publicAccount(a)};}
    if(!roster||typeof roster!=="object"||!Array.isArray(roster.p))throw Error();
    const clean=v=>{if(typeof v!=="string")throw Error();v=v.normalize("NFC").trim().replace(/\s+/g," ");if(!v||[...v].length>16)throw Error();return v};
    const old=sh.roster||{},same=(e,n)=>e&&e.n.toLowerCase()===n.toLowerCase();
    const keep=(prev,n)=>({n,...(prev?.xp&&{xp:prev.xp}),...(prev?.photo&&{photo:prev.photo})});
    if(roster.p.length<4||roster.p.length>6)throw Error();
    let igls=0;const seen=new Set();
    const p=roster.p.map(x=>{const n=clean(x?.n);if(seen.has(n.toLowerCase()))throw Error();seen.add(n.toLowerCase());
      const role=String(x.role||"").toUpperCase();if(!ROSTER_ROLES.includes(role))throw Error();if(x.igl)igls++;
      return {...keep((old.p||[]).find(e=>same(e,n)),n),role,...(x.igl&&{igl:1})}});
    if(igls>1)throw Error();
    const c=clean(roster.c?.n),an=clean(roster.a?.n);
    sh.roster={p,c:keep(same(old.c,c)?old.c:null,c),a:keep(same(old.a,an)?old.a:null,an)};
    persist(all);return {account:publicAccount(a)};
  });
  reply("ftRosterPhoto",({token:raw,slot,who,image})=>{
    const all=accounts(),[a]=authenticated(raw,all);
    if(!Number.isInteger(slot)||slot<0||slot>=SHIELD_SLOTS||activeSupportPlan(a)!=="mega")throw Error();
    const e=rosterEntry(a.shields?.[slot]?.roster,String(who));if(!e)throw Error();
    if(image===null){delete e.photo;persist(all);return {account:publicAccount(a)};}
    const m=typeof image==="string"&&/^data:image\/(webp|png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(image);if(!m)throw Error();
    const bytes=Buffer.from(m[2],"base64");if(bytes.length<64||bytes.length>30000||!SHIELD_MAGIC[m[1]](bytes))throw Error();
    e.photo={type:m[1],data:m[2],v:Date.now()};persist(all);return {account:publicAccount(a)};
  });
  reply("ftLogout",({token:raw})=>{
    const all=accounts(),[a,digest]=authenticated(raw,all);delete a.sessions[digest];persist(all);onIdentity(null);return {};
  });
};
function validate(a,next,confirmation){
  if(typeof next!=="string"||next!==confirmation||[...next].length<12||Buffer.byteLength(next)>72||next===temporary(a))throw Error();
}
module.exports.identity=(site,raw)=>{
  if(!raw)return null;
  const digest=hash(raw);
  return Object.values(site.futuryAccounts||{}).find(a=>a.active&&a.password&&a.sessions?.[digest]>Date.now())||null;
};

module.exports.publicAccount=publicAccount;
module.exports.setTeamLookup=f=>{teamLookup=f};

module.exports.shieldId=shieldId;
module.exports.shieldUrl=shieldUrl;
module.exports.SHIELD_SLOTS=SHIELD_SLOTS;
module.exports.rosterOvr=rosterOvr;
module.exports.rosterEntry=rosterEntry;
module.exports.rosterPhotoUrl=rosterPhotoUrl;
