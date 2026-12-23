import { businessContentTypes, businessPromoService } from '../../PromotionalContent/Services/businessPromoService';
export { roles, roleLabel, resolvePrompt } from '../../PromotionalContent/Services/promoDemo';

export const types = businessContentTypes;
export const typesForRole = () => types;
export function defaultConfig(role, type) {
  const service = role === 'service_provider';
  return {
    role, type,
    systemPrompt: service
      ? 'Write professional, audience-specific promotional content grounded in the saved service listing and provider profile. Use truthful service information and a clear call to action.'
      : 'Write professional, audience-specific promotional content grounded in the saved campaign. Use truthful product information and a clear call to action.',
    userPrompt: `Create a compelling ${type.toLowerCase()} for {{saved_context}} using the ${service ? 'service offering, target market, provider skills and opportunity and lead insights' : 'campaign objective, audience, recommendation and lead insights'}. Include a visual direction, headline, caption and call to action.` + (type === 'Reel' ? ' Plan three five-second vertical scenes for the hook, benefit and call to action.' : ''),
    allowEdit: true, allowReset: true, version: 1,
  };
}

export async function loadConfig(role, type) {
  return { ...await businessPromoService.config(type, role), role };
}

export async function persistConfig(config) {
  const { systemPrompt, userPrompt, allowEdit, allowReset, version } = config;
  return { ...await businessPromoService.saveConfig(config.type, { systemPrompt, userPrompt, allowEdit, allowReset, version }, config.role), role: config.role };
}

export const loadRules = () => businessPromoService.policy();
export async function persistRules(rules) {
  const { claims, spam, approval, format, daily, globalDaily, regeneration, version } = rules;
  return businessPromoService.savePolicy({ claims, spam, approval, format, daily: Number(daily),
    globalDaily: Number(globalDaily), regeneration: Number(regeneration), version });
}
export const loadLogs = () => businessPromoService.logs();
