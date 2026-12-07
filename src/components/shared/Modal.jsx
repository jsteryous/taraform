import { useEffect, useRef } from 'react';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export default function Modal({ open, onClose, title, children, footer, width = '560px', maxHeight = '90vh' }) {
  const dialogRef = useRef(null);
  const overlayRef = useRef(null);
  const triggerRef = useRef(null);

  // Pin the overlay to the part of the screen you can actually see. On a phone, `100vh`
  // and `position: fixed; height: 100%` both measure the layout viewport, which the
  // on-screen keyboard and Safari's toolbar cover without shrinking — so a modal sized by
  // them puts its footer (the Save button) underneath the keyboard, out of reach.
  // visualViewport is the visible rectangle; tracking it keeps the footer above the keys.
  useEffect(() => {
    const vv = window.visualViewport;
    const el = overlayRef.current;
    if (!open || !vv || !el) return undefined;
    const sync = () => {
      el.style.top = `${vv.offsetTop}px`;
      el.style.height = `${vv.height}px`;
    };
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
      el.style.top = '';
      el.style.height = '';
    };
  }, [open]);

  // Focus management: capture trigger, focus first element on open, restore on close
  useEffect(() => {
    if (open) {
      triggerRef.current = document.activeElement;
      requestAnimationFrame(() => {
        // The first focusable element is the header's close button. A modal that is a
        // form marks the field typing should start in with `data-autofocus`.
        const el = dialogRef.current;
        (el?.querySelector('[data-autofocus]') ?? el?.querySelector(FOCUSABLE))?.focus();
      });
    } else if (triggerRef.current) {
      triggerRef.current.focus();
      triggerRef.current = null;
    }
  }, [open]);

  // Focus trap + Escape
  useEffect(() => {
    function onKey(e) {
      if (!open) return;
      if (e.key === 'Escape') {
        // An open dropdown takes the first Escape; the modal takes the next.
        if (!dialogRef.current?.querySelector('.custom-select-dropdown')) onClose();
        return;
      }
      if (e.key !== 'Tab') return;
      const focusable = [...(dialogRef.current?.querySelectorAll(FOCUSABLE) ?? [])];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div ref={overlayRef} className="modal active" onClick={onClose} role="presentation">
      <div
        ref={dialogRef}
        className="modal-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        // A CSS variable, not an inline max-height: the stylesheet caps it at the overlay's
        // height, which an inline value would override.
        style={{ maxWidth: width, '--modal-max-h': maxHeight }}
        onClick={e => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 id="modal-title">{title}</h2>
          <button className="close-btn" onClick={onClose} aria-label="Close">&times;</button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}
