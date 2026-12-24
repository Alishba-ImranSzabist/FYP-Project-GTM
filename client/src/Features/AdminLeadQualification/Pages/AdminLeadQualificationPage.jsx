import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Cpu, UserCheck } from 'lucide-react';
import useAuth from '../../Auth/Hooks/useAuth';
import PanelShell from '../../Panel/components/PanelShell';
import { PANEL_CONFIG } from '../../Panel/panelConfig';
import { ROUTES } from '../../../constants/routes';
import RecommendationPicker from '../../AIRecommendations/components/RecommendationPicker';
import '../../AIRecommendations/AIRecommendations.css';
import AdminQualificationOverview from '../components/AdminQualificationOverview';
import AdminQualificationSettings from '../components/AdminQualificationSettings';
import AdminQualificationLogs from '../components/AdminQualificationLogs';
import useAdminQualification from '../Hooks/useAdminQualification';
import '../AdminLeadQualification.css';

const views = ['overview', 'settings', 'logs'];
const periods = ['7', '14', '30'];

export default function AdminLeadQualificationPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = Math.max(0, views.indexOf(params.get('view')));
  const period = periods.includes(params.get('days')) ? params.get('days') : '30';
  const { settings, save, notice, runs, loading, saving, loadFailed, reload } = useAdminQualification(period);
  function setParam(name, value) {
    const next = new URLSearchParams(params);
    next.set(name, value);
    setParams(next);
  }
  const titles = ['Lead Qualification Overview', 'Qualification Settings', 'Qualification Activity Logs'];

  return <PanelShell config={PANEL_CONFIG.admin} user={user} onLogout={async () => {
    await logout();
    navigate(ROUTES.home, { replace: true });
  }}><main className="alqa-page">
    <div className="alqa-heading"><div><h1><UserCheck size={28}/> {titles[tab]}</h1>
      <p>Monitor and configure qualification across workspaces</p></div>
      {tab === 0 && <RecommendationPicker label="Period" value={period}
        options={periods.map((value) => ({ value, label: `Last ${value} days` }))}
        onChange={value => setParam('days', value)}/>}</div>
    <nav className="alqa-actions" aria-label="Qualification sections">
      {['Overview', 'Qualification Settings', 'Activity Logs'].map((name, index) => <button key={name}
        aria-current={tab === index ? 'page' : undefined} className={tab === index ? 'alqa-active' : ''}
        onClick={() => setParam('view', views[index])}>{name}</button>)}
    </nav>
    {notice && <p role="status">{notice}</p>}
    {loading && <p role="status">Loading saved qualification data…</p>}
    {loadFailed && <button onClick={reload} disabled={loading || saving}>Reload qualification data</button>}
    {tab === 0 && !loading && !loadFailed && <AdminQualificationOverview runs={runs}/>}
    {tab === 1 && !loading && !loadFailed && <AdminQualificationSettings settings={settings} save={save} saving={saving}
      draftKey={`gtm:admin-qualification:${user?.id || user?._id}`}/>}
    {tab === 2 && !loading && !loadFailed && <AdminQualificationLogs runs={runs}/>}
    <section className="alqa-card alqa-heading"><div><h2><Cpu size={20}/> AI Model Management</h2>
      <p>Qualification feature control</p>
      <label><input type="checkbox" checked={settings.enabled} disabled={loading || loadFailed || saving} onChange={(event) => save({ ...settings, enabled: event.target.checked })}/>
        {settings.enabled ? 'Enabled' : 'Disabled'}</label></div>
      <Link to={ROUTES.aiModelManagement}>Manage AI models</Link>
    </section>
  </main></PanelShell>;
}
