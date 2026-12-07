import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstallBanner, INSTALL_DISMISSED_KEY } from '@/components/InstallBanner';
import { promptInstall, refreshInstallState, useInstallStore } from '@/pwa/install';

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';

function installEvent(outcome: 'accepted' | 'dismissed' = 'accepted') {
  const e = new Event('beforeinstallprompt', { cancelable: true }) as Event & { prompt: ReturnType<typeof vi.fn>; userChoice: Promise<{ outcome: string }> };
  e.prompt = vi.fn().mockResolvedValue(undefined);
  e.userChoice = Promise.resolve({ outcome });
  return e;
}

const fire = (e: Event) => act(() => void window.dispatchEvent(e));
const renderBanner = (path = '/') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <InstallBanner />
    </MemoryRouter>,
  );

beforeEach(() => {
  localStorage.clear();
  useInstallStore.setState({ canPrompt: false, installed: false, platform: 'other' });
});
afterEach(() => vi.unstubAllGlobals());

describe('install store', () => {
  it('captures beforeinstallprompt and prevents the default mini-infobar', async () => {
    const e = installEvent();
    fire(e);
    expect(e.defaultPrevented).toBe(true);
    expect(useInstallStore.getState()).toMatchObject({ canPrompt: true, platform: 'chromium', installed: false });
    await promptInstall(); // leave no stored event behind
  });

  it('promptInstall resolves with the choice and clears the event (single use)', async () => {
    const e = installEvent('dismissed');
    fire(e);
    await expect(promptInstall()).resolves.toBe('dismissed');
    expect(e.prompt).toHaveBeenCalledTimes(1);
    expect(useInstallStore.getState().canPrompt).toBe(false);
    await expect(promptInstall()).resolves.toBe('unavailable');
    expect(e.prompt).toHaveBeenCalledTimes(1);
  });

  it('promptInstall reports accepted', async () => {
    fire(installEvent('accepted'));
    await expect(promptInstall()).resolves.toBe('accepted');
  });

  it('appinstalled marks installed and drops the event', async () => {
    fire(installEvent());
    fire(new Event('appinstalled'));
    expect(useInstallStore.getState()).toMatchObject({ installed: true, canPrompt: false });
    await expect(promptInstall()).resolves.toBe('unavailable');
  });
});

describe('install banner', () => {
  it('shows nothing when no prompt is available on another browser', () => {
    renderBanner();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows the Install app button when a prompt is available, and clicking calls prompt()', async () => {
    const e = installEvent();
    renderBanner();
    fire(e);
    expect(screen.getByText('Install Bus Stand MIS on this device for quick access and offline use.')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Install app' });
    expect(button.closest('.ds-banner')).toHaveClass('ds-banner--info');
    await act(async () => void fireEvent.click(button));
    expect(e.prompt).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull();
  });

  it('shows manual steps and no button on iPhone Safari', () => {
    vi.stubGlobal('navigator', { userAgent: IPHONE_UA, maxTouchPoints: 5 });
    refreshInstallState();
    renderBanner();
    expect(screen.getByText('To install: tap Share, then Add to Home Screen.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull();
  });

  it('treats an iPad with a desktop UA as iOS, but not iPhone Chrome', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15', maxTouchPoints: 5 });
    refreshInstallState();
    expect(useInstallStore.getState().platform).toBe('ios');
    vi.stubGlobal('navigator', { userAgent: IPHONE_UA.replace('Version/17.4', 'CriOS/120.0'), maxTouchPoints: 5 });
    refreshInstallState();
    expect(useInstallStore.getState().platform).toBe('other');
  });

  it('is hidden when running standalone', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('standalone') }));
    fire(installEvent());
    refreshInstallState();
    renderBanner();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('is hidden for 7 days after Not now, then returns', () => {
    fire(installEvent());
    const { unmount } = renderBanner();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(localStorage.getItem(INSTALL_DISMISSED_KEY)).not.toBeNull();
    unmount();

    renderBanner();
    expect(screen.queryByRole('status')).toBeNull();
    unmount();

    localStorage.setItem(INSTALL_DISMISSED_KEY, String(Date.now() - 8 * 24 * 60 * 60 * 1000));
    renderBanner();
    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('is hidden on entry form routes', () => {
    fire(installEvent());
    renderBanner('/entry/new');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('is hidden by appinstalled', () => {
    fire(installEvent());
    renderBanner();
    expect(screen.getByRole('status')).toBeInTheDocument();
    fire(new Event('appinstalled'));
    expect(screen.queryByRole('status')).toBeNull();
  });
});
