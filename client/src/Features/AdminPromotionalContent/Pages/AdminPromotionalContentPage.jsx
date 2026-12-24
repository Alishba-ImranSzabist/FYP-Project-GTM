import DashboardBackLink from '../../Dashboard/components/DashboardBackLink';
import { PromoShell, Steps, Modal } from '../../PromotionalContent/components/PromoCommon';
import { tabs } from '../constants/adminPromotionalConstants';
import useAdminPromotionalContent from '../Hooks/useAdminPromotionalContent';
import AdminPromoOverview from '../components/AdminPromoOverview';
import AdminPromptConfiguration from '../components/AdminPromptConfiguration';
import AdminContentRules from '../components/AdminContentRules';
import AdminGenerationLogs from '../components/AdminGenerationLogs';
import '../AdminPromotionalContent.css';
export default function AdminPromotionalContentPage() {
  const state = useAdminPromotionalContent();
  const { tab, setTab, notice, setNotice, detail, setDetail, logsLoading, logsError, reloadLogs } = state;
  const titles = ['Promotional Content Management', 'Prompt Configuration', 'Content Quality & Rules', 'Content Generation Logs'];
  const logTab = tab === 0 || tab === 3;
  const showLogs = logTab && !logsLoading && !logsError;

  return <PromoShell role="admin">
    <DashboardBackLink/>
    <h1>{titles[tab]}</h1>
    <p>Monitor generation by role and content type.</p>
    <Steps labels={tabs} active={tab} onChange={index => { setTab(index); setNotice(''); }}/>
    <p className="pc-demo">Business and Service Provider prompt configurations and generation logs are stored on the server. Both roles share the daily image and neuron budget.</p>
    {notice && <p role="status" className="pc-notice">{notice}</p>}
    {logTab && logsLoading && <p role="status">Loading generation logs…</p>}
    {logTab && logsError && <div className="pc-row">
      <p role="alert">{logsError}</p>
      <button onClick={reloadLogs}>Reload generation logs</button>
    </div>}
    {tab === 0 && showLogs && <AdminPromoOverview {...state}/>}
    {tab === 1 && <AdminPromptConfiguration {...state}/>}
    {tab === 2 && <AdminContentRules {...state}/>}
    {tab === 3 && showLogs && <AdminGenerationLogs {...state}/>}
    {detail && <Modal title={detail.title} onClose={() => setDetail(null)}><p className="pc-pre">{detail.text}</p></Modal>}
  </PromoShell>;
}
