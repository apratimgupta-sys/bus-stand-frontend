import { useUpdateStore } from '@/pwa/updateStore';

/** Offers the waiting version. Never updates on its own, so no entry form is reloaded under the officer. */
export function UpdateBanner() {
  const needRefresh = useUpdateStore((s) => s.needRefresh);
  const updateSW = useUpdateStore((s) => s.updateSW);
  if (!needRefresh) return null;
  return (
    <div className="ds-banner ds-banner--info" role="status">
      <span>A new version is ready.</span>
      <button type="button" className="ds-btn ds-btn--primary ds-btn--sm" onClick={() => void updateSW?.(true)}>
        Update
      </button>
    </div>
  );
}
