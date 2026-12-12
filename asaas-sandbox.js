"use strict";

const {createHash} = require("node:crypto");
const {plans} = require("./support-plans");

const date = value => new Date(value).toLocaleDateString("sv-SE", {timeZone:"America/Sao_Paulo"});
const sha = value => createHash("sha256").update(value).digest("hex");
const customerId = /^cus_[a-z0-9]{4,60}$/i;
const subscriptionId = /^sub_[a-z0-9]{4,60}$/i;
const hasPrice = (item, plan) => item.value === plans[plan].cents / 100;

class SandboxError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

async function asaasRequest(key, resource, body) {
  let response;
  try {
    response = await fetch("https://api-sandbox.asaas.com/v3/" + resource, {
      method: body ? "POST" : "GET",
      headers: {access_token:key, accept:"application/json", "content-type":"application/json", "user-agent":"LeilaoFFWS-Teste/1.0"},
      body: body ? JSON.stringify(body) : undefined,
      redirect:"error",
      signal:AbortSignal.timeout(12000)
    });
  } catch (error) {
    if (error.cause?.code === "EACCES") throw new SandboxError("O servidor local está sem permissão para acessar o Asaas Sandbox.", 502);
    throw new SandboxError("Não foi possível conectar ao Asaas Sandbox. Confira a mesma tentativa novamente.", 502);
  }
  if (response.ok) return response.json();
  await response.body?.cancel();
  if (response.status === 401 || response.status === 403) throw new SandboxError("A chave não foi aceita pelo Asaas Sandbox.");
  throw new SandboxError("O Asaas Sandbox retornou erro " + response.status + ". Confira a conta e o cliente de teste.", 502);
}

function sandboxCheckout(read, save, request = asaasRequest) {
  const inFlight = new Set();
  return async ({key, customer, plan, ticket, action} = {}) => {
    if (typeof key !== "string" || !/^[!-~]{24,512}$/.test(key) ||
        !Object.hasOwn(plans, plan) || typeof ticket !== "string" || !/^[a-f0-9]{32}$/.test(ticket) ||
        !["create","check"].includes(action)) throw new SandboxError("Preencha a chave de teste e escolha um plano.");
    const id = sha(ticket);
    if (inFlight.has(id)) throw new SandboxError("Aguarde a operação anterior.", 409);
    inFlight.add(id);
    try {
      let checkout = read().asaasSandboxCheckouts?.[id];
      const reference = "ffws-sandbox-" + id;
      const persist = (value, extra = {}) => {
        const state = read();
        save({...state,...extra,asaasSandboxCheckouts:{...state.asaasSandboxCheckouts,[id]:value}});
      };
      if (!checkout) {
        if (action !== "create") throw new SandboxError("Gere uma assinatura de teste primeiro.");
        const target = String(customer || "").trim();
        let client = target;
        if (!customerId.test(target)) {
          if (target.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) throw new SandboxError("Informe o e-mail ou o ID do cliente de teste já cadastrado no Asaas.");
          const list = await request(key, "customers?" + new URLSearchParams({email:target,limit:"2"}));
          if (list.hasMore || list.data?.length > 1) throw new SandboxError("Há mais de um cliente com esse e-mail. Use o ID do cliente de teste.");
          client = list.data?.[0]?.id;
        }
        if (!customerId.test(client || "")) throw new SandboxError("Cliente de teste não encontrado no Sandbox.");
        checkout = {plan,client};
        persist(checkout);
      }
      if (checkout.plan !== plan) throw new SandboxError("Abra um novo teste para o outro plano.");
      if (!checkout.subscription) {
        const query = new URLSearchParams({customer:checkout.client,externalReference:reference,limit:"2"});
        const list = await request(key, "subscriptions?" + query);
        if (list.hasMore || list.data?.length > 1) throw new SandboxError("Há mais de uma assinatura para este teste. Confira o painel do Asaas.");
        const subscription = list.data?.[0] || await request(key, "subscriptions", {
          customer:checkout.client,billingType:"PIX",value:plans[plan].cents/100,
          cycle:"MONTHLY",nextDueDate:date(Date.now()+86400000),maxPayments:1,
          pixAutomaticAuthorizationMode:"DISABLED",description:"Teste Leilão FFWS - " + plans[plan].name,externalReference:reference
        });
        if (!subscriptionId.test(subscription.id || "") || subscription.billingType !== "PIX" || !hasPrice(subscription,plan)) {
          throw new SandboxError("A assinatura retornada não corresponde ao plano Pix de teste.", 502);
        }
        checkout = {...checkout,subscription:subscription.id};
        persist(checkout);
      }
      const payments = await request(key, "subscriptions/" + checkout.subscription + "/payments");
      const payment = payments.data?.find(p=>p.customer===checkout.client && p.subscription===checkout.subscription && p.billingType==="PIX" && hasPrice(p,plan) && !p.deleted);
      if (!payment) return {status:"awaitingInvoice"};
      let invoiceUrl;
      try {
        const url = new URL(payment.invoiceUrl);
        if (url.origin==="https://sandbox.asaas.com") invoiceUrl=url.href;
      } catch {}
      if (payment.status !== "RECEIVED") return {status:"pending",invoiceUrl};

      const nick = "PixTeste" + id.slice(0,10);
      const code = sha("ffws-sandbox-activation:" + ticket);
      if (!checkout.granted) {
        const login = nick.toLowerCase();
        const all = read().futuryAccounts || {};
        if (Object.hasOwn(all,login)) throw new SandboxError("Já existe uma conta com esse login de teste.",409);
        const account = {nick,tag:"",role:"Apoiador",custom:true,badge:false,active:true,activation:sha(code),tagPw:true,
          testSupport:{plan,until:Date.now()+30*86400000}};
        persist({...checkout,granted:true},{futuryAccounts:{...all,[login]:account}});
      }
      return {status:"received",nick,temporary:nick+"-FT",code};
    } finally {
      inFlight.delete(id);
    }
  };
}

module.exports = {sandboxCheckout, SandboxError};
