import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CameraOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cameraErrorMessage, createQrDetector, openCamera, qrScanSupported } from "@/lib/qrScan";

/** Intervalle entre deux lectures : assez vif pour un passage, sans faire chauffer le téléphone. */
const SCAN_INTERVAL_MS = 250;

interface Props {
  /** Premier QR code lu ; la caméra est déjà coupée quand il arrive. */
  onDetected: (value: string) => void;
  disabled?: boolean;
}

/**
 * Bouton « Scanner avec la caméra » : ouvre la caméra arrière, lit le premier QR code
 * puis la coupe. Sans `BarcodeDetector` (Safari/iPhone), il renvoie à l'appareil photo du
 * téléphone — le QR est un lien vers /controle — ou à la saisie manuelle.
 */
export default function QrScanner({ onDetected, disabled }: Props) {
  const [supported] = useState(qrScanSupported);
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stop = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setActive(false);
  }, []);

  // La caméra ne reste jamais allumée derrière une page quittée.
  useEffect(() => stop, [stop]);

  const start = async () => {
    setError(null);
    try {
      const stream = await openCamera();
      streamRef.current = stream;
      setActive(true);
      const video = videoRef.current;
      if (!video) return stop();
      video.srcObject = stream;
      await video.play();
      const detector = createQrDetector();
      let reading = false;
      timerRef.current = setInterval(async () => {
        if (reading || !streamRef.current || video.readyState < 2) return;
        reading = true;
        try {
          const codes = await detector.detect(video);
          const value = codes.find((c) => c.rawValue)?.rawValue;
          if (value && streamRef.current) {
            stop();
            onDetected(value);
          }
        } catch {
          // Image illisible : on retente au tour suivant.
        } finally {
          reading = false;
        }
      }, SCAN_INTERVAL_MS);
    } catch (err) {
      stop();
      setError(cameraErrorMessage(err));
    }
  };

  if (!supported) {
    return (
      <p className="text-xs text-muted-foreground">
        Ce navigateur ne lit pas les QR codes ici : scannez le QR du cycliste avec l’appareil photo du
        téléphone (il ouvre cette page et vérifie le pass), ou saisissez le code PIN.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <video
        ref={videoRef}
        className={active ? "w-full rounded-md bg-black aspect-video object-cover" : "hidden"}
        muted
        playsInline
        aria-label="Aperçu de la caméra"
      />
      {active ? (
        <Button type="button" variant="outline" className="w-full" onClick={stop}>
          <CameraOff className="w-4 h-4 mr-2" />
          Arrêter la caméra
        </Button>
      ) : (
        <Button type="button" variant="secondary" className="w-full" onClick={start} disabled={disabled}>
          <Camera className="w-4 h-4 mr-2" />
          Scanner avec la caméra
        </Button>
      )}
      {active && <p className="text-xs text-muted-foreground">Cadrez le QR code du cycliste : il est lu automatiquement.</p>}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
