import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export type HostDecisionKind = "owner_cancel" | "no_show" | "waive_overstay";

const MIN = 3;
const MAX = 500;

const COPY: Record<
  HostDecisionKind,
  { title: string; consequence: string; label: string; placeholder: string; hint: string; confirm: string }
> = {
  owner_cancel: {
    title: "Annuler cette réservation",
    consequence:
      "Le cycliste est remboursé de tout ce qu'il a payé, commission comprise, sous 14 jours. Vous ne percevez rien sur cette réservation. Cette décision est définitive.",
    label: "Motif de l'annulation",
    placeholder: "Fermeture exceptionnelle, travaux…",
    hint: "Le motif est transmis au cycliste.",
    confirm: "Annuler la réservation",
  },
  no_show: {
    title: "Déclarer une non-présentation",
    consequence:
      "Le cycliste ne s'est pas présenté : des frais plafonnés sont retenus et le solde lui est remboursé sous 14 jours. Il est prévenu et peut contester sous 7 jours. Cette décision est définitive.",
    label: "Ce que vous avez constaté",
    placeholder: "Personne ne s'est présenté, aucun message reçu…",
    hint: "Cette note est conservée au journal ; elle n'est pas envoyée au cycliste.",
    confirm: "Déclarer la non-présentation",
  },
  waive_overstay: {
    title: "Renoncer au dépassement",
    consequence:
      "Le cycliste n'aura plus rien à régler pour ce retard et vous ne percevrez rien à ce titre. Il en est prévenu. Cette décision est définitive.",
    label: "Motif",
    placeholder: "Geste commercial, retard dû à nos horaires…",
    hint: "Ce motif est conservé au journal ; il n'est pas envoyé au cycliste.",
    confirm: "Renoncer au dépassement",
  },
};

interface Props {
  /** `null` : fenêtre fermée. */
  kind: HostDecisionKind | null;
  /** Qui est concerné, rappelé sous le titre (nom du cycliste, créneau). */
  subject: string;
  busy: boolean;
  /** Avertissement propre à cette décision (pénalité de l'hôte), annoncé avant de confirmer. */
  notice?: string | null;
  onConfirm: (text: string) => void;
  onClose: () => void;
}

/** Confirmation d'une décision de l'hôte : conséquences annoncées avant, motif obligatoire. */
export default function HostDecisionDialog({ kind, subject, busy, notice, onConfirm, onClose }: Props) {
  const [text, setText] = useState("");
  // Un motif saisi pour une réservation ne doit pas réapparaître sur la suivante.
  useEffect(() => setText(""), [kind, subject]);

  // Garder le dernier contenu pendant l'animation de fermeture.
  const [lastKind, setLastKind] = useState<HostDecisionKind>("owner_cancel");
  useEffect(() => {
    if (kind) setLastKind(kind);
  }, [kind]);
  const copy = COPY[kind ?? lastKind];
  const valid = text.trim().length >= MIN;

  return (
    <Dialog open={kind !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid && !busy) onConfirm(text.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription>{subject}</DialogDescription>
          </DialogHeader>
          <p className="text-sm">{copy.consequence}</p>
          {notice && (
            <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">{notice}</p>
          )}
          <div className="space-y-1">
            <Label htmlFor="host-decision-text">{copy.label}</Label>
            <Textarea
              id="host-decision-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={copy.placeholder}
              maxLength={MAX}
              required
              aria-describedby="host-decision-hint"
            />
            <p id="host-decision-hint" className="text-xs text-muted-foreground">
              {copy.hint} {MIN} caractères au moins.
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              Retour
            </Button>
            <Button type="submit" variant="destructive" disabled={!valid || busy}>
              {busy ? "Enregistrement…" : copy.confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
