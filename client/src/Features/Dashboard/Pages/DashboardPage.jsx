import { useState, useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Briefcase, Users, UserCheck, Megaphone, Layers, Sparkles, ChevronDown, Check } from 'lucide-react';
import { ROUTES } from '../../../constants/routes';
import useAuth from '../../Auth/Hooks/useAuth';
import PanelShell from '../../Panel/components/PanelShell';
import { PANEL_CONFIG } from '../../Panel/panelConfig';
import '../../Panel/Panel.css';
import '../Dashboard.css';
import useDashboard from '../Hooks/useDashboard';
import { DASHBOARD_RANGES } from '../Services/dashboard.service';
import { ActivityChart, DistributionChart } from '../components/DashboardCharts';
const configs = {
 business:{title:'Business Dashboard',subtitle:'Track opportunities, leads and AI activity for your business.',cta:'+ New Campaign',to:ROUTES.campaignNew,stats:['Active Campaigns','Total Leads','Qualified Leads'],icons:[Megaphone,Users,UserCheck],activity:'Lead Activity',distribution:'Lead Distribution',labels:['Total Leads','Qualified Leads'],qualify:ROUTES.leadQualification},
 service_provider:{title:'Service Dashboard',subtitle:'Track matched opportunities, leads and AI activity.',cta:'+ New Service',to:`${ROUTES.serviceNew}?fresh=1`,stats:['Active Services','Total Leads','Qualified Leads'],icons:[Briefcase,Users,UserCheck],activity:'Opportunity Activity',distribution:'Opportunity Distribution',labels:['Discovered Matches','Qualified Leads'],qualify:ROUTES.serviceLeadQualification},
 admin:{title:'Admin Overview',subtitle:'Monitor platform performance, users and AI activity.',cta:'Manage AI Models',to:ROUTES.aiModelManagement,stats:['Active Users','Campaigns','Promotional Drafts'],icons:[Users,Megaphone,Layers],activity:'Platform Activity',distribution:'User Distribution',labels:['Business','Service']}
};
// Card destinations follow the existing role-protected routes.
const statRoutes = {
 business: [`${ROUTES.campaigns}?from=dashboard`, `${ROUTES.dataEnrichment}?from=dashboard&view=history`, `${ROUTES.leadQualification}?from=dashboard&view=history`],
 service_provider: [`${ROUTES.services}?from=dashboard`, `${ROUTES.opportunities}?from=dashboard&stage=history`, `${ROUTES.serviceLeadQualification}?from=dashboard&view=history`],
 admin: [null, null, `${ROUTES.adminPromotionalContent}?from=dashboard`],
};
const fmt = n => n == null ? '—' : n.toLocaleString();
function StatCard({ label, value, Icon, to }) {
 const content = <><Icon size={24} aria-hidden="true"/><div><p>{label}</p><strong>{fmt(value)}</strong></div></>;
 return to ? <Link className="gtmd-card gtmd-stat gtmd-stat-link" to={to}>{content}</Link> : <section className="gtmd-card gtmd-stat">{content}</section>;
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
  {open && <div className="gtmd-picker-options" role="group" aria-label="Date ranges">{DASHBOARD_RANGES.map(n => <button type="button" key={n} aria-pressed={days === n} onClick={() => { onChange(n); setOpen(false); trigger.current?.focus(); }}>Last {n} days {days === n && <Check size={16}/>}</button>)}</div>}
 </div>;
}
export default function DashboardPage() {
  const { user, logout } = useAuth();
  const role = user?.role;
  const owner = user?._id || user?.id;
  if (!configs[role] || !owner) return null;
  return <DashboardWorkspace key={`${role}:${owner}`} user={user} owner={owner} role={role} logout={logout}/>;
}

function DashboardWorkspace({ user, owner, role, logout }) {
  const navigate = useNavigate();
  const location = useLocation();
  const storageKey = `gtm:dashboard:range:${role}:${owner}`;
  const [days, setDays] = useState(() => {
    try {
      const saved = Number(sessionStorage.getItem(storageKey));
      return DASHBOARD_RANGES.includes(saved) ? saved : 30;
    } catch { return 30; }
  });
  const config = configs[role];
  const [logoutError, setLogoutError] = useState("");
  const { data, loading, error, status, retry } = useDashboard(days, owner, role);
  const admin = role === 'admin';

  function chooseRange(value) {
    if (!DASHBOARD_RANGES.includes(value)) return;
    setDays(value);
    try { sessionStorage.setItem(storageKey, String(value)); } catch { /* Storage may be unavailable. */ }
  }

  async function handleLogout(destination = ROUTES.home) {
    await logout();
    navigate(destination, { replace: true });
  }

  return <PanelShell config={PANEL_CONFIG[role]} user={user} onLogout={() => handleLogout()}>
    <div className="gtmd" data-dashboard-role={role}>
      <header><h1>{config.title}</h1><p>{config.subtitle}</p></header>
      {(location.state?.syncWarning || location.state?.notice) &&
        <p className="gtmd-card" role="status">{location.state.syncWarning || location.state.notice}</p>}
      <div className="gtmd-controls">
        <DateRangePicker days={days} onChange={chooseRange}/>
        <Link className="gtmd-cta" to={config.to} state={role === 'service_provider' ? { fromDashboard: true } : undefined}>{config.cta}</Link>
      </div>
      {loading ? <p role="status">Loading dashboard…</p> : error ?
        <div role="alert" className="gtmd-card gtmd-error">
          <p>{error}</p>
          {logoutError && <p>{logoutError}</p>}
          {status === 401 ? <button onClick={() => handleLogout(ROUTES.login).catch((err) => setLogoutError(err.message || "Could not log out. Please try again."))}>Sign in again</button> : <button onClick={retry}>Retry</button>}
        </div> : data && <>
          <div className="gtmd-stats">
            {config.stats.map((label, i) => <StatCard key={label} label={label} value={data.stats[i]} Icon={config.icons[i]} to={statRoutes[role][i]}/>)}
          </div>
          <div className="gtmd-charts">
            <ActivityChart title={config.activity} values={data.activity} labels={config.labels}/>
            <DistributionChart title={config.distribution} values={data.distribution} labels={admin ? config.labels : ['New', 'Existing']}
              description={admin ? 'Active business and service accounts' : role === 'business'
                ? `Leads collected in the last ${days} days vs earlier records` : `Matches discovered in the last ${days} days vs earlier records`}
              showCounts={!admin}/>
          </div>
          {admin ? <section className="gtmd-card">
            <h2>AI Usage Overview</h2>
            <div className="gtmd-table"><table><thead><tr><th>Feature</th><th>Requests</th><th>Success</th></tr></thead>
              <tbody>{['AI Recommendations', 'Lead Qualification', 'Promotional Content', 'Opportunity Discovery'].map((label, i) =>
                <tr key={label}><td>{label}</td><td>{fmt(data.usage[i].requests)}</td><td>{data.usage[i].success == null ? '—' : `${data.usage[i].success}%`}</td></tr>)}</tbody></table></div>
            <small>— indicates no requests recorded in this date range.</small>
          </section> : <section className="gtmd-card gtmd-recs">
            <h2><Sparkles size={23}/> AI Recommendations</h2>
            <div><p>{fmt(data.pending)} high-fit leads are ready for review.</p><Link to={`${config.qualify}?from=dashboard&view=review`}>Review Qualified Leads →</Link></div>
            <div><p>{fmt(data.drafts)} promotional content drafts are awaiting approval.</p><Link to={role === 'business' ? ROUTES.promotionalContent : ROUTES.servicePromotionalContent}>Review Content →</Link></div>
          </section>}
        </>}
    </div>
  </PanelShell>;
}
