import PromoWorkspace from '../../PromotionalContent/components/PromoWorkspace';
import useServicePromotionalContent from '../Hooks/useServicePromotionalContent';
export default function ServicePromoWorkspace() {
  return <PromoWorkspace role="service_provider" useSources={useServicePromotionalContent}/>;
}
