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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ContactChannel } from "@/lib/apiTypes";
import { NO_SHOW_CONTACTS_REQUIRED } from "@/lib/hostDecisions";

const CHANNELS: Record<ContactChannel, { label: string; hint: string }> = {
  email: {
    label: "Email envoyé par la plateforme",
    hint: "La plateforme prévient le cycliste que vous l'attendez et lui rappelle l'heure du constat possible.",
  },
  sms: { label: "SMS envoyé", hint: "Vous déclarez avoir envoyé un SMS au cycliste." },
  phone: { label: "Appel téléphonique", hint: "Vous déclarez avoir appelé le cycliste." },
};

interface Props {
  open: boolean;
  /** Qui est concerné (nom du cycliste, créneau). */
  subject: string;
  /** Tentatives déjà tracées. */
  done: number;
  busy: boolean;
  onConfirm: (input: { channel: ContactChannel; note?: string }) => void;
  onClose: () => void;
}

/**
 * P1-11 (DECISIONS_JURIDIQUES § 2.3) : l'hôte trace chaque tentative de joindre le
 * cycliste en retard ; deux sont exigées avant de constater une non-présentation.
 */
export default function ContactAttemptDialog({ open, subject, done, busy, onConfirm, onClose }: Props) {
  const [channel, setChannel] = useState<ContactChannel>("email");
  const [note, setNote] = useState("");
  useEffect(() => {
    if (open) {
      setChannel("email");
      setNote("");
    }
  }, [open, subject]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) onConfirm({ channel, note: note.trim() || undefined });
          }}
        >
          <DialogHeader>
            <DialogTitle>Tracer une tentative de contact</DialogTitle>
            <DialogDescription>{subject}</DialogDescription>
          </DialogHeader>
          <p className="text-sm">
            Avant de constater une non-présentation, tentez au moins {NO_SHOW_CONTACTS_REQUIRED} fois de joindre le
            cycliste. {done > 0 ? `${done} tentative(s) déjà tracée(s).` : "Aucune tentative tracée pour l'instant."}
          </p>
          <div className="space-y-1">
            <Label htmlFor="contact-channel">Moyen</Label>
            <Select value={channel} onValueChange={(v) => setChannel(v as ContactChannel)}>
              <SelectTrigger id="contact-channel" aria-label="Moyen de contact">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(CHANNELS) as ContactChannel[]).map((c) => (
                  <SelectItem key={c} value={c}>
                    {CHANNELS[c].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{CHANNELS[channel].hint}</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="contact-note">Note (facultatif)</Label>
            <Textarea
              id="contact-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Messagerie, pas de réponse…"
              maxLength={500}
            />
            <p className="text-xs text-muted-foreground">Conservée au dossier ; elle n'est pas envoyée au cycliste.</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              Retour
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Enregistrement…" : "Tracer la tentative"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
