// Frontend-only adapter. Replace with authenticated API calls for production.
import { campaignService } from '../../Campaigns/Services/campaign.service';
import { serviceListingService } from '../../ServiceListings/Services/serviceListing.service';
export const roles = ['business', 'service_provider'];
export const types = ['Advertisement', 'Post', 'Reel'];
export const roleLabel = r => r === 'business' ? 'Business' : 'Service';
export const defaultConfig = (role, type) => ({ role, type, systemPrompt: 'Follow platform content rules. Use authorized saved information. Do not invent offers or claims.', userPrompt: `Generate a professional promotional ${type.toLowerCase()} for {{saved_context}}. Use saved audience and objectives. ${type === 'Reel' ? 'Include a hook, script and storyboard.' : 'Include a headline, caption, hashtags and call to action.'}`, allowEdit: true, allowReset: true, version: 1 });
const read = (key, fallback) => { try {
    return JSON.parse(localStorage.getItem('gtm:promo:' + key)) ?? fallback;
}
catch {
    return fallback;
} };
const write = (key, value) => { localStorage.setItem('gtm:promo:' + key, JSON.stringify(value)); return value; };
export const configKey = (r, t) => `${r}:${t}`;
export const getConfig = (r, t) => ({ ...defaultConfig(r, t), ...read('config', {})[configKey(r, t)] });
export function saveConfig(c) { return write('config', { ...read('config', {}), [configKey(c.role, c.type)]: c }); }
export const getRules = () => read('rules', { claims: true, spam: true, approval: true, format: true, reel: true, daily: 20, regeneration: 5 });
export const saveRules = r => write('rules', r);
export const getHistory = key => read('history:' + key, []).map(item => item.status === 'Scheduled' ? { ...item, status: 'Approved' } : item);
export const getDownloadedIds = key => read('downloads:' + key, []);
export const recordDownload = (key, id) => write('downloads:' + key, [...new Set([...getDownloadedIds(key), id])]);
export const saveContent = (key, item) => write('history:' + key, [item, ...getHistory(key).filter(x => x.id !== item.id)]);
export const getLogs = () => read('logs', []);
export const addLog = log => write('logs', [log, ...getLogs()].slice(0, 500));
export const uid = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
export const demoSources = r => r === 'business' ? [{ id: 'demo-campaign', name: 'Summer Product Launch', description: 'Skincare collection' }, { id: 'demo-brand', name: 'Brand Awareness' }] : [{ id: 'demo-service', name: 'Web Development', description: 'Responsive websites' }, { id: 'demo-seo', name: 'SEO Services' }];
export async function loadSources(role) { const api = role === 'business' ? campaignService : serviceListingService; const field = role === 'business' ? 'campaigns' : 'services'; let items = []; for (let page = 1; page <= 100; page++) {
    const result = await api.list({ page, limit: 20 });
    items.push(...(result[field] || []));
    if (page >= Number(result.pages || 1))
        break;
} return items.map(x => ({ ...x, id: String(x.id || x._id), name: x.name || 'Untitled' })); }
export const resolvePrompt = (config, source) => config.userPrompt.replaceAll('{{saved_context}}', source?.name || 'the selected item');
export function generateDemo({ role, source, type, prompt, version = 1, rootId, owner }) { const name = source.name; const headline = version % 2 === 0 ? `Discover ${name}` : `Explore ${name}`; return { id: uid(), rootId: rootId || uid(), owner, role, sourceId: source.id, sourceName: name, campaign_id: role === 'business' ? source.id : null, service_id: role === 'service_provider' ? source.id : null, type, platform: 'Unspecified', headline, caption: `${headline}. Find out more about what we offer.`, hashtags: '#DiscoverMore #GTM', cta: 'Learn more', hook: `Looking for ${name}?`, script: `Introduce ${name}, show relevant details, invite viewers to learn more.`, storyboard: 'Scene 1: Introduction\nScene 2: Showcase\nScene 3: Call to action', prompt, promptVersion: getConfig(role, type).version, version, status: 'Draft', createdAt: new Date().toISOString() }; }
