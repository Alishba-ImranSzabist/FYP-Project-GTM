import { useEffect, useState } from 'react';
import { loadSources, demoSources } from '../Services/promoDemo';
export default function usePromoSources(role) { const [sources, setSources] = useState([]), [loading, setLoading] = useState(true), [error, setError] = useState(''), [demo, setDemo] = useState(false); useEffect(() => { let live = true; loadSources(role).then(items => { if (live)
    setSources(items); }).catch(e => { if (live)
    setError(e.message); }).finally(() => { if (live)
    setLoading(false); }); return () => { live = false; }; }, [role]); return { sources, loading, error, demo, useDemo: () => { setSources(demoSources(role)); setDemo(true); setError(''); } }; }
