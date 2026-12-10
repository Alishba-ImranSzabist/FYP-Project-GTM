// Explicitly fictional records for frontend testing; never sent to the API.
export const demoScan = {id:'demo-software-service',service:{name:'Demo — Software Development'},savedCount:6};
export const serviceDemoLeads = [
 ['WordPress developer needed','Islamabad, Pakistan',true,true],
 ['React dashboard project','Islamabad, Pakistan',true,true],
 ['Software application developer','Rawalpindi, Pakistan',true,true],
 ['Website maintenance request','Islamabad, Pakistan',false,false],
 ['Mobile app development','Lahore, Pakistan',false,false],
 ['Incomplete demo opportunity','',false,false],
].map(([name,location,complete,website],i)=>({id:`demo-lead-${i+1}`,name,organizationName:`Demo Company ${i+1}`,location,companyWebsite:website?`https://company${i+1}.example.com`:'',sourceUrl:'',contact:complete?{name:`Demo Contact ${i+1}`,email:`contact${i+1}@example.com`,emailStatus:'Demo only'}:{},phones:complete?[{number:'+1 202 555 01'+String(i+10),source:'Demo',status:'Fictional'}]:[],sourceDetails:{},demo:true}));
