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
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { noShowPhotoProblem } from "@/lib/noShowPhoto";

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
  /** `photo` : constat de non-présentation seulement, facultative, déjà attestée. */
  onConfirm: (text: string, photo?: File | null) => void;
  onClose: () => void;
}

/** Confirmation d'une décision de l'hôte : conséquences annoncées avant, motif obligatoire. */
export default function HostDecisionDialog({ kind, subject, busy, notice, onConfirm, onClose }: Props) {
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [attested, setAttested] = useState(false);
  // Un motif ou une photo saisis pour une réservation ne doivent pas réapparaître sur la suivante.
  useEffect(() => {
    setText("");
    setPhoto(null);
    setPhotoError(null);
    setAttested(false);
  }, [kind, subject]);

  // Garder le dernier contenu pendant l'animation de fermeture.
  const [lastKind, setLastKind] = useState<HostDecisionKind>("owner_cancel");
  useEffect(() => {
    if (kind) setLastKind(kind);
  }, [kind]);
  const copy = COPY[kind ?? lastKind];
  const withPhoto = kind === "no_show" && photo !== null;
  const valid = text.trim().length >= MIN && (!withPhoto || attested);

  return (
    <Dialog open={kind !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid && !busy) onConfirm(text.trim(), kind === "no_show" ? photo : undefined);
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
          {kind === "no_show" && (
            <fieldset className="space-y-2 rounded-md border p-3">
              <legend className="px-1 text-sm font-medium">Photo de l&apos;emplacement vide (facultative)</legend>
              <p id="no-show-photo-rules" className="text-xs text-muted-foreground">
                Photographiez seulement l&apos;emplacement : <strong>pas de personne, pas de plaque</strong>, pas de
                vélo d&apos;un tiers. JPEG ou PNG, 5 Mo au plus. La photo reste privée (vous et l&apos;équipe
                BikeConciergerie) et est supprimée après 30 jours. Sans photo, les frais retenus sont limités à la
                première heure (au premier jour pour plus de 24 h réservées).
              </p>
              <Label htmlFor="no-show-photo" className="sr-only">
                Photo de l&apos;emplacement vide
              </Label>
              <Input
                id="no-show-photo"
                type="file"
                accept="image/jpeg,image/png"
                aria-describedby="no-show-photo-rules"
                aria-invalid={photoError ? true : undefined}
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  const problem = file ? noShowPhotoProblem(file) : null;
                  setPhotoError(problem);
                  setPhoto(file && !problem ? file : null);
                  setAttested(false);
                  if (problem) e.target.value = "";
                }}
              />
              {photoError && (
                <p role="alert" className="text-xs text-destructive">
                  {photoError}
                </p>
              )}
              {photo && (
                <div className="flex items-start gap-2">
                  <Checkbox
                    id="no-show-photo-attestation"
                    checked={attested}
                    onCheckedChange={(checked) => setAttested(checked === true)}
                    disabled={busy}
                  />
                  <Label htmlFor="no-show-photo-attestation" className="text-sm font-normal leading-snug">
                    J&apos;atteste que cette photo ne montre que l&apos;emplacement : ni personne, ni plaque, ni vélo
                    d&apos;un tiers.
                  </Label>
                </div>
              )}
            </fieldset>
          )}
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
