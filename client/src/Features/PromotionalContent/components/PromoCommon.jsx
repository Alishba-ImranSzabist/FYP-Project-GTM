import { Children, cloneElement, isValidElement, useEffect, useId, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, Check, ChevronDown } from 'lucide-react';
import useAuth from '../../Auth/Hooks/useAuth';
import PanelShell from '../../Panel/components/PanelShell';
import { PANEL_CONFIG } from '../../Panel/panelConfig';
import { ROUTES } from '../../../constants/routes';
import '../../Panel/Panel.css';
import '../PromotionalContent.css';
export function PromoShell({ role, children }) { const { user, logout } = useAuth(); const navigate = useNavigate(); return <PanelShell config={PANEL_CONFIG[role]} user={user} onLogout={async () => { await logout(); navigate(ROUTES.home, { replace: true }); }}><section className="pc-page" data-promo-role={role}><small>GTM / AI PROMOTIONAL CONTENT</small>{children}</section></PanelShell>; }
export function Steps({ labels, active, onChange, disabled = () => false }) { return <nav className="pc-steps" aria-label="Content workflow">{labels.map((label, i) => <button key={label} disabled={disabled(i)} aria-current={active === i ? 'step' : undefined} onClick={() => onChange(i)}><span>{i + 1}</span>{label}</button>)}</nav>; }
export function Modal({ title, onClose, children, className = '' }) { const ref = useRef(null); const titleId = useId(); useEffect(() => { const el = ref.current; el.showModal(); return () => el.close(); }, []); return <dialog ref={ref} className={`pc-modal ${className}`} aria-labelledby={titleId} onCancel={e => { e.preventDefault(); onClose(); }}><div className="pc-row"><h2 id={titleId}>{title}</h2><button aria-label="Close preview" onClick={onClose}><X size={20}/></button></div>{children}</dialog>; }
export function Field({ label, children }) {
  const id = useId();
  return <div className="pc-field"><span id={id}>{label}</span>{isValidElement(children) && !children.props['aria-label']
    ? cloneElement(children, { 'aria-labelledby': id }) : children}</div>;
}
export function Stats({ items }) { return <div className="pc-stats">{items.map(([label, value]) => <article className="pc-card" key={label}><small>{label}</small><strong>{value}</strong></article>)}</div>; }

// Shared teal picker for Business, Service and Admin.
export function PromoSelect({ value, onChange, children, disabled, 'aria-label': label, 'aria-labelledby': labelledBy }) {
  const ref = useRef(null), trigger = useRef(null), id = useId();
  const options = Children.toArray(children).map(child => ({ value: String(child.props.value ?? child.props.children), label: child.props.children }));
  const selected = options.find(option => option.value === String(value));
  function close(focus = false) { if (ref.current) ref.current.open = false; if (focus) trigger.current?.focus(); }
  useEffect(() => {
    const outside = event => { if (!ref.current?.contains(event.target)) close(); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, []);
  return <details className="pc-picker" ref={ref} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }} onKeyDown={event => { if (event.key === 'Escape' && ref.current.open) { event.preventDefault(); close(true); } }}>
    <summary ref={trigger} aria-label={label || undefined} aria-labelledby={labelledBy} aria-disabled={disabled || undefined} aria-controls={id} onClick={event => { if (disabled) event.preventDefault(); }}><span>{selected?.label ?? 'Choose an option'}</span><ChevronDown size={18} aria-hidden="true"/></summary>
    <ul id={id} className="pc-picker-options" aria-label={label || 'Available options'}>{options.map(option => <li key={option.value}><button type="button" disabled={disabled} aria-current={String(value) === option.value ? 'true' : undefined} onClick={() => { onChange({ target: { value: option.value } }); close(true); }}><span>{option.label}</span>{String(value) === option.value && <Check size={18} aria-hidden="true"/>}</button></li>)}</ul>
  </details>;
}
