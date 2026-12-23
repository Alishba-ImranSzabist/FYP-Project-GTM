import { useLocation } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import Button from '../../../Shared_Components/Button';
import { ROUTES } from '../../../constants/routes';

export function useDashboardOrigin() {
  const location = useLocation();
  return new URLSearchParams(location.search).get('from') === 'dashboard' || location.state?.fromDashboard === true;
}

export default function DashboardBackLink() {
  const fromDashboard = useDashboardOrigin();
  return fromDashboard ? <div style={{ marginBottom: 12 }}>
    <Button variant="ghost" size="sm" icon={ArrowLeft} to={ROUTES.dashboard}>Back to Dashboard</Button>
  </div> : null;
}
