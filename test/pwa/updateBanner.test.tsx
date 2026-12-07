import { act, fireEvent, render, screen } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Options = { onNeedRefresh?: () => void };
const registered: { options: Options; updateSW: ReturnType<typeof vi.fn> }[] = [];

vi.mock('virtual:pwa-register', () => ({
  registerSW: (options: Options) => {
    const updateSW = vi.fn().mockResolvedValue(undefined);
    registered.push({ options, updateSW });
    return updateSW;
  },
}));

import { UpdateBanner } from '@/components/UpdateBanner';
import { registerServiceWorker } from '@/pwa/register';
import { useUpdateStore } from '@/pwa/updateStore';

describe('update banner', () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => {
    registered.length = 0;
    vi.stubGlobal('navigator', { serviceWorker: new EventTarget() });
    useUpdateStore.setState({ needRefresh: false, updateSW: null });
  });

  it('shows nothing until a new version is waiting', () => {
    registerServiceWorker();
    render(<UpdateBanner />);
    expect(screen.queryByText('A new version is ready.')).toBeNull();
  });

  it('waits for the user: updateSW is not called until Update is clicked, then called once', async () => {
    registerServiceWorker();
    render(<UpdateBanner />);
    const entry = registered[0]!;

    act(() => entry.options.onNeedRefresh?.());

    expect(await screen.findByText('A new version is ready.')).toBeInTheDocument();
    expect(entry.updateSW).not.toHaveBeenCalled();

    const button = screen.getByRole('button', { name: 'Update' });
    expect(button).toHaveClass('ds-btn', 'ds-btn--primary', 'ds-btn--sm');
    expect(button.closest('.ds-banner')).toHaveClass('ds-banner--info');
    fireEvent.click(button);

    expect(entry.updateSW).toHaveBeenCalledTimes(1);
    expect(entry.updateSW).toHaveBeenCalledWith(false);
  });

  describe('reload', () => {
    const reload = vi.fn();
    let sw: EventTarget;
    beforeEach(() => {
      reload.mockClear();
      sw = new EventTarget();
      vi.stubGlobal('navigator', { serviceWorker: sw });
      vi.stubGlobal('location', { reload });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('does not reload on a controller change before Update is clicked (first install claim)', () => {
      registerServiceWorker();
      sw.dispatchEvent(new Event('controllerchange'));
      expect(reload).not.toHaveBeenCalled();
    });

    it('Update arms a one-shot reload on the next controller change', async () => {
      registerServiceWorker();
      await useUpdateStore.getState().updateSW?.();
      expect(reload).not.toHaveBeenCalled();
      sw.dispatchEvent(new Event('controllerchange'));
      expect(reload).toHaveBeenCalledTimes(1);
      sw.dispatchEvent(new Event('controllerchange'));
      expect(reload).toHaveBeenCalledTimes(1);
    });
  });
});
