import { useEffect, useRef } from 'react';
import '../../LeadQualification/LeadDetailsDialog.css';
import { X, Check, Mail, Phone, User, MapPin } from 'lucide-react';
import { criteria, weights } from '../Services/serviceQualificationStore';
import { SafeLink } from './ServiceLeadTable';
import { QUALIFIED_MIN_SCORE } from '../../LeadQualification/Services/qualificationPolicy';

const verificationLabel = (status, kind = 'email') => kind === 'whatsapp' ? ({
  registered: 'WhatsApp account found', not_registered: 'Not on WhatsApp', unknown: 'WhatsApp check inconclusive',
  not_configured: 'WhatsApp verifier not configured', access_denied: 'WhatsApp check blocked by Apify permissions',
  skipped_missing_country_code: 'WhatsApp check skipped: country code is missing',
})[status] || status : ({
  valid: 'Mailbox verified', invalid: 'Invalid email', accept_all: 'Catch-all domain. This mailbox is unconfirmed.',
  mailbox_unconfirmed: 'Email account found. Mailbox is unconfirmed.', do_not_mail: 'Do not email',
  disposable: 'Disposable email', unknown: 'Email check inconclusive', pending: 'Email check pending',
  claimed_email: 'Email owner requested no processing', not_configured: 'Email verifier not configured', invalid_format: 'Email format is invalid',
})[status] || status;

export default function ServiceLeadDetails({ lead, onClose, onApprove, onReject, actionsDisabled = false, decisionError }) {
  const ref = useRef(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const breakdown = lead.criteriaEvidence || criteria.map((criterion, index) => ({
    criterion, points: lead.scores?.[index] || 0,
    rating: weights[index] ? Math.round((lead.scores?.[index] || 0) * 100 / weights[index]) : 0,
    evidence: '',
  }));
  return <dialog ref={ref} className="slq-dialog lead-details-dialog" aria-labelledby="slq-details-title" onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="slq-row lead-details-dialog__header"><h2 id="slq-details-title">Lead Details</h2><button className="slq-btn" aria-label="Close details" onClick={onClose}><X size={18}/></button></header>
    <div className="lead-details-dialog__body" tabIndex={0} role="region" aria-label="Lead information">
      <h3>{lead.name}</h3><p><MapPin size={15}/> {lead.location || 'Unknown location'}</p>
      <div className="slq-score"><small>AI qualification score</small><h2>{lead.score}% · {lead.status}</h2>
        <p>Reachability: {lead.contactReadiness || 'Not assessed'}</p></div>
      <h3>Score breakdown</h3>{breakdown.map((item) => <div className="slq-meter lead-details-dialog__meter" key={item.criterion}>
        <span>{item.criterion}</span><progress max="100" value={item.rating}/><strong>{item.points} pts</strong>
        {item.evidence && <small>{item.evidence}</small>}</div>)}
      <h3>Qualification reasoning</h3><p>{lead.rationale || 'AI qualification reasoning is not available.'}</p>
      <h3>Contact information</h3><p><User size={15}/> {lead.contact?.name || 'Not available'}</p>
      <p><Mail size={15}/> {lead.contact?.email || lead.sourceDetails?.email || 'Not available'}</p>
      {lead.contactVerification?.emails?.map((item, index) => <p key={`${item.emailKey || item.email}-${index}`}><small>{item.email || 'Email withheld'}: {verificationLabel(item.status)}{item.provider && ` (${item.provider})`}</small>{item.reason && <><br/><small>{item.reason}</small></>}</p>)}
      {(lead.phones?.length?lead.phones:[lead.contact?.mobile&&{number:lead.contact.mobile,source:lead.contact.mobileSource||'Mobile'},lead.contact?.phone&&{number:lead.contact.phone,source:lead.contact.phoneSource||'Phone'},lead.sourceDetails?.phone&&{number:lead.sourceDetails.phone,source:lead.sourceDetails.phoneSource||'Public listing'}].filter(Boolean).filter((phone,index,all)=>all.findIndex(item=>item.number===phone.number)===index)).map((phone, index) => <p key={phone.key || index}><Phone size={15}/> {phone.number} · {phone.source}{phone.whatsappStatus && <><br/><small>{verificationLabel(phone.whatsappStatus, 'whatsapp')}{phone.whatsappProvider && ` (${phone.whatsappProvider})`}</small>{phone.whatsappCheckReason && <><br/><small>{/^busy$/i.test(phone.whatsappCheckReason.trim()) ? 'WhatsApp verification provider was busy. Try again later.' : phone.whatsappCheckReason.replace(/^BUSY\. /i, 'WhatsApp verification provider was busy. ')}</small></>}</>}</p>)}
      <h3>Supporting evidence</h3><p><SafeLink url={lead.sourceUrl}>Original source</SafeLink></p>
      <p><SafeLink url={lead.companyWebsite}>Company website</SafeLink></p>
      {decisionError && <p role="alert">{decisionError}</p>}
      {lead.decision === 'Pending' && lead.status !== 'Qualified' && <p>Approval requires a score of {QUALIFIED_MIN_SCORE}% or higher.</p>}
      {lead.decision === 'Pending' ? <div className="slq-row lead-details-dialog__actions">
        <button className="slq-btn" disabled={actionsDisabled} onClick={onReject}>Reject lead</button>
        <button className="slq-btn slq-primary" disabled={actionsDisabled || lead.status !== 'Qualified'} onClick={onApprove}>
          <Check size={16}/> Approve lead & add to Matched Leads</button>
      </div> : <p className="slq-notice" role="status">{lead.decision === 'Approved' ? 'Lead approved. Review it in Matched Leads.' : 'Lead rejected.'}</p>}
    </div>
  </dialog>;
}
