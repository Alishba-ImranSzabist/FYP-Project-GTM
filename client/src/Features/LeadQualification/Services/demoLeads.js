// Explicitly fictional records for frontend testing; never sent to the API.
export const demoScan = {id:'demo-dental-campaign',service:{name:'Demo — Islamabad Dental Campaign'},savedCount:6};
export const demoLeads = [
 ['Smile Demo Clinic','Islamabad, Pakistan',true,true],
 ['Capital Demo Dental','Islamabad, Pakistan',true,true],
 ['Bright Demo Dental','Rawalpindi, Pakistan',true,true],
 ['Care Demo Clinic','Islamabad, Pakistan',false,false],
 ['City Demo Dental','Lahore, Pakistan',false,false],
 ['Incomplete Demo Listing','',false,false],
].map(([name,location,complete,website],i)=>({id:`demo-lead-${i+1}`,name,organizationName:name,location,companyWebsite:website?`https://clinic${i+1}.example.com`:'',sourceUrl:'',contact:complete?{name:`Demo Contact ${i+1}`,email:`contact${i+1}@example.com`,emailStatus:'Demo only'}:{},phones:complete?[{number:'+1 202 555 01'+String(i+10),source:'Demo',status:'Fictional'}]:[],sourceDetails:{},demo:true}));
