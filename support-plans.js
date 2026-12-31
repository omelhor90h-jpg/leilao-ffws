"use strict";

const plans = {
  supporter: { name: "Apoiador", cents: 1500, monthlyCents: 500 },
  plus: { name: "Apoiador Plus", cents: 2500, monthlyCents: 1000 },
  ultra: { name: "Apoiador Ultra", cents: 4000, monthlyCents: 1500 },
  mega: { name: "Apoiador Mega", cents: 5000, monthlyCents: 2000 }
};
const PLAN_TIERS = ["supporter", "plus", "ultra", "mega"]; // do mais simples ao mais completo
// nível do plano: 0 nenhum, 1 Apoiador, 2 Plus, 3 Ultra, 4 Mega
const planTier = plan => PLAN_TIERS.indexOf(plan) + 1;
const STICKERS = ["chora", "gg", "booyah", "palhaco", "dormindo", "semsaldo", "cade", "amassou", "bot", "rei", "fugiu", "vendido"];
const REROUTE_USES = { plus: 2, ultra: 5, mega: 10 }; // mudanças de rota no meio da queda, por campeonato

function pilotLinks(env = process.env) {
  if (env.FFWS_SUPPORT_PILOT !== "1") return null;
  const links = {supporter:env.ASAAS_APOIADOR_LINK,plus:env.ASAAS_APOIADOR_PLUS_LINK};
  return links.supporter !== links.plus && Object.values(links).every(link => /^https:\/\/(?:www\.)?asaas\.com\/[a-z0-9/_-]+$/i.test(link || "")) ? links : null;
}

// Cada plano tem duas formas: vitalício (paga uma vez, vale para sempre: data simbólica no ano 9999) ou mensal (vale um mês).
const LIFETIME_UNTIL = Date.UTC(9999, 11, 31);
function addMonth(from) {
  const date = new Date(from), day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth()+1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day,lastDay));
  return date.getTime();
}
function supportRenewal(from, monthly = false) {
  return monthly ? addMonth(from) : LIFETIME_UNTIL;
}

const OWNER_NICKS = String(process.env.FFWS_OWNER_NICKS || "pedrow").split(",").map(n => n.trim().normalize("NFC").toLowerCase()).filter(Boolean);

// dono do site: tem todos os benefícios, mas sem selo de apoiador no perfil
const isOwnerAccount = account => !!account?.active && OWNER_NICKS.includes(String(account.nick || "").normalize("NFC").toLowerCase());
// contas com o selo do plano em outra cor (login, minúsculo)
const BADGE_TONES = { duipt: "blue" };
const badgeToneOf = account => BADGE_TONES[String(account?.nick || "").normalize("NFC").toLowerCase()] || undefined;
const {partnerMega}=require("./partner-accounts");
function activeSupportPlan(account, now = Date.now()) {
  if (partnerMega(account)) return "mega";
  // conta do dono do site: todos os benefícios, sem precisar registrar pagamento
  if (account?.active && OWNER_NICKS.includes(String(account.nick || "").normalize("NFC").toLowerCase())) return "mega";
  const support = account?.support ?? (process.env.FFWS_SANDBOX === "1" ? account?.testSupport : null);
  if (!account?.active || !account.custom || !support || !Object.hasOwn(plans, support.plan)) return null;
  return Number.isSafeInteger(support.until) && support.until > now ? support.plan : null;
}

module.exports = { badgeToneOf, plans, activeSupportPlan, isOwnerAccount, pilotLinks, supportRenewal, LIFETIME_UNTIL, PLAN_TIERS, REROUTE_USES, planTier, STICKERS };
