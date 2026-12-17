"use strict";

const plans = {
  supporter: { name: "Apoiador", cents: 1000 },
  plus: { name: "Apoiador Plus", cents: 2500 }
};

function pilotLinks(env = process.env) {
  if (env.FFWS_SUPPORT_PILOT !== "1") return null;
  const links = {supporter:env.ASAAS_APOIADOR_LINK,plus:env.ASAAS_APOIADOR_PLUS_LINK};
  return links.supporter !== links.plus && Object.values(links).every(link => /^https:\/\/(?:www\.)?asaas\.com\/[a-z0-9/_-]+$/i.test(link || "")) ? links : null;
}

// Planos vitalícios: pagou uma vez, vale para sempre (data simbólica no ano 9999).
const LIFETIME_UNTIL = Date.UTC(9999, 11, 31);
function supportRenewal() {
  return LIFETIME_UNTIL;
}

function activeSupportPlan(account, now = Date.now()) {
  const support = account?.support ?? (process.env.FFWS_SANDBOX === "1" ? account?.testSupport : null);
  if (!account?.active || !account.custom || !support || !Object.hasOwn(plans, support.plan)) return null;
  return Number.isSafeInteger(support.until) && support.until > now ? support.plan : null;
}

module.exports = { plans, activeSupportPlan, pilotLinks, supportRenewal, LIFETIME_UNTIL };
