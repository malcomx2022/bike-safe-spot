import { useEffect, useState } from "react";
import { Camera } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * Photo privée d'un constat de non-présentation (Décision 2), chargée à la demande par la
 * route authentifiée : jamais d'URL publique, rien en cache, l'URL locale est libérée à la
 * fermeture.
 */
export default function NoShowPhotoButton({ reservationId, label }: { reservationId: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!open) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    setUrl(null);
    setError(null);
    api
      .getNoShowPhoto(reservationId)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : "Photo indisponible");
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [open, reservationId, attempt]);

  return (
    <>
      <Button variant="outline" size="sm" aria-label={`Voir la photo du constat de ${label}`} onClick={() => setOpen(true)}>
        <Camera className="w-4 h-4 mr-1" />
        Photo du constat
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Photo du constat de non-présentation</DialogTitle>
            <DialogDescription>{label} — photo privée, supprimée 30 jours après le constat.</DialogDescription>
          </DialogHeader>
          {error ? (
            <div role="alert" className="space-y-2 text-sm">
              <p className="text-destructive">{error}</p>
              <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
                Réessayer
              </Button>
            </div>
          ) : url ? (
            <img src={url} alt={`Emplacement photographié lors du constat de ${label}`} className="max-h-[70vh] w-full rounded-md object-contain" />
          ) : (
            <p className="text-sm text-muted-foreground" aria-live="polite">
              Chargement de la photo…
            </p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
