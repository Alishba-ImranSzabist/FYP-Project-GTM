export function localToday(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
export function dateError(from,to,today=localToday()) {for(const value of [from,to]) {if(!value)continue;const d=new Date(value+'T00:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==value)return 'Enter a valid date.';if(value<today)return 'Past dates are not allowed.';}return from&&to&&from>=to?'To date must be after From date.':'';}
export function validWeights(settings){return ['Business','Service'].every(role=>Array.isArray(settings?.[role])&&settings[role].length===5&&settings[role].every(n=>Number.isInteger(n)&&n>=0&&n<=100)&&settings[role].reduce((a,b)=>a+b,0)===100);}

export function nextDate(value){const d=new Date(value+"T00:00:00Z");if(!Number.isFinite(d.getTime()))return localToday();d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10);}
