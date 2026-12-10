import { serviceDemoLeads, demoScan } from '../../ServiceLeadQualification/Services/serviceDemoLeads.js';
import { previewLead, approve } from '../../ServiceLeadQualification/Services/serviceQualificationStore.js';
export function addPipelineDemo(store) {
  const id='pipeline-demo-run';
  if(store.history.some(run=>run.id===id)) return store;
  const leads=serviceDemoLeads.slice(0,3).map(previewLead);
  const run={id,campaignId:demoScan.id,title:demoScan.service.name,createdAt:new Date().toISOString(),leads};
  let next={...store,history:[run,...store.history]};
  for(const lead of leads) next=approve(next,id,lead.id);
  const stages=['Qualified','Contacted','Responded'];
  return {...next,pipeline:next.pipeline.map(lead=>lead.demo && lead.campaign===run.title && leads.some(item=>item.id===lead.id) && !store.pipeline.some(item=>item.key===lead.key)?{...lead,stage:stages[leads.findIndex(item=>item.id===lead.id)]}:lead)};
}
