import { startQualificationQa } from './qualificationQaHarness.js';

export async function startPipelineQa(options) {
  const qa = await startQualificationQa(options);
  try {
    const { Campaign } = await import('../campaigns/campaign.model.js');
    const { ServiceListing } = await import('../serviceListings/serviceListing.model.js');
    const { BusinessLeadQualificationRun, ServiceLeadQualificationRun } = await import('./leadQualification.models.js');
    const { business, service, other, admin, campaign, listing, job, scan } = await qa.seed();
    const emptyCampaign = await Campaign.create({ userId: business._id, name: 'Empty campaign QA', status: 'draft' });
    const emptyService = await ServiceListing.create({ userId: service._id, name: 'Empty service QA', status: 'active', category: 'video_editing' });
    const otherService = await qa.User.create({ role: 'service_provider', fullName: 'Other Service QA', email: 'other-service-pipeline@example.invalid', password: 'Cedar#River27', isEmailVerified: true });
    const workspaces = [
      { role: 'Business', actor: business, wrongRole: service, otherOwner: other, context: campaign, empty: emptyCampaign, source: job, Run: BusinessLeadQualificationRun, endpoint: '/lead-pipeline', contextList: 'campaigns', param: 'campaignId', title: 'Lead Pipeline' },
      { role: 'Service', actor: service, wrongRole: business, otherOwner: otherService, context: listing, empty: emptyService, source: scan, Run: ServiceLeadQualificationRun, endpoint: '/matched-leads', contextList: 'services', param: 'serviceId', title: 'Matched Leads' },
    ];
    for (const scope of workspaces) {
      const makeLead = (id, name, score, decision, location = 'Lahore') => ({
        sourceLeadId: id, lead: { name: `${name} ${scope.role} QA`, organizationName: 'QA Studio', location, sourceDetails: { email: `${id}@example.invalid` } },
        score, status: score >= 70 ? 'Qualified' : 'Not Qualified', decision, contactReadiness: 'Needs contact details',
      });
      const base = { userId: scope.actor._id, role: scope.role, sourceRunId: scope.source._id, contextId: scope.context._id, title: scope.context.name, model: 'auto', status: 'completed' };
      const run = await scope.Run.create({ ...base, leads: [makeLead('alpha', 'Alpha', 88, 'Pending'), makeLead('bravo', 'Bravo', 79, 'Pending', 'Islamabad'), makeLead('review', 'Review only', 97, 'Pending'), makeLead('rejected', 'Rejected', 95, 'Rejected'), makeLead('legacy-low', 'Legacy low', 32, 'Approved')] });
      for (const leadId of ['alpha', 'bravo']) await qa.call(scope.actor, `/runs/${run.id}/leads/${leadId}/decision`, 'PATCH', { decision: 'Approved' });
      Object.assign(scope, { run, path: `${scope.endpoint}/${scope.context.id}`, emptyPath: `${scope.endpoint}/${scope.empty.id}`, createNewApproval: name => scope.Run.create({ ...base, leads: [makeLead('alpha', name, 91, 'Approved')] }) });
    }
    return { ...qa, workspaces, admin };
  } catch (error) {
    await qa.close();
    throw error;
  }
}
