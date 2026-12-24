import {Fragment,useEffect,useState} from 'react';
import {Link,useNavigate} from 'react-router-dom';
import {ArrowLeft,ArrowRight,Check,Save,Sparkles,Search,Eye,History,Trash2,CheckCircle2,Clock3,XCircle} from 'lucide-react';
import useAuth from '../../Auth/Hooks/useAuth';
import PanelShell from '../../Panel/components/PanelShell';
import {PANEL_CONFIG} from '../../Panel/panelConfig';
import {ROUTES} from '../../../constants/routes';
import useConfirmation from '../../../Shared_Components/useConfirmation';
import {opportunitiesService} from '../../Opportunities/Services/opportunities.service';
import {recommendationApiService} from '../../AIRecommendations/Services/recommendationApi.service';
import useServiceQualificationStore from '../Hooks/useServiceQualificationStore';
import {criteria,readStore,storageKey} from '../Services/serviceQualificationStore';
import useBackgroundQualification from '../../LeadQualification/Hooks/useBackgroundQualification';
import {leadQualificationApi} from '../../LeadQualification/Services/leadQualificationApi.service';
import {readQualificationView,saveQualificationView} from '../../LeadQualification/Services/qualificationView';
import useQualificationStep from '../../LeadQualification/Hooks/useQualificationStep';
import {useDashboardOrigin} from '../../Dashboard/components/DashboardBackLink';
import ModelSelection from '../../AIRecommendations/components/ModelSelection';
import GeminiModelSelect from '../../AIRecommendations/components/GeminiModelSelect';
import {matchesScoreRange,qualificationBands,scoreBand} from '../../LeadQualification/Services/qualificationPolicy';
import RecommendationPicker from '../../AIRecommendations/components/RecommendationPicker';
import '../../AIRecommendations/AIRecommendations.css';
import ServiceLeadTable from '../components/ServiceLeadTable';
import ServiceLeadDetails from '../components/ServiceLeadDetails';
import '../ServiceLeadQualification.css';
export default function ServiceLeadQualificationPage(){
 const {user,logout}=useAuth(),navigate=useNavigate(); const {store,commit,error}=useServiceQualificationStore(user);
 const fromDashboard=useDashboardOrigin();
 const {confirm,confirmation}=useConfirmation();
 const workspaceKey=storageKey(user);
 const {execution,qualifying,start,forgetRun}=useBackgroundQualification(workspaceKey);
 const clearDraft=()=>{const saved=readStore(workspaceKey);if(saved.draft)commit({...saved,draft:null});};
  const viewKey=`gtm:service-lead-qualification:view:${user?.id||user?._id||user?.email||'session'}`;
 const [initialView]=useState(()=>readQualificationView(viewKey));
 const [step,setStep]=useQualificationStep(initialView.step,{firstStep:-1,phase:execution.phase,hasResult:!!execution.run});
 const [scans,setScans]=useState([]),[campaign,setCampaign]=useState(initialView.campaign||''),[leads,setLeads]=useState([]),[selected,setSelected]=useState(Array.isArray(initialView.selected)?initialView.selected:[]),[query,setQuery]=useState(initialView.query||''),[filter,setFilter]=useState(initialView.filter||'All'),[scoreFilter,setScoreFilter]=useState(()=>qualificationBands.some(band=>band.range===initialView.scoreFilter)?initialView.scoreFilter:'All'),[locationFilter,setLocationFilter]=useState(initialView.locationFilter||'All'),[runId,setRunId]=useState(initialView.runId||''),[detail,setDetail]=useState(null),[notice,setNotice]=useState(''),[loading,setLoading]=useState(true),[retry,setRetry]=useState(0),[history,setHistory]=useState([]);
 const latestRun=execution.run;
 const [savingDecision,setSavingDecision]=useState(false);
 const [decisionError,setDecisionError]=useState('');
 useEffect(()=>{let live=true;setLoading(true);(async()=>{try{let page=1,all=[],more=true;while(more){const r=await opportunitiesService.savedHistory(page++);all.push(...r.scans);more=r.hasMore;if(!live)return;}if(live)setScans(all);}catch(e){if(live)setNotice(e.message||'Could not load saved history.');}finally{if(live)setLoading(false);}})();return()=>{live=false;};},[retry]);
  useEffect(()=>{let live=true;leadQualificationApi.history().then(r=>{if(live)setHistory(r);}).catch(e=>{if(live)setNotice(e.message);});return()=>{live=false;};},[retry,execution.error,latestRun?.id]);
  useEffect(()=>{if(!campaign){setLeads([]);setLoading(false);return;}let live=true;setLoading(true);opportunitiesService.savedRun(campaign).then(r=>{if(live)setLeads(r.results);}).catch(e=>{if(live){setLeads([]);setNotice(e.message);}}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[campaign,retry]);
 const [model,setModel]=useState(initialView.model||'fast'),[aiModel,setAiModel]=useState(initialView.aiModel||'auto'),[aiModels,setAiModels]=useState([]),[modelOptionsError,setModelOptionsError]=useState(''),[style,setStyle]=useState(initialView.style||'balanced');
 useEffect(()=>{
   saveQualificationView(viewKey,{step,campaign,selected,query,filter,scoreFilter,locationFilter,runId,model,aiModel,style});
 },[viewKey,step,campaign,selected,query,filter,scoreFilter,locationFilter,runId,model,aiModel,style]);
 useEffect(()=>{let live=true;recommendationApiService.models().then(models=>{if(live)setAiModels(models);}).catch(e=>{if(live)setModelOptionsError(e.message||'AI model choices could not be loaded.');});return()=>{live=false;};},[]);
 const savedRuns=latestRun&&!history.some(r=>r.id===latestRun.id)?[latestRun,...history]:history;
 const run=savedRuns.find(r=>r.id===runId)??savedRuns[0];
 const chosen=leads.filter(l=>selected.includes(l.id));
 useEffect(()=>{
   if(execution.phase==='completed'&&latestRun&&step===1){
     setRunId(latestRun.id);
     setStep(2);
   }else if(execution.phase==='failed'&&step===1){
     setStep(0);
   }
 },[execution.phase,latestRun,step]);
 const selectionValid=!!campaign && !loading && chosen.length>0 && chosen.length<=100;
 const modelValid=model==='fast' && (aiModel==='auto'||aiModels.some(item=>item.id===aiModel)) && ['conservative','balanced','creative'].includes(style);
  async function qualify(){
   if(qualifying||!(selectionValid&&modelValid))return;
   setStep(1);
   setQuery('');
   setNotice('');
   const next=await start({runId:campaign,leadIds:chosen.map(lead=>lead.id),model:aiModel,style});
   if(next)clearDraft();
 }
 const matches=l=>[l.name,l.organizationName,l.location,l.contact?.email,l.contact?.name].join(' ').toLowerCase().includes(query.toLowerCase());const visible=leads.filter(matches);const results=(run?.leads||[]).filter(l=>matches(l)&&(filter==='All'||l.status===filter)&&matchesScoreRange(l.score,scoreFilter)&&(locationFilter==='All'||l.location===locationFilter)).sort((a,b)=>b.score-a.score);
 function saveDraft(){if(!(selectionValid&&modelValid)){setNotice('Select a saved item and at least one lead. Choose an enabled AI model.');return;}if(commit({...store,draft:{campaign,selected,model,aiModel,style}}))setNotice('Draft saved on this browser.');}
 function resume(){setModel(store.draft.model||"fast");setAiModel(store.draft.aiModel||store.draft.gemini||"auto");setStyle(store.draft.style||"balanced");if(campaign!==store.draft.campaign)setLeads([]);setCampaign(store.draft.campaign);setSelected(store.draft.selected);setStep(0);setNotice('Draft restored.');}
 function openRun(id){setRunId(id);setStep(2);setFilter('All');setScoreFilter('All');setLocationFilter('All');setQuery('');}
 async function deleteRun(id){if(qualifying)return;try{await leadQualificationApi.deleteRun(id);forgetRun(id);setHistory(items=>items.filter(item=>item.id!==id));if(run?.id===id){setRunId('');setStep(3);}setNotice('Qualification history removed.');}catch(e){setNotice(e.message||'Could not remove qualification history.');}}

 function confirmDeleteRun(id) {
   confirm({title:'Remove qualification run?',message:'Approved leads will stay in Matched Leads.',action:'Remove run'},()=>deleteRun(id));
 }

 async function decideLead(decision) {
   if(qualifying||savingDecision||run?.status!=='completed'||!detail)return;
   const current=run.leads.find(lead=>lead.id===detail.id);
   if(!current)return;
   if(current.decision!=='Pending'||(decision==='Approved'&&current.status!=='Qualified'))return;
   setSavingDecision(true);
   setDecisionError('');
   try {
     const updated=await leadQualificationApi.decide(run.id,current.id,decision);
     setHistory(items=>items.some(item=>item.id===updated.id)
       ? items.map(item=>item.id===updated.id?updated:item) : [updated,...items]);
     setDetail(lead=>lead?.id===current.id?updated.leads.find(item=>item.id===current.id):lead);
   } catch(error) {
     setDecisionError(error.message);
   } finally {
     setSavingDecision(false);
   }
 }
 return <PanelShell config={PANEL_CONFIG.service_provider} user={user} onLogout={async()=>{await logout();navigate(ROUTES.home,{replace:true});}} compactHeader><div className="slq-page"><Link className={fromDashboard?"slq-back slq-dashboard-back":"slq-back"} to={fromDashboard?ROUTES.dashboard:ROUTES.opportunities}><ArrowLeft size={16}/> {fromDashboard?"Back to Dashboard":"Back to Opportunity Discovery History"}</Link><h1>{step===-1?'AI Model & Recommendation Style':['Select Service & Opportunities','AI Lead Qualification','Qualified Leads','Lead History'][step]}</h1><p>Review saved service opportunities and manage qualification.</p><div className="slq-steps"><button className={step===-1?"active":""} onClick={()=>{setStep(-1);setQuery('');}}><span>1</span>AI Model</button>{['Service & Opportunities','Qualification','Review','Lead History'].map((s,i)=><Fragment key={s}><i aria-hidden="true" className={`slq-step-line${step>=i?' is-complete':''}`}/><button key={s} disabled={i===1&&!qualifying} className={step===i?'active':''} aria-current={step===i?'step':undefined} onClick={()=>{if(i===2&&run)setRunId(run.id);setStep(i);setQuery('');}}><span>{i<step&&i<3?<Check size={15}/>:i+2}</span>{s}</button></Fragment>)}</div>{(notice||error||execution.error)&&<p role="status" className="slq-notice">{error||notice||execution.error}</p>}
 {qualifying&&step!==1&&<div className="slq-notice slq-row">
   <span role="status">Qualification is running in the background.</span>
   <button className="slq-btn" type="button" onClick={()=>{setStep(1);setQuery('');}}>View progress</button>
 </div>}
 {execution.phase==='completed'&&latestRun&&(step!==2||run?.id!==latestRun.id)&&<div className="slq-notice slq-row"><span>Qualification complete.</span><button className="slq-btn" onClick={()=>openRun(latestRun.id)}>View latest results</button></div>}
 {step===-1&&<div className="air-page"><ModelSelection disabled={qualifying} value={model} onChange={setModel} styleValue={style} onStyleChange={setStyle} failoverEnabled={true} modelOptionsError={modelOptionsError} modelSelector={<GeminiModelSelect disabled={qualifying} models={aiModels} value={aiModel} onChange={setAiModel}/>}/><p>Model and style are saved with this setup and run. The selected model will be tried first, then enabled fallback models.</p><div className="slq-actions"><button className="slq-btn" disabled={qualifying||!store.draft} onClick={resume}>Resume draft</button><button className="slq-btn slq-primary" disabled={!modelValid||!aiModels.length} onClick={()=>{if(modelValid)setStep(0);}}>Continue <ArrowRight size={16}/></button></div></div>}
 {step===0&&<><section className="slq-card slq-row"><div className="slq-campaign-picker"><RecommendationPicker label="Select Service" disabled={qualifying} value={campaign} options={[{value:'',label:'Choose saved service scan'},...scans.map(s=>({value:String(s.id),label:`${s.service.name} · ${s.savedCount} saved`}))]} onChange={value=>{setCampaign(value);setLeads([]);setSelected([]);setQuery('');setNotice('');}}/></div><div className="slq-score"><strong>Service Details</strong><p>{leads.length} saved leads</p></div></section><section className="slq-card"><div className="slq-row"><h2>Saved Opportunities ({leads.length})</h2><label className="slq-search"><Search size={16}/><input placeholder="Search leads" value={query} onChange={e=>setQuery(e.target.value)}/></label></div>{loading?<p>Loading saved leads…</p>:<ServiceLeadTable selectionDisabled={qualifying} leads={visible} selected={selected} onSelect={id=>setSelected(s=>s.includes(id)?s.filter(x=>x!==id):[...s,id])} onAll={()=>setSelected(s=>visible.every(l=>s.includes(l.id))?s.filter(id=>!visible.some(l=>l.id===id)):[...new Set([...s,...visible.map(l=>l.id)])])}/>}<div className="slq-row"><span>{chosen.length} leads selected</span>{!selectionValid&&!loading&&<small role="status">{!campaign?'Select a saved service.':chosen.length>100?'Select at most 100 opportunities.':'Select at least one opportunity.'}</small>}<div className="slq-actions"><button className="slq-btn" onClick={()=>setRetry(r=>r+1)}>Refresh</button><button className="slq-btn" disabled={qualifying||!store.draft} onClick={resume}>Resume draft</button><button className="slq-btn" disabled={qualifying||!(selectionValid&&modelValid)} onClick={saveDraft}><Save size={16}/> Save draft</button><button className="slq-btn slq-primary" disabled={qualifying||!(selectionValid&&modelValid)} onClick={qualify} >Continue <ArrowRight size={16}/></button></div></div></section></>}
 {step===1&&<section className="slq-card slq-progress">
   <Sparkles size={38}/><h2>{execution.phase==='finishing'?'Qualification complete':'Analyzing selected leads…'}</h2>
   <p>AI is evaluating service fit and opportunity evidence.</p>
   <div className={`slq-progress-track${execution.phase==='finishing'?' is-complete':''}`} role="progressbar" aria-label="Lead qualification progress" {...(execution.phase==='finishing'?{'aria-valuenow':100}:{})}><span/></div>
   <strong>{execution.phase==='finishing'?'100%':'Checking contacts and evaluating leads…'}</strong>
   <h3>Qualification Criteria</h3><div className="slq-criteria">{criteria.map(c=><div key={c}>{c}</div>)}</div>
   <button className="slq-btn" onClick={()=>setStep(3)}>Go to Lead History</button>
 </section>}
 {step===2&&!run&&<section className="slq-card"><p>{qualifying?'Results will appear once qualification finishes.':'No qualification results yet.'}</p></section>}
 {step===2&&run&&<><p>{run.title} · AI qualification</p>{run.status==='failed'&&<p role="alert">{run.errorMessage}</p>}<div className="slq-stats">{['Qualified','Needs Review','Not Qualified'].map(s=><button key={s} className="slq-card" data-status={s} onClick={()=>setFilter(s)}>{s==='Qualified'?<CheckCircle2 size={18} aria-hidden="true"/>:s==='Needs Review'?<Clock3 size={18} aria-hidden="true"/>:<XCircle size={18} aria-hidden="true"/>} <strong>{s}</strong><h2>{run.leads.filter(l=>l.status===s).length}</h2></button>)}</div><section className="slq-card"><div className="slq-review-toolbar"><input aria-label="Search results" placeholder="Search leads" value={query} onChange={e=>setQuery(e.target.value)}/><RecommendationPicker label="Status" value={filter} options={['All','Qualified','Needs Review','Not Qualified'].map(value=>({value,label:value==='All'?'All statuses':value}))} onChange={setFilter}/><RecommendationPicker label="Score range" value={scoreFilter} options={['All',...qualificationBands.map(band=>band.range)].map(value=>({value,label:value==='All'?'All scores':value}))} onChange={setScoreFilter}/><RecommendationPicker label="Location" value={locationFilter} options={["All",...new Set(run.leads.map(l=>l.location).filter(Boolean))].map(value=>({value,label:value==='All'?'All locations':value}))} onChange={setLocationFilter}/><button className="slq-btn" onClick={()=>setStep(3)}><History size={16}/> Lead History</button></div><div className="slq-scroll"><table className="slq-review-table"><thead><tr>{['Opportunity','Company','Location','AI Score','Status','Decision','Action'].map(s=><th key={s}>{s}</th>)}</tr></thead><tbody>{results.map(l=><tr key={l.id}><td>{l.name}</td><td>{l.organizationName}</td><td>{l.location||'—'}</td><td><span className="slq-score-pill" data-band={scoreBand(l.score)}>{l.score}%</span></td><td><span data-status={l.status}>{l.status}</span></td><td>{l.decision}</td><td><button className="slq-btn" onClick={()=>{setRunId(run.id);setDetail(l);}}><Eye size={15}/> View details</button></td></tr>)}</tbody></table>{!results.length&&<p>No matching leads.</p>}</div></section></>}
 {step===3&&<section className="slq-card"><div className="slq-row"><h2>Lead History</h2><button className="slq-btn" disabled={qualifying} onClick={()=>{setStep(-1);setQuery('');}}>New qualification</button></div>{!savedRuns.length&&<p>No qualification runs yet.</p>}{savedRuns.map(r=><div className="slq-row slq-history" key={r.id}><div><strong>{r.title}</strong><p>{new Date(r.createdAt).toLocaleString()} · {r.leads.length} leads</p></div><div className="slq-actions"><button className="slq-btn" onClick={()=>openRun(r.id)}>View results</button><button className="slq-btn" disabled={qualifying} onClick={()=>confirmDeleteRun(r.id)} aria-label={`Delete ${r.title} history`}><Trash2 size={15}/> Delete</button></div></div>)}</section>}
 {detail&&<ServiceLeadDetails lead={detail} actionsDisabled={qualifying||savingDecision||run?.status!=='completed'} decisionError={decisionError}
   onClose={()=>{setDecisionError('');setDetail(null);}} onApprove={()=>decideLead('Approved')} onReject={()=>decideLead('Rejected')}/>}
 {confirmation}
 </div></PanelShell>;
}
