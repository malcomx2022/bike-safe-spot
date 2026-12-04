/**
 * Lecture d'un QR code par la caméra avec l'API native `BarcodeDetector` (Chrome et
 * Edge sur Android, ChromeOS, macOS ; pas Safari ni Firefox à ce jour). Aucune
 * bibliothèque : là où l'API manque, la saisie manuelle reste le recours.
 */

interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

const detectorCtor = (): BarcodeDetectorCtor | undefined =>
  (globalThis as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;

/** Le navigateur sait-il lire un QR code depuis la caméra ? */
export function qrScanSupported(): boolean {
  return Boolean(detectorCtor() && typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia);
}

export function createQrDetector(): BarcodeDetectorLike {
  const Ctor = detectorCtor();
  if (!Ctor) throw new Error('BarcodeDetector indisponible');
  return new Ctor({ formats: ['qr_code'] });
}

/** Caméra arrière de préférence (téléphone tenu face au cycliste). */
export function openCamera(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
}

/** Message affiché quand la caméra ne s'ouvre pas. */
export function cameraErrorMessage(error: unknown): string {
  const name = (error as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Accès à la caméra refusé : autorisez-le dans les réglages du navigateur, ou saisissez le code.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'Aucune caméra disponible sur cet appareil : saisissez le code.';
  }
  return 'La caméra n’a pas pu démarrer : saisissez le code.';
}
