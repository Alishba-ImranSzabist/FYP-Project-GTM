import {useEffect,useState} from 'react';
import {Link,useNavigate} from 'react-router-dom';
import {ArrowLeft,ArrowRight,Check,Save,Sparkles,Search,Eye,History,Trash2,CheckCircle2,Clock3,XCircle} from 'lucide-react';
import useAuth from '../../Auth/Hooks/useAuth';
import PanelShell from '../../Panel/components/PanelShell';
import {PANEL_CONFIG} from '../../Panel/panelConfig';
import {ROUTES} from '../../../constants/routes';
import useConfirmation from '../../../Shared_Components/useConfirmation';
import {businessHistoryService} from '../../DataEnrichment/Services/dataEnrichment.service';
import useQualificationStore from '../Hooks/useQualificationStore';
import {criteria,readStore,storageKey} from '../Services/qualificationStore';
import useBackgroundQualification from '../Hooks/useBackgroundQualification';
import {leadQualificationApi} from '../Services/leadQualificationApi.service';
import {readQualificationView,saveQualificationView} from '../Services/qualificationView';
import useQualificationStep from '../Hooks/useQualificationStep';
import {useDashboardOrigin} from '../../Dashboard/components/DashboardBackLink';
import {matchesScoreRange,qualificationBands,scoreBand} from '../Services/qualificationPolicy';
import RecommendationPicker from '../../AIRecommendations/components/RecommendationPicker';
import GeminiModelSelect from '../../AIRecommendations/components/GeminiModelSelect';
import {recommendationApiService} from '../../AIRecommendations/Services/recommendationApi.service';
import '../../AIRecommendations/AIRecommendations.css';
import LeadTable from '../components/LeadTable';
import LeadDetails from '../components/LeadDetails';
import '../LeadQualification.css';

const stepLabels = ['Campaign & Leads', 'Qualification', 'Review', 'Lead History'];

export default function LeadQualificationPage(){
 const {user,logout}=useAuth(),navigate=useNavigate(); const {store,commit,error}=useQualificationStore(user);
 const fromDashboard=useDashboardOrigin();
 const {confirm,confirmation}=useConfirmation();
 const workspaceKey=storageKey(user);
 const viewKey=`${workspaceKey}:view`;
 const {execution,qualifying,start,forgetRun}=useBackgroundQualification(workspaceKey);
 const clearDraft=()=>{const saved=readStore(workspaceKey);if(saved.draft)commit({...saved,draft:null});};
 const [initialView]=useState(()=>readQualificationView(viewKey));
 const [aiModel,setAiModel]=useState(initialView.aiModel||'auto');
 const [aiModels,setAiModels]=useState([]);
 const [modelOptionsError,setModelOptionsError]=useState('');
 const [step,setStep]=useQualificationStep(initialView.step,{firstStep:0,phase:execution.phase,hasResult:!!execution.run});
 const [scans,setScans]=useState([]),[campaign,setCampaign]=useState(initialView.campaign||''),[leads,setLeads]=useState([]),[selected,setSelected]=useState(Array.isArray(initialView.selected)?initialView.selected:[]),[query,setQuery]=useState(initialView.query||''),[filter,setFilter]=useState(initialView.filter||'All'),[scoreFilter,setScoreFilter]=useState(()=>qualificationBands.some(band=>band.range===initialView.scoreFilter)?initialView.scoreFilter:'All'),[locationFilter,setLocationFilter]=useState(initialView.locationFilter||'All'),[runId,setRunId]=useState(initialView.runId||''),[detail,setDetail]=useState(null),[notice,setNotice]=useState(''),[loading,setLoading]=useState(true),[retry,setRetry]=useState(0),[history,setHistory]=useState([]);
 const latestRun=execution.run;
 const [savingDecision,setSavingDecision]=useState(false);
 const [decisionError,setDecisionError]=useState('');
 useEffect(()=>{
   saveQualificationView(viewKey,{step,campaign,selected,query,filter,scoreFilter,locationFilter,runId,aiModel});
 },[viewKey,step,campaign,selected,query,filter,scoreFilter,locationFilter,runId,aiModel]);
 useEffect(()=>{
   let active=true;
   recommendationApiService.models()
     .then(models=>{if(active)setAiModels(models);})
     .catch(()=>{if(active)setModelOptionsError('Model choices could not be loaded. Automatic is still available.');});
   return()=>{active=false;};
 },[]);
 useEffect(()=>{let live=true;setLoading(true);(async()=>{try{let page=1,all=[],more=true;while(more){const r=await businessHistoryService.savedHistory(page++);all.push(...r.scans);more=r.hasMore;if(!live)return;}if(live)setScans(all);}catch(e){if(live)setNotice(e.message||'Could not load saved history.');}finally{if(live)setLoading(false);}})();return()=>{live=false;};},[retry]);
 useEffect(()=>{let live=true;leadQualificationApi.history().then(r=>{if(live)setHistory(r);}).catch(e=>{if(live)setNotice(e.message);});return()=>{live=false;};},[retry,execution.error,latestRun?.id]);
 useEffect(()=>{if(!campaign){setLeads([]);setLoading(false);return;}let live=true;setLoading(true);businessHistoryService.savedRun(campaign).then(r=>{if(live)setLeads(r.results);}).catch(e=>{if(live){setLeads([]);setNotice(e.message);}}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[campaign,retry]);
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
 const modelValid=aiModel==='auto'||aiModels.some(({id})=>id===aiModel);
 const modelOptions=aiModel!=='auto'&&!modelValid?[...aiModels,{id:aiModel,label:`${aiModel} (unavailable)`}]:aiModels;
 async function qualify(){
   if(qualifying||!selectionValid||!modelValid)return;
   setStep(1);
   setQuery('');
   setNotice('');
   const next=await start({runId:campaign,leadIds:chosen.map(lead=>lead.id),model:aiModel,style:'balanced'});
   if(next)clearDraft();
 }
 const matches=l=>[l.name,l.organizationName,l.location,l.contact?.email,l.contact?.name].join(' ').toLowerCase().includes(query.toLowerCase());const visible=leads.filter(matches);const results=(run?.leads||[]).filter(l=>matches(l)&&(filter==='All'||l.status===filter)&&matchesScoreRange(l.score,scoreFilter)&&(locationFilter==='All'||l.location===locationFilter)).sort((a,b)=>b.score-a.score);
 function saveDraft(){if(!(selectionValid)){setNotice('Select a saved item and at least one lead before saving.');return;}if(commit({...store,draft:{campaign,selected,aiModel}}))setNotice('Draft saved on this browser.');}
 function resume(){if(campaign!==store.draft.campaign)setLeads([]);setCampaign(store.draft.campaign);setSelected(store.draft.selected);setAiModel(store.draft.aiModel||'auto');setStep(0);setNotice('Draft restored.');}
 function openRun(id){setRunId(id);setStep(2);setFilter('All');setScoreFilter('All');setLocationFilter('All');setQuery('');}
 function openStep(nextStep) {
   if(nextStep===2&&run) setRunId(run.id);
   setStep(nextStep);
   setQuery('');
 }
 async function deleteRun(id){if(qualifying)return;try{await leadQualificationApi.deleteRun(id);forgetRun(id);setHistory(items=>items.filter(item=>item.id!==id));if(run?.id===id){setRunId('');setStep(3);}setNotice('Qualification history deleted.');}catch(e){setNotice(e.message||'Could not delete qualification history.');}}

 function confirmDeleteRun(id) {
   confirm({title:'Remove qualification run?',message:'Approved leads will stay in Lead Pipeline.',action:'Remove run'},()=>deleteRun(id));
 }

 async function decideLead(decision) {
   if(qualifying||savingDecision||run?.status!=='completed'||!detail)return;
   const current=run.leads.find(lead=>lead.id===detail.id);
   if(current?.decision!=='Pending'||(decision==='Approved'&&current.status!=='Qualified'))return;
   setSavingDecision(true);
   setDecisionError('');
   try {
     const updated=await leadQualificationApi.decide(run.id,current.id,decision);
     const decidedLead=updated.leads.find(lead=>lead.id===current.id);
     setHistory(items=>items.some(item=>item.id===updated.id)
       ? items.map(item=>item.id===updated.id?updated:item) : [updated,...items]);
     setDetail(lead=>lead?.id===current.id?decidedLead:lead);
   } catch(failure) {
     setDecisionError(failure.message);
   } finally {
     setSavingDecision(false);
   }
 }
 return <PanelShell config={PANEL_CONFIG.business} user={user} onLogout={async()=>{await logout();navigate(ROUTES.home,{replace:true});}} compactHeader><div className="lq-page">
 {fromDashboard
   ? <Link className="lq-back lq-dashboard-back" to={ROUTES.dashboard}><ArrowLeft size={16}/> Back to Dashboard</Link>
   : <Link className="lq-back" to={ROUTES.dataEnrichment}><ArrowLeft size={16}/> Back to Data & Lead Enrichment History</Link>}
 <h1>{['Select Campaign & Leads','AI Lead Qualification','Qualified Leads','Lead History'][step]}</h1>
 <p>Review saved campaign leads and manage qualification.</p>
 <nav className="lq-steps" aria-label="Business lead qualification steps">
   {stepLabels.map((label,index)=><button key={label} type="button" disabled={index===1&&!qualifying}
     className={step===index?'active':''} aria-current={step===index?'step':undefined} onClick={()=>openStep(index)}>
     <span aria-hidden="true">{index<step&&index<3&&!(index===1&&qualifying)?<Check size={15}/>:index+1}</span>{label}
   </button>)}
 </nav>
 {(notice||error||execution.error)&&<p role="status" className="lq-notice">{error||notice||execution.error}</p>}
 {qualifying&&step!==1&&<div className="lq-notice lq-row">
   <span role="status">Qualification is running in the background.</span>
   <button className="lq-btn" type="button" onClick={()=>openStep(1)}>View progress</button>
 </div>}
 {execution.phase==='completed'&&latestRun&&(step!==2||run?.id!==latestRun.id)&&<div className="lq-notice lq-row"><span>Qualification complete.</span><button className="lq-btn" onClick={()=>openRun(latestRun.id)}>View latest results</button></div>}
 {step===0&&<>
   <section className="lq-card lq-row">
     <div className="lq-campaign-picker"><RecommendationPicker label="Select Campaign" disabled={qualifying} value={campaign} options={[{value:'',label:'Choose saved campaign'},...scans.map(s=>({value:String(s.id),label:`${s.service.name} · ${s.savedCount} saved`}))]} onChange={value=>{setCampaign(value);setLeads([]);setSelected([]);setQuery('');setNotice('');}}/></div>
     <div className="lq-campaign-picker">
       <GeminiModelSelect disabled={qualifying} models={modelOptions} value={aiModel} onChange={setAiModel}/>
       {modelOptionsError&&<small role="status">{modelOptionsError}</small>}
     </div>
     <div className="lq-score"><strong>Campaign Details</strong><p>{leads.length} saved leads</p></div>
   </section>
   <section className="lq-card">
     <div className="lq-row"><h2>Saved Leads ({leads.length})</h2><label className="lq-search"><Search size={16}/><input placeholder="Search leads" value={query} onChange={e=>setQuery(e.target.value)}/></label></div>
     {loading?<p>Loading saved leads…</p>:<LeadTable selectionDisabled={qualifying} leads={visible} selected={selected} onSelect={id=>setSelected(s=>s.includes(id)?s.filter(x=>x!==id):[...s,id])} onAll={()=>setSelected(s=>visible.every(l=>s.includes(l.id))?s.filter(id=>!visible.some(l=>l.id===id)):[...new Set([...s,...visible.map(l=>l.id)])])}/>}
     <div className="lq-row">
       <span>{chosen.length} leads selected</span>
       {!selectionValid&&!loading&&<small role="status">{!campaign?'Select a saved campaign.':chosen.length>100?'Select at most 100 leads.':'Select at least one lead.'}</small>}
       <div className="lq-actions">
         <button className="lq-btn" onClick={()=>setRetry(r=>r+1)}>Refresh</button>
         <button className="lq-btn" disabled={qualifying||!store.draft} onClick={resume}>Resume draft</button>
         <button className="lq-btn" disabled={qualifying||!selectionValid} onClick={saveDraft}><Save size={16}/> Save draft</button>
         <button className="lq-btn lq-primary" disabled={qualifying||!selectionValid||!modelValid} onClick={qualify}>Continue <ArrowRight size={16}/></button>
       </div>
     </div>
   </section>
 </>}
 {step===1&&<section className="lq-card lq-progress">
   <Sparkles size={38}/><h2>{execution.phase==='finishing'?'Qualification complete':'Analyzing selected leads…'}</h2>
   <p>AI is evaluating campaign fit and available evidence.</p>
   <div className={`lq-progress-track${execution.phase==='finishing'?' is-complete':''}`} role="progressbar" aria-label="Lead qualification progress" {...(execution.phase==='finishing'?{'aria-valuenow':100}:{})}><span/></div>
   <strong>{execution.phase==='finishing'?'100%':'Checking contacts and evaluating leads…'}</strong>
   <h3>Qualification Criteria</h3><div className="lq-criteria">{criteria.map(c=><div key={c}>{c}</div>)}</div>
   <button className="lq-btn" onClick={()=>setStep(3)}>Go to Lead History</button>
 </section>}
 {step===2&&!run&&<section className="lq-card"><p>{qualifying?'Results will appear once qualification finishes.':'No qualification results yet.'}</p></section>}
 {step===2&&run&&<><p>{run.title} Â· AI qualification</p>{run.status==='failed'&&<p role="alert">{run.errorMessage}</p>}<div className="lq-stats">{['Qualified','Needs Review','Not Qualified'].map(s=><button key={s} className="lq-card" data-status={s} onClick={()=>setFilter(s)}>{s==='Qualified'?<CheckCircle2 size={18} aria-hidden="true"/>:s==='Needs Review'?<Clock3 size={18} aria-hidden="true"/>:<XCircle size={18} aria-hidden="true"/>} <strong>{s}</strong><h2>{run.leads.filter(l=>l.status===s).length}</h2></button>)}</div><section className="lq-card"><div className="lq-review-toolbar"><input aria-label="Search results" placeholder="Search leads" value={query} onChange={e=>setQuery(e.target.value)}/><RecommendationPicker label="Status" value={filter} options={['All','Qualified','Needs Review','Not Qualified'].map(value=>({value,label:value==='All'?'All statuses':value}))} onChange={setFilter}/><RecommendationPicker label="Score range" value={scoreFilter} options={['All',...qualificationBands.map(band=>band.range)].map(value=>({value,label:value==='All'?'All scores':value}))} onChange={setScoreFilter}/><RecommendationPicker label="Location" value={locationFilter} options={["All",...new Set(run.leads.map(l=>l.location).filter(Boolean))].map(value=>({value,label:value==='All'?'All locations':value}))} onChange={setLocationFilter}/><button className="lq-btn" onClick={()=>setStep(3)}><History size={16}/> Lead History</button></div><div className="lq-scroll"><table className="lq-review-table"><thead><tr>{['Lead','Company','Location','AI Score','Status','Decision','Action'].map(s=><th key={s}>{s}</th>)}</tr></thead><tbody>{results.map(l=><tr key={l.id}><td>{l.name}</td><td>{l.organizationName}</td><td>{l.location||'â€”'}</td><td><span className="lq-score-pill" data-band={scoreBand(l.score)}>{l.score}%</span></td><td><span data-status={l.status}>{l.status}</span></td><td>{l.decision}</td><td><button className="lq-btn" onClick={()=>{setRunId(run.id);setDetail(l);}}><Eye size={15}/> View details</button></td></tr>)}</tbody></table>{!results.length&&<p>No matching leads.</p>}</div></section></>}
 {step===3&&<section className="lq-card"><div className="lq-row"><h2>Lead History</h2><button className="lq-btn" disabled={qualifying} onClick={()=>{setStep(0);setQuery('');}}>New qualification</button></div>{!savedRuns.length&&<p>No qualification runs yet.</p>}{savedRuns.map(r=><div className="lq-row lq-history" key={r.id}><div><strong>{r.title}</strong><p>{new Date(r.createdAt).toLocaleString()} Â· {r.leads.length} leads</p></div><div className="lq-actions"><button className="lq-btn" onClick={()=>openRun(r.id)}>View results</button><button className="lq-btn" disabled={qualifying} onClick={()=>confirmDeleteRun(r.id)} aria-label={`Delete ${r.title} history`}><Trash2 size={15}/> Delete</button></div></div>)}</section>}
 {detail&&<LeadDetails lead={detail} actionsDisabled={qualifying||savingDecision||run?.status!=='completed'} decisionError={decisionError}
   onClose={()=>{setDecisionError('');setDetail(null);}} onApprove={()=>decideLead('Approved')} onReject={()=>decideLead('Rejected')}/>}
 {confirmation}
 </div></PanelShell>;
}
