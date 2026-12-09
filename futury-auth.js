"use strict";
const bcrypt=require("bcryptjs");
const {randomBytes,createHash}=require("node:crypto");
const hash=value=>createHash("sha256").update(value).digest("hex");
const token=()=>randomBytes(32).toString("hex");
const key=name=>name.normalize("NFC").toLowerCase();
const temporary=a=>key(a.nick)==="pedrow"&&a.profileTeams?.length?"CEO":key(a.nick)==="dav"?"Colaborador":key(a.nick)==="lucas9"?"Idealizador":a.custom?a.nick+"-"+(a.tag||"FT"):a.nick+"-FT"; // conta criada no painel: NICK-TAG (ex.: WF9-INF); sem tag, NICK-FT
// nick = nome que aparece no site (display, se a conta especial trocou); login = nick de entrar, que nunca muda
let teamLookup=()=>null; // (tag, nomes...) => {role, logo} do time com essa tag; o servidor preenche
const specialOf=a=>{const k=key(a.nick);if(k==="lucas9")return a.idealizadorBadge===false?null:{role:"Idealizador",tag:""};if(a.badge===false)return null;if(k==="dav")return {role:"Colaborador",tag:""};if(!a.custom)return null;const hit=teamLookup(a.tag,a.display||a.nick,a.nick)||{};return {role:hit.role||a.role||"Membro",tag:(a.tag||hit.tag||"").toUpperCase(),logo:hit.logo||null};};
const canRename=a=>!!a.custom||["dav","lucas9","pedrow"].includes(key(a.nick));
const publicAccount=a=>({nick:a.display||a.nick,login:a.nick,rename:canRename(a),role:a.role,photo:a.photo,active:a.active,first:!a.password,last:a.last||null,badge:!a.custom&&a.badge!==false,profileTeams:a.profileTeams||[],ownerRole:key(a.nick)==="pedrow"&&a.profileTeams?.length?"CEO":null,special:specialOf(a)});
module.exports=function install(socket,read,save,members,limited,onIdentity){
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
  reply("ftAccounts",()=>({accounts:Object.values(accounts()).map(publicAccount)}),true);
  reply("ftCreate",({nick,tag,role})=>{
    if(![nick,tag,role].every(v=>typeof v==="string"))throw Error();
    nick=nick.trim();tag=tag.trim();role=role.trim();
    if(!nick||nick.length>18||!role||role.length>32||!/^[a-z0-9_-]{0,18}$/i.test(tag))throw Error();
    const all=accounts(),id=key(nick);
    if(Object.hasOwn(all,id)||["__proto__","constructor","prototype"].includes(id))throw Error();
    const code=token();
    const account={nick,tag,role,custom:true,badge:true,active:true,activation:hash(code),tagPw:true};
    all[id]=account;persist(all);
    return {account:publicAccount(account),code};
  },true);
  reply("ftAdmin",({nick,action,badge})=>{
    if(typeof nick!=="string")throw Error();
    const all=accounts(),a=all[key(nick)];
    if(!a)throw Error();
    let code;
    if(action==="reset"){a.tagPw=true;code=token();a.activation=hash(code);a.active=true;delete a.password;a.sessions={};}
    else if(action==="disable"){a.active=false;delete a.activation;a.sessions={};}
    else if(action==="revoke"){a.sessions={};}
    else if(action==="badge"){
      if(key(a.nick)==="lucas9")a.idealizadorBadge=badge===true;
      else a.badge=badge===true;
    }
    else throw Error();
    persist(all);
    return {code,account:publicAccount(a)};
  },true);
  reply("ftLogin",({nick,password,code,next,confirmation})=>{
    if(typeof nick!=="string"||typeof password!=="string"||Buffer.byteLength(password)>72)throw Error();
    const all=accounts(),a=all[key(nick)];
    if(!a?.active)throw Error();
    if(a.password){
      if(!bcrypt.compareSync(password,a.password))throw Error();
      return session(a,all);
    }
    if(password!==temporary(a)&&!(a.custom&&!a.tagPw&&password===a.role))throw Error(); // contas do painel criadas antes do NICK-TAG ainda entram com o cargo
    if(typeof code!=="string"||hash(code)!==a.activation)throw Error();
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
