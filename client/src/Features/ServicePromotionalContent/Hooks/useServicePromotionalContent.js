import usePromoSources from '../../PromotionalContent/Hooks/usePromoSources';
import { loadServiceSources, getServiceDemoSources } from '../Services/servicePromotionalService';
export default function useServicePromotionalContent() {
  return usePromoSources('service_provider', loadServiceSources, getServiceDemoSources);
}
