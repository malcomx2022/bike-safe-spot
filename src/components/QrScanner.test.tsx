import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import QrScanner from './QrScanner';

// Caméra et BarcodeDetector simulés : jsdom n'a ni l'une ni l'autre.
const stopTrack = vi.fn();
const getUserMedia = vi.fn();
let codes: Array<{ rawValue: string }> = [];

class FakeDetector {
  constructor(public options?: { formats?: string[] }) {}
  detect = vi.fn(async () => codes);
}

beforeEach(() => {
  codes = [];
  stopTrack.mockReset();
  getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
  vi.stubGlobal('BarcodeDetector', FakeDetector);
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
});

describe('QrScanner', () => {
  it('lit le premier QR code, coupe la caméra puis le transmet', async () => {
    const onDetected = vi.fn();
    const user = userEvent.setup();
    render(<QrScanner onDetected={onDetected} />);

    await user.click(screen.getByRole('button', { name: 'Scanner avec la caméra' }));
    expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    expect(await screen.findByRole('button', { name: 'Arrêter la caméra' })).toBeInTheDocument();

    codes = [{ rawValue: 'BC1.abc.def' }];
    await waitFor(() => expect(onDetected).toHaveBeenCalledWith('BC1.abc.def'));
    expect(onDetected).toHaveBeenCalledTimes(1);
    expect(stopTrack).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Scanner avec la caméra' })).toBeInTheDocument();
  });

  it('annonce un refus d’accès à la caméra et laisse la saisie manuelle', async () => {
    getUserMedia.mockRejectedValue(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    const user = userEvent.setup();
    render(<QrScanner onDetected={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Scanner avec la caméra' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Accès à la caméra refusé');
  });

  it('coupe la caméra quand on quitte la page', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<QrScanner onDetected={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Scanner avec la caméra' }));
    await screen.findByRole('button', { name: 'Arrêter la caméra' });
    unmount();
    expect(stopTrack).toHaveBeenCalled();
  });

  it('sans BarcodeDetector, renvoie à la saisie manuelle', () => {
    vi.unstubAllGlobals();
    render(<QrScanner onDetected={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Scanner avec la caméra' })).not.toBeInTheDocument();
    expect(screen.getByText(/scannez le QR du cycliste avec l’appareil photo/)).toBeInTheDocument();
  });
});
