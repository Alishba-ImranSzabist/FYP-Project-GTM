export const criteria = ['Service fit','Client fit','Service demand','Location relevance','Contact completeness'];
export const weights = [30,25,20,15,10];
import { QUALIFIED_MIN_SCORE, REVIEW_MIN_SCORE } from '../../LeadQualification/Services/qualificationPolicy.js';

export const statusFor = score => score >= QUALIFIED_MIN_SCORE ? 'Qualified' : score >= REVIEW_MIN_SCORE ? 'Needs Review' : 'Not Qualified';
export function previewLead(lead) {
  // Frontend preview only: unknown campaign relevance is not inferred from contact data.
  const contact = lead.contact || {}, source = lead.sourceDetails || {};
  const completeness = [contact.name, contact.email || source.email, lead.phones?.length, lead.companyWebsite].filter(Boolean).length;
  const scores = [24,20,14,lead.location ? 12 : 0,Math.round(completeness * 2.5)];
  if (lead.demo && !lead.location) { scores[0]=12; scores[1]=10; scores[2]=5; }
  const score = scores.reduce((a,b)=>a+b,0);
  return {...lead, scores, score, status: statusFor(score), decision:'Pending', stage:'Qualified'};
}
export const emptyStore = () => ({draft:null, history:[], pipeline:[]});
export const storageKey = user => `gtm:provider:qualification:${user?.id ?? user?._id ?? user?.email ?? 'session'}`;
export function readStore(key) { try { const data=JSON.parse(localStorage.getItem(key)); return data && Array.isArray(data.history) && Array.isArray(data.pipeline) ? data : emptyStore(); } catch {return emptyStore();} }
export function writeStore(key,data) { localStorage.setItem(key,JSON.stringify(data)); return data; }
export function approve(store, runId, leadId) {
  const run=store.history.find(r=>r.id===runId), lead=run?.leads.find(l=>l.id===leadId);
  if (!lead || lead.status!=='Qualified' || !Number.isFinite(lead.score) || lead.score<QUALIFIED_MIN_SCORE || lead.score>100 || lead.decision==='Rejected') return store;
  const key=JSON.stringify([run.campaignId,lead.id]);
  return {...store, history:store.history.map(r=>r.id===runId?{...r,leads:r.leads.map(l=>l.id===leadId?{...l,decision:'Approved'}:l)}:r), pipeline:store.pipeline.some(l=>l.key===key)?store.pipeline:[...store.pipeline,{...lead,key,campaign:run.title,decision:'Approved'}]};
}
