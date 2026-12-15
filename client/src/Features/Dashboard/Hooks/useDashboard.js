import { useEffect, useState } from 'react';
import { fetchDashboard } from '../Services/dashboard.service';
export default function useDashboard(days, userId) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({ loading:true });
  useEffect(() => {
    let current = true;
    setState({ loading:true });
    fetchDashboard(days).then(data => { if(current) setState({data}); }, error => { if(current) setState({error:error.message}); });
    return () => { current = false; };
  }, [days,userId,revision]);
  return {...state, retry:()=>setRevision(n=>n+1)};
}
