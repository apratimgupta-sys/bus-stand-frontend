import { t } from 'i18next';
import { Dialog } from '@/components/Dialog';

/** The record a link points at is not in the day's list (it is on another day, or gone): say so, with Close. */
export function NotFoundDialog({ title, text, onClose }: { title: string; text: string; onClose: () => void }) {
  return (
    <Dialog
      form
      title={title}
      onCancel={onClose}
      actions={
        <button type="button" className="ds-btn ds-btn--secondary" onClick={onClose}>
          {t('admin.back')}
        </button>
      }
    >
      <p>{text}</p>
    </Dialog>
  );
}
