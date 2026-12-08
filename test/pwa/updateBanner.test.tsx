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

import { isFormRoute, UpdateBanner } from '@/components/UpdateBanner';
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

  it('knows the form routes: new entry, edit entry, new bus, new pass and the admin correction form', () => {
    for (const p of ['/entry/new', '/entry/abc/edit', '/entry/abc/edit/', '/bus/new', '/admin/entry/abc', '/pass/new', '/pass/new/']) expect(isFormRoute(p)).toBe(true);
    for (const p of ['/', '/entry/abc', '/duty', '/admin', '/admin/manage/buses', '/login', '/entry/new/x', '/pass', '/pass/abc', '/pass/new/x']) expect(isFormRoute(p)).toBe(false);
  });

  it('renders nothing on a form route even while a new version waits', () => {
    useUpdateStore.setState({ needRefresh: true, updateSW: vi.fn() });
    const { rerender } = render(<UpdateBanner pathname="/entry/new" />);
    expect(screen.queryByText('A new version is ready.')).toBeNull();
    rerender(<UpdateBanner pathname="/" />);
    expect(screen.getByText('A new version is ready.')).toBeInTheDocument();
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

    it('a rejected update disarms the reload, and a double tap arms once', async () => {
      registerServiceWorker();
      const add = vi.spyOn(sw, 'addEventListener');
      registered[0]!.updateSW.mockRejectedValueOnce(new Error('boom'));
      const { updateSW } = useUpdateStore.getState();
      await expect(updateSW?.()).rejects.toThrow('boom');
      sw.dispatchEvent(new Event('controllerchange'));
      expect(reload).not.toHaveBeenCalled();
      // armed again by the next tap; two quick taps add one listener
      void updateSW?.();
      void updateSW?.();
      expect(add).toHaveBeenCalledTimes(2); // 1 failed attempt + 1 retry
      sw.dispatchEvent(new Event('controllerchange'));
      expect(reload).toHaveBeenCalledTimes(1);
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
