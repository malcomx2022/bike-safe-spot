import { useState } from 'react';
import { Download, Share, Plus, X } from 'lucide-react';
import { usePwaInstall } from '@/hooks/usePwaInstall';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';

const DISMISS_KEY = 'bsc_install_dismissed';

/**
 * Custom "Installer l'app" affordance for the PWA. A discreet, dismissible bottom
 * banner that:
 * - on Chromium (Android / desktop) triggers the native install prompt;
 * - on iOS Safari (no native prompt) opens a dialog with the Add-to-Home-Screen steps.
 * Renders nothing when already installed, when no install path exists, or once dismissed.
 */
export default function InstallAppPrompt() {
  const { canPrompt, promptInstall, isIOS, isStandalone } = usePwaInstall();
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISS_KEY) === '1');
  const [iosOpen, setIosOpen] = useState(false);

  // Show only when there is an actual install path: a captured Chromium prompt, or iOS.
  const available = canPrompt || isIOS;
  if (isStandalone || dismissed || !available) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, '1');
    setDismissed(true);
  };

  const onInstall = async () => {
    if (isIOS && !canPrompt) {
      setIosOpen(true);
      return;
    }
    const outcome = await promptInstall();
    if (outcome === 'accepted') setDismissed(true);
  };

  return (
    <>
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="container mx-auto flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm">
          <Download className="h-5 w-5 shrink-0 text-primary" />
          <span className="font-medium">Installer BikeConciergerie</span>
          <span className="hidden text-muted-foreground sm:inline">
            Accès rapide depuis votre écran d'accueil, même hors-ligne.
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Button size="sm" onClick={onInstall}>
              Installer l'app
            </Button>
            <button
              type="button"
              onClick={dismiss}
              aria-label="Masquer"
              className="p-1 opacity-70 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      <Dialog open={iosOpen} onOpenChange={setIosOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Installer sur votre iPhone / iPad</DialogTitle>
            <DialogDescription>
              Ajoutez BikeConciergerie à votre écran d'accueil en deux étapes depuis Safari.
            </DialogDescription>
          </DialogHeader>
          <ol className="space-y-3 text-sm">
            <li className="flex items-center gap-3">
              <Share className="h-5 w-5 shrink-0 text-primary" />
              <span>
                Touchez le bouton <strong>Partager</strong> dans la barre de Safari.
              </span>
            </li>
            <li className="flex items-center gap-3">
              <Plus className="h-5 w-5 shrink-0 text-primary" />
              <span>
                Choisissez <strong>« Sur l'écran d'accueil »</strong>, puis{' '}
                <strong>Ajouter</strong>.
              </span>
            </li>
          </ol>
        </DialogContent>
      </Dialog>
    </>
  );
}
