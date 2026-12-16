import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Briefcase, Users, UserCheck, Megaphone, Layers, Sparkles, ChevronDown, Check } from 'lucide-react';
import { ROUTES } from '../../../constants/routes';
import useAuth from '../../Auth/Hooks/useAuth';
import PanelShell from '../../Panel/components/PanelShell';
import { PANEL_CONFIG } from '../../Panel/panelConfig';
import '../../Panel/Panel.css';
import '../Dashboard.css';
import useDashboard from '../Hooks/useDashboard';
import { ActivityChart, DistributionChart } from '../components/DashboardCharts';
const configs = {
 business:{title:'Business Dashboard',subtitle:'Track opportunities, leads and AI activity for your business.',cta:'+ New Campaign',to:ROUTES.campaignNew,stats:['Active Campaigns','Total Leads','Qualified Leads'],icons:[Megaphone,Users,UserCheck],activity:'Lead Activity',distribution:'Lead Distribution',labels:['Total Leads','Qualified Leads'],qualify:ROUTES.leadQualification},
 service_provider:{title:'Service Dashboard',subtitle:'Track matched opportunities, leads and AI activity.',cta:'+ New Service',to:ROUTES.serviceNew,stats:['Active Services','Total Leads','Qualified Leads'],icons:[Briefcase,Users,UserCheck],activity:'Opportunity Activity',distribution:'Opportunity Distribution',labels:['Discovered Matches','Qualified Leads'],qualify:ROUTES.serviceLeadQualification},
 admin:{title:'Admin Overview',subtitle:'Monitor platform performance, users and AI activity.',cta:'Manage AI Models',to:ROUTES.aiModelManagement,stats:['Active Users','Campaigns','AI Drafts'],icons:[Users,Megaphone,Layers],activity:'Platform Activity',distribution:'User Distribution',labels:['Business','Service']}
};
// Card destinations follow the existing role-protected routes.
const statRoutes = {
 business: [ROUTES.campaigns, ROUTES.dataEnrichment, ROUTES.leadQualification],
 service_provider: [ROUTES.services, ROUTES.opportunities, ROUTES.serviceLeadQualification],
 admin: [ROUTES.adminUsers, ROUTES.adminCampaigns, ROUTES.adminPromotionalContent],
};
const fmt = n => n == null ? '—' : n.toLocaleString();
function StatCard({ label, value, Icon, to }) {
 const content = <><Icon size={24} aria-hidden="true"/><div><p>{label}</p><strong>{fmt(value)}</strong></div></>;
 return to ? <Link className="gtmd-card gtmd-stat gtmd-stat-link" to={to}>{content}</Link> : <section className="gtmd-card gtmd-stat" title="Detail page is not available yet">{content}</section>;
}
function DateRangePicker({ days, onChange }) {
 const [open, setOpen] = useState(false);
 const root = useRef(null);
 const trigger = useRef(null);
 useEffect(() => {
  if (!open) return;
  const close = event => { if (!root.current?.contains(event.target)) setOpen(false); };
  document.addEventListener('pointerdown', close);
  return () => document.removeEventListener('pointerdown', close);
 }, [open]);
 return <div className="gtmd-picker" ref={root} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }} onKeyDown={event => { if (event.key === 'Escape' && open) { event.preventDefault(); setOpen(false); trigger.current?.focus(); } }}>
  <button type="button" ref={trigger} className="gtmd-picker-trigger" aria-label={`Dashboard date range: Last ${days} days`} aria-expanded={open} onClick={() => setOpen(value => !value)}>Last {days} days <ChevronDown size={16}/></button>
  {open && <div className="gtmd-picker-options" role="group" aria-label="Date ranges">{[7,30,90].map(n => <button type="button" key={n} aria-pressed={days === n} onClick={() => { onChange(n); setOpen(false); trigger.current?.focus(); }}>Last {n} days {days === n && <Check size={16}/>}</button>)}</div>}
 </div>;
}
export default function DashboardPage(){
 const {user,logout}=useAuth(); const navigate=useNavigate(); const [days,setDays]=useState(30); const role=user?.role; const config=configs[role]; const {data,loading,error,retry}=useDashboard(days,user?._id || user?.id);
 if(!config) return null;
 const admin=role==='admin';
 return <PanelShell config={PANEL_CONFIG[role]} user={user} onLogout={async()=>{await logout();navigate(ROUTES.home,{replace:true});}}><div className="gtmd"><header><h1>{config.title}</h1><p>{config.subtitle}</p></header><div className="gtmd-controls"><DateRangePicker days={days} onChange={setDays}/><Link className="gtmd-cta" to={config.to}>{config.cta}</Link></div>{loading?<p role="status">Loading dashboard…</p>:error?<div role="alert" className="gtmd-card">{error}<button onClick={retry}>Retry</button></div>:data&&<><div className="gtmd-stats">{config.stats.map((label,i)=>{const Icon=config.icons[i];return <StatCard key={label} label={label} value={data.stats[i]} Icon={Icon} to={statRoutes[role][i]}/>})}</div><div className="gtmd-charts"><ActivityChart title={config.activity} values={data.activity} labels={config.labels}/><DistributionChart title={config.distribution} values={data.distribution} labels={admin?config.labels:['New','Existing']}/></div>{admin?<section className="gtmd-card"><h2>AI Usage Overview</h2><div className="gtmd-table"><table><thead><tr><th>Feature</th><th>Requests</th><th>Success</th></tr></thead><tbody>{['AI Recommendations','Lead Qualification','Promotional Content','Opportunity Discovery'].map((label,i)=><tr key={label}><td>{label}</td><td>{fmt(data.usage[i].requests)}</td><td>{data.usage[i].success==null?'—':`${data.usage[i].success}%`}</td></tr>)}</tbody></table></div><small>— means tracking is unavailable or no requests have been recorded.</small></section>:<section className="gtmd-card gtmd-recs"><h2><Sparkles size={23}/> AI Recommendations</h2><div><p>{data.pending} high-fit leads are ready for review.</p><Link to={config.qualify}>Review Qualified Leads →</Link></div><div><p>{data.drafts==null?'Promotional content draft tracking is not connected.':`${data.drafts} promotional content drafts are awaiting approval.`}</p>{(role==='business'?ROUTES.promotionalContent:ROUTES.servicePromotionalContent)&&<Link to={role==='business'?ROUTES.promotionalContent:ROUTES.servicePromotionalContent}>Review Content →</Link>}</div></section>}</>}</div></PanelShell>;
}
