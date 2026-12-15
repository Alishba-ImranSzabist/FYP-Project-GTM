import { useEffect, useId, useRef, useState } from 'react';
import Button from './Button';
import './ConfirmationDialog.css';

function ConfirmationDialog({ title, message, action, onConfirm, onCancel }) {
  const dialog = useRef(null);
  const cancel = useRef(null);
  const titleId = useId();
  const messageId = useId();

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    cancel.current?.focus();
    return () => element.close();
  }, []);

  return <dialog ref={dialog} className="app-confirmation" aria-labelledby={titleId} aria-describedby={messageId}
    onCancel={event => { event.preventDefault(); onCancel(); }}>
    <h2 id={titleId}>{title}</h2>
    <p id={messageId}>{message}</p>
    <div className="app-confirmation__actions">
      <button ref={cancel} className="btn btn--outline btn--sm" type="button" onClick={onCancel}>Cancel</button>
      <Button variant="accent" size="sm" type="button" onClick={onConfirm}>{action}</Button>
    </div>
  </dialog>;
}

export default function useConfirmation() {
  const [request, setRequest] = useState(null);

  function confirm(options, onConfirm) {
    setRequest({ ...options, onConfirm });
  }

  function close() {
    setRequest(null);
  }

  const confirmation = request && <ConfirmationDialog {...request} onCancel={close} onConfirm={() => {
    close();
    request.onConfirm();
  }}/>;

  return { confirm, confirmation };
}
