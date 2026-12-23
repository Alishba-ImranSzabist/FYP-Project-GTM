import { useEffect, useState } from 'react';
import { fetchDashboard } from '../Services/dashboard.service';
export default function useDashboard(days, userId, role) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({ loading:true });
  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    setState({ loading:true });
    fetchDashboard(days, role, controller.signal).then(data => { if(current) setState({data}); },
      error => { if(current) setState({error:error.message, status:error.status}); });
    return () => { current = false; controller.abort(); };
  }, [days,userId,role,revision]);
  return {...state, retry:()=>setRevision(n=>n+1)};
}
