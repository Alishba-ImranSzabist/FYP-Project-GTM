import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { restoreQualificationStep } from '../Services/qualificationView';
import { useDashboardOrigin } from '../../Dashboard/components/DashboardBackLink';

const views = { model: -1, setup: 0, qualification: 1, review: 2, history: 3 };

export default function useQualificationStep(savedStep, options) {
  const [params, setParams] = useSearchParams();
  const fromDashboard = useDashboardOrigin();
  const [step, setStep] = useState(() => {
    const requested = Object.hasOwn(views, params.get('view')) ? views[params.get('view')] : undefined;
    return restoreQualificationStep(requested ?? savedStep, options);
  });

  useEffect(() => {
    if (!fromDashboard) return;
    const next = new URLSearchParams(params);
    next.set('from', 'dashboard');
    next.set('view', Object.keys(views).find(view => views[view] === step));
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [fromDashboard, params, setParams, step]);

  return [step, setStep];
}
