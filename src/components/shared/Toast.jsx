import { Check, X, AlertTriangle, ArrowRight } from 'lucide-react';
import { useAppUI } from '../../context/AppContext';

const ICONS = {
  success: <Check size={14} className="toast-icon toast-icon-success" />,
  error:   <X size={14} className="toast-icon toast-icon-error" />,
  warning: <AlertTriangle size={14} className="toast-icon toast-icon-warning" />,
};

export default function Toast() {
  const { toast, hideToast } = useAppUI();
  if (!toast) return null;
  const { msg, variant, action, id } = toast;
  return (
    <div key={id} role="status" aria-live="polite" aria-atomic="true"
      className={`toast toast-${variant}${action ? ' toast-has-action' : ''}`}>
      {ICONS[variant] ?? null}
      <span className="toast-msg">{msg}</span>
      {action && (
        <>
          <button type="button" className="toast-action" onClick={() => { hideToast(); action.onClick(); }}>
            {action.label} <ArrowRight size={13} />
          </button>
          <button type="button" className="toast-dismiss" onClick={hideToast} aria-label="Dismiss"><X size={13} /></button>
        </>
      )}
    </div>
  );
}
