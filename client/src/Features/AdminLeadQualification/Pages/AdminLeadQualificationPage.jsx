import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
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

export default function AdminLeadQualificationPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState(0);
  const [period, setPeriod] = useState('30');
  const { settings, save, notice, runs, loading } = useAdminQualification(period);
  const titles = ['Lead Qualification Overview', 'Qualification Settings', 'Qualification Activity Logs'];

  return <PanelShell config={PANEL_CONFIG.admin} user={user} onLogout={async () => {
    await logout();
    navigate(ROUTES.home, { replace: true });
  }}><main className="alqa-page">
    <div className="alqa-heading"><div><h1><UserCheck size={28}/> {titles[tab]}</h1>
      <p>Monitor and configure qualification across workspaces</p></div>
      {tab === 0 && <RecommendationPicker label="Period" value={period}
        options={['7', '14', '30'].map((value) => ({ value, label: `Last ${value} days` }))}
        onChange={setPeriod}/>}</div>
    <nav className="alqa-actions" aria-label="Qualification sections">
      {['Overview', 'Qualification Settings', 'Activity Logs'].map((name, index) => <button key={name}
        aria-current={tab === index ? 'page' : undefined} className={tab === index ? 'alqa-active' : ''}
        onClick={() => setTab(index)}>{name}</button>)}
    </nav>
    {notice && <p role="status">{notice}</p>}
    {loading && <p role="status">Loading saved qualification data…</p>}
    {tab === 0 && <AdminQualificationOverview runs={runs}/>}
    {tab === 1 && <AdminQualificationSettings settings={settings} save={save}/>}
    {tab === 2 && <AdminQualificationLogs runs={runs}/>}
    <section className="alqa-card alqa-heading"><div><h2><Cpu size={20}/> AI Model Management</h2>
      <p>Qualification feature control</p>
      <label><input type="checkbox" checked={settings.enabled} onChange={(event) => save({ ...settings, enabled: event.target.checked })}/>
        {settings.enabled ? 'Enabled' : 'Disabled'}</label></div>
      <Link to={ROUTES.aiModelManagement}>Manage AI models</Link>
    </section>
  </main></PanelShell>;
}
