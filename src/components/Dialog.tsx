import { t } from 'i18next';
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';
const FIELD = 'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), button.ds-input:not([disabled])';

interface DialogParts {
  /** The footer, once it is in the page. */
  footer: HTMLElement | null;
  setBusy: (busy: boolean) => void;
  focusFirstField: () => void;
}

const DialogContext = createContext<DialogParts>({ footer: null, setBusy: () => {}, focusFirstField: () => {} });

/**
 * Puts its buttons in the footer of the dialog it is inside, however deep the form that owns them sits.
 * The footer buttons belong to the form's state (Save, Void), so the form renders them and they land here.
 */
export function DialogActions({ children }: { children: ReactNode }) {
  const { footer } = useContext(DialogContext);
  return footer ? createPortal(children, footer) : null;
}

/** While `busy` (a save is on its way) the dialog does not close: Escape and Close wait for the answer. */
export function useDialogBusy(busy: boolean): void {
  const { setBusy } = useContext(DialogContext);
  useEffect(() => {
    setBusy(busy);
    return () => setBusy(false);
  }, [busy, setBusy]);
}

/** A form that appears after the dialog opened (it waited for data) takes the focus once `ready`, as one that was there at once does. */
export function useDialogFocus(ready: boolean): void {
  const { focusFirstField } = useContext(DialogContext);
  useEffect(() => {
    if (ready) focusFirstField();
  }, [ready, focusFirstField]);
}

interface DialogProps {
  title: string;
  children: ReactNode;
  /** Buttons for the footer; a form dialog may leave this out and render `DialogActions` from its form. */
  actions?: ReactNode;
  onCancel: () => void;
  /**
   * A dialog that hosts a form (design system `ds-dialog--form`): a Close button in the head, a body that scrolls
   * above sticky actions, focus on the first field. The actions submit the form with the `form` attribute.
   */
  form?: boolean;
  /** `ds-dialog--wide`: for a correction that shows its history. */
  wide?: boolean;
}

/** Modal dialog: focus moves in, Tab stays inside, Escape cancels, focus returns to what opened it. */
export function Dialog({ title, children, actions, onCancel, form = false, wide = false }: DialogProps) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const [footer, setFooter] = useState<HTMLElement | null>(null);
  const busy = useRef(false);
  const setBusy = useCallback((b: boolean) => {
    busy.current = b;
  }, []);
  const focusFirstField = useCallback(() => {
    ref.current?.querySelector('.ds-dialog__body')?.querySelector<HTMLElement>(FIELD)?.focus();
  }, []);
  const parts = useMemo(() => ({ footer, setBusy, focusFirstField }), [footer, setBusy, focusFirstField]);
  const cancel = () => {
    if (!busy.current) onCancel();
  };

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // A confirmation: the least destructive action (the first button) gets focus. A form: its first field.
    const field = form ? ref.current?.querySelector('.ds-dialog__body')?.querySelector<HTMLElement>(FIELD) : null;
    (field ?? ref.current?.querySelector<HTMLElement>('.ds-dialog__actions button'))?.focus();
    // The page behind stays where it is while the dialog scrolls.
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Everything else on the page is out of reach (not read, not tabbed to) until the dialog closes: at each level
    // from the dialog up to the body, the siblings of the branch it sits on.
    const behind: HTMLElement[] = [];
    for (let node: HTMLElement | null = backdrop.current; node && node !== document.body; node = node.parentElement) {
      for (const sibling of node.parentElement?.children ?? []) {
        if (sibling !== node && sibling instanceof HTMLElement && sibling.tagName !== 'SCRIPT') behind.push(sibling);
      }
    }
    const kept = behind.map((el) => [el, el.getAttribute('aria-hidden'), el.hasAttribute('inert')] as const);
    for (const el of behind) {
      el.setAttribute('aria-hidden', 'true');
      el.setAttribute('inert', '');
    }
    return () => {
      document.body.style.overflow = overflow;
      for (const [el, hidden, inert] of kept) {
        if (hidden === null) el.removeAttribute('aria-hidden');
        else el.setAttribute('aria-hidden', hidden);
        if (!inert) el.removeAttribute('inert');
      }
      opener?.focus();
    };
    // Focus moves in once, when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      cancel();
      return;
    }
    if (e.key !== 'Tab') return;
    const items = [...(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  const cls = ['ds-dialog', 'ds-sheet', form && 'ds-dialog--form', wide && 'ds-dialog--wide'].filter(Boolean).join(' ');
  const heading = (
    <h2 id={titleId} className="ds-dialog__title">
      {title}
    </h2>
  );
  return (
    <div ref={backdrop} className="ds-backdrop">
      <div ref={ref} className={cls} role="dialog" aria-modal="true" aria-labelledby={titleId} onKeyDown={onKeyDown}>
        {form ? (
          <div className="ds-dialog__head">
            {heading}
            <button type="button" className="ds-iconbtn" aria-label={t('dialog.close')} onClick={cancel}>
              <span aria-hidden="true">×</span>
            </button>
          </div>
        ) : (
          heading
        )}
        <DialogContext.Provider value={parts}>
          <div className="ds-dialog__body">{children}</div>
        </DialogContext.Provider>
        <div ref={setFooter} className="ds-dialog__actions">
          {actions}
        </div>
      </div>
    </div>
  );
}
