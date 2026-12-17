"use strict";
const bcrypt=require("bcryptjs");
const {randomBytes,createHash}=require("node:crypto");
const {plans,activeSupportPlan,supportRenewal,LIFETIME_UNTIL,PLAN_TIERS}=require("./support-plans");
const hash=value=>createHash("sha256").update(value).digest("hex");
const token=()=>randomBytes(32).toString("hex");
const key=name=>name.normalize("NFC").toLowerCase();
const temporary=a=>key(a.nick)==="pedrow"&&a.profileTeams?.length?"CEO":key(a.nick)==="dav"?"Colaborador":key(a.nick)==="lucas9"?"Idealizador":a.custom?a.nick+"-"+(a.tag||"FT"):a.nick+"-FT"; // conta criada no painel: NICK-TAG (ex.: WF9-INF); sem tag, NICK-FT
// nick = nome que aparece no site (display, se a conta especial trocou); login = nick de entrar, que nunca muda
let teamLookup=()=>null; // (tag, nomes...) => {role, logo} do time com essa tag; o servidor preenche
const specialOf=a=>{const k=key(a.nick);if(k==="lucas9")return a.idealizadorBadge===false?null:{role:"Idealizador",tag:""};if(a.badge===false)return null;if(k==="dav")return {role:"Colaborador",tag:""};if(!a.custom)return null;const hit=a.roleOnly?{}:teamLookup(a.tag,a.display||a.nick,a.nick)||{};return {role:hit.role||a.role||"Membro",tag:(a.tag||hit.tag||"").toUpperCase(),logo:hit.logo||null};};
const canRename=a=>!!a.custom||["dav","lucas9","pedrow"].includes(key(a.nick));
const publicAccount=a=>({nick:a.display||a.nick,login:a.nick,rename:canRename(a),role:a.role,photo:a.photo,active:a.active,first:!a.password,last:a.last||null,badge:!a.custom&&a.badge!==false,profileTeams:a.profileTeams||[],ownerRole:key(a.nick)==="pedrow"&&a.profileTeams?.length?"CEO":null,special:specialOf(a),supportPlan:activeSupportPlan(a)||undefined});
module.exports=function install(socket,read,save,members,limited,onIdentity,sandbox=false,pilot=false){
  function accounts(){
    return {...Object.fromEntries(members.map(m=>[key(m.nick),{...m,active:false}])),...read().futuryAccounts};
  }
  function persist(all){save({...read(),futuryAccounts:all})}
  function reply(event,fn,admin=false){
    socket.on(event,(input,ack)=>{
      if(typeof ack!=="function")return;
      if((admin&&!socket.data.admin)||limited(event))return ack({ok:false});
      try{ack({ok:true,...fn(input||{})})}catch{ack({ok:false})}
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
    canGrantPlus:!!a.custom && !!a.active && !(activeSupportPlan(a)==="mega" && support?.until>=LIFETIME_UNTIL),canEditRole:!!a.custom,tag:a.tag||"",roleOnly:!!a.roleOnly};
  }
  // planKind: "<plano>-life" ou "<plano>-month"; plano = supporter, plus, ultra ou mega
  function registerPlus(a,paidOn,planKind="plus-life"){
    if(typeof paidOn!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(paidOn))throw Error();
    const m=/^(supporter|plus|ultra|mega)-(life|month)$/.exec(String(planKind||"plus-life"));if(!m)throw Error();
    const plan=m[1],monthly=m[2]==="month";
    const startedAt=Date.parse(paidOn+"T00:00:00-03:00");
    if(!Number.isFinite(startedAt)||startedAt>Date.now()||new Date(startedAt).toISOString().slice(0,10)!==paidOn)throw Error();
    const active=activeSupportPlan(a),lifetime=active&&a.support.until>=LIFETIME_UNTIL;
    if(lifetime&&(monthly||PLAN_TIERS.indexOf(plan)<=PLAN_TIERS.indexOf(active)))throw Error(); // vitalício só sobe para um plano vitalício maior
    const base=monthly&&active===plan?Math.max(startedAt,a.support.until):startedAt; // mensal do mesmo plano: soma mais um mês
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
    if(a.password){
      if(!bcrypt.compareSync(password,a.password))throw Error();
      return session(a,all);
    }
    if(password!==temporary(a)&&!(a.custom&&!a.tagPw&&password===a.role))throw Error(); // contas do painel criadas antes do NICK-TAG ainda entram com o cargo
    if(typeof code!=="string"||hash(code.trim())!==a.activation)throw Error();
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
