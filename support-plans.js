"use strict";

const plans = {
  supporter: { name: "Apoiador", cents: 500 },
  plus: { name: "Apoiador Plus", cents: 1000 }
};

function pilotLinks(env = process.env) {
  if (env.FFWS_SUPPORT_PILOT !== "1") return null;
  const links = {supporter:env.ASAAS_APOIADOR_LINK,plus:env.ASAAS_APOIADOR_PLUS_LINK};
  return links.supporter !== links.plus && Object.values(links).every(link => /^https:\/\/(?:www\.)?asaas\.com\/[a-z0-9/_-]+$/i.test(link || "")) ? links : null;
}

function supportRenewal(from) {
  const date = new Date(from), day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth()+1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day,lastDay));
  return date.getTime();
}

function activeSupportPlan(account, now = Date.now()) {
  const support = account?.support ?? (process.env.FFWS_SANDBOX === "1" ? account?.testSupport : null);
  if (!account?.active || !account.custom || !support || !Object.hasOwn(plans, support.plan)) return null;
  return Number.isSafeInteger(support.until) && support.until > now ? support.plan : null;
}

module.exports = { plans, activeSupportPlan, pilotLinks, supportRenewal };
