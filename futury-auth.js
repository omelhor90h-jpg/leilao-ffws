"use strict";
const bcrypt=require("bcryptjs");
const {randomBytes,createHash}=require("node:crypto");
const hash=value=>createHash("sha256").update(value).digest("hex");
const token=()=>randomBytes(32).toString("hex");
const key=name=>name.normalize("NFC").toLowerCase();
const publicAccount=a=>({nick:a.nick,role:a.role,photo:a.photo,active:a.active,first:!a.password,last:a.last||null,badge:a.badge!==false});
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
  reply("ftAdmin",({nick,action,badge})=>{
    if(typeof nick!=="string")throw Error();
    const all=accounts(),a=all[key(nick)];
    if(!a)throw Error();
    let code;
    if(action==="reset"){code=token();a.activation=hash(code);a.active=true;delete a.password;a.sessions={};}
    else if(action==="disable"){a.active=false;delete a.activation;a.sessions={};}
    else if(action==="revoke"){a.sessions={};}
    else if(action==="badge"){a.badge=badge===true;}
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
    if(password!==a.nick+"-FT")throw Error();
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
  reply("ftLogout",({token:raw})=>{
    const all=accounts(),[a,digest]=authenticated(raw,all);delete a.sessions[digest];persist(all);onIdentity(null);return {};
  });
};
function validate(a,next,confirmation){
  if(typeof next!=="string"||next!==confirmation||[...next].length<12||Buffer.byteLength(next)>72||next===a.nick+"-FT")throw Error();
}
module.exports.identity=(site,raw)=>{
  if(!raw)return null;
  const digest=hash(raw);
  return Object.values(site.futuryAccounts||{}).find(a=>a.active&&a.password&&a.sessions?.[digest]>Date.now())||null;
};
