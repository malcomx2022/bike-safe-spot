import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import Navigation from "@/components/Navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Calendar } from "@/components/ui/calendar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import type { BlockDTO, ConciergeDTO, ReservationDTO } from "@/lib/apiTypes";
import { Ban, CalendarDays, CalendarOff, Loader2, PhoneCall, Plus, RefreshCw, Trash2, UserX } from "lucide-react";
import { formatMoney } from "@/lib/money";
import { paidAmountLabel } from "@/lib/paidAmount";
import { reservationStatusLabel } from "@/lib/reservationStatus";
import {
  canMarkNoShow,
  canOwnerCancel,
  canTraceContact,
  hostPenaltyEstimate,
  missingContacts,
  noShowPendingUntil,
  canWaiveOverstay,
  NO_SHOW_CONTACTS_REQUIRED,
} from "@/lib/hostDecisions";
import { useConfig } from "@/hooks/useConfig";
import HostDecisionDialog, { type HostDecisionKind } from "@/components/HostDecisionDialog";
import ContactAttemptDialog from "@/components/ContactAttemptDialog";
import type { ContactChannel } from "@/lib/apiTypes";

/** An entry shown on the agenda: either a booking or a capacity block. */
interface AgendaItem {
  id: string;
  kind: "reservation" | "block";
  start: Date;
  end: Date;
  label: string;
  detail: string;
  /** Places prises sur la capacité : 1 par réservation, `spots` par blocage. */
  spots: number;
  /** Une réservation terminée reste consultable, mais n'occupe plus le créneau. */
  past: boolean;
  /** La réservation d'origine, pour les décisions de l'hôte (annulation, non-présentation). */
  reservation?: ReservationDTO;
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const startOfMonth = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
const addMonths = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth() + n, 1);
const sameDay = (a: Date, b: Date) => startOfDay(a).getTime() === startOfDay(b).getTime();

/** True when [start, end) covers `day` — a booking can span several days. */
const covers = (item: AgendaItem, day: Date) => {
  const dayStart = startOfDay(day);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  return item.start < dayEnd && item.end > dayStart;
};

/**
 * L'année n'était jamais affichée : « 26/08 09:00 → 26/08 11:00 » ne dit pas de
 * quelle année il s'agit, ce qui compte dès qu'on navigue au-delà du 31 décembre.
 */
const timeRange = (item: AgendaItem, reference = new Date()) => {
  const withYear =
    item.start.getFullYear() !== reference.getFullYear() ||
    item.end.getFullYear() !== item.start.getFullYear();
  const fmt = (d: Date) =>
    d.toLocaleString("fr-FR", {
      day: "2-digit",
      month: "2-digit",
      ...(withYear ? { year: "numeric" as const } : {}),
      hour: "2-digit",
      minute: "2-digit",
    });
  return `${fmt(item.start)} → ${fmt(item.end)}`;
};

/** Valeur d'un `<input type="datetime-local">` pour une date locale donnée. */
const toLocalInput = (d: Date) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const conciergeStatusNote = (c: ConciergeDTO) => {
  if (c.approval_status === "pending") return "en attente de validation";
  if (c.approval_status === "rejected") return "refusée";
  if (!c.is_active) return "hors ligne";
  return null;
};


/** Statuts affichés dans l'agenda (les annulées n'occupent rien). */
const AGENDA_STATUSES = "pending,confirmed,in_progress,completed";
export default function OwnerAgenda() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const config = useConfig();

  const [concierges, setConcierges] = useState<ConciergeDTO[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [items, setItems] = useState<AgendaItem[]>([]);
  const [icalUrl, setIcalUrl] = useState("");
  const [day, setDay] = useState<Date>(new Date());
  const [month, setMonth] = useState<Date>(startOfMonth(new Date()));
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Lot H : la liste du serveur est plafonnée ; on dit quand l'agenda n'a pas tout reçu.
  const [truncated, setTruncated] = useState<{ shown: number; total: number } | null>(null);
  const [conciergesError, setConciergesError] = useState<string | null>(null);
  const [regenerating, setRegenerating] = useState(false);

  const [blockStart, setBlockStart] = useState("");
  const [blockEnd, setBlockEnd] = useState("");
  const [blockSpots, setBlockSpots] = useState(1);
  const [blockReason, setBlockReason] = useState("");
  const [blockBusy, setBlockBusy] = useState<string | null>(null);

  const [decision, setDecision] = useState<{ kind: HostDecisionKind; item: AgendaItem } | null>(null);
  const [decisionBusy, setDecisionBusy] = useState(false);
  // P1-11 : tentative de joindre le cycliste en retard, avant tout constat.
  const [contactFor, setContactFor] = useState<AgendaItem | null>(null);
  const [contactBusy, setContactBusy] = useState(false);

  // Lot C — course réseau : seule la dernière demande de chargement a le droit d'écrire.
  // Sans ce numéro, passer vite du site A au site B laissait la réponse de A (arrivée après
  // celle de B) afficher le planning et le lien iCal privé de A sous le nom de B.
  const loadSeq = useRef(0);
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  const selected = concierges.find((c) => c.id === selectedId) ?? null;
  const pool = selected?.available_capacity ?? 0;
  const monthKey = `${month.getFullYear()}-${month.getMonth()}`;

  // Dépendre de l'identifiant, pas de l'objet `user` : une nouvelle référence à
  // chaque rendu relancerait le chargement en boucle.
  const userId = user?.id;
  const loadConcierges = useCallback(() => {
    setConciergesError(null);
    return api
      .listMyConcierges()
      .then((list) => {
        setConcierges(list);
        setSelectedId((current) => current || list[0]?.id || "");
      })
      .catch((error) => {
        // Sans cette distinction, un appel en échec s'affichait comme un compte
        // sans conciergerie.
        setConcierges([]);
        setConciergesError(
          error instanceof ApiError ? error.message : "Impossible de charger vos conciergeries.",
        );
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!userId || userRole !== "owner") return;
    loadConcierges();
  }, [userId, userRole, loadConcierges]);

  const load = useCallback(
    async (conciergeId: string, windowMonth: Date) => {
      const seq = ++loadSeq.current;
      const stale = () => seq !== loadSeq.current;
      setLoading(true);
      setLoadError(null);
      // La fenêtre déborde d'un mois de chaque côté : les jours des mois voisins
      // affichés dans la grille restent renseignés, et un séjour à cheval sur la
      // limite ne disparaît pas.
      const from = addMonths(windowMonth, -1);
      const to = addMonths(windowMonth, 2);
      try {
        // Les annulées ne figurent pas dans l'agenda : inutile de les charger (et de
        // les compter contre le plafond de la liste).
        const filters = {
          scope: "owner" as const,
          conciergeId,
          status: AGENDA_STATUSES,
          from: from.toISOString(),
          to: to.toISOString(),
        };
        const [reservations, counts, blocks, calendar] = await Promise.all([
          api.listReservations(filters),
          api.reservationCounts(filters),
          api.listBlocks(conciergeId),
          api.conciergeCalendarUrl(conciergeId),
        ]);
        if (stale()) return;
        setTruncated(
          counts.total > reservations.length ? { shown: reservations.length, total: counts.total } : null,
        );
        const bookings: AgendaItem[] = (reservations as ReservationDTO[])
          .filter((r) => r.status !== "cancelled")
          .map((r) => ({
            id: r.id,
            kind: "reservation" as const,
            start: new Date(r.start_date),
            end: new Date(r.end_date),
            label: r.profiles?.full_name || "Réservation",
            detail: `${reservationStatusLabel(r.status)} · ${paidAmountLabel(r)}`,
            spots: 1,
            // `completed` n'occupe plus la capacité (cf. availability.ts) et ne
            // figure donc pas dans le flux iCal : l'afficher comme un créneau
            // pris ferait diverger l'agenda de l'application et celui auquel le
            // propriétaire s'abonne.
            past: r.status === "completed",
            reservation: r,
          }));
        const blocked: AgendaItem[] = (blocks as BlockDTO[]).map((b) => ({
          id: b.id,
          kind: "block" as const,
          start: new Date(b.start_date),
          end: new Date(b.end_date),
          label: b.reason || "Blocage",
          detail: `${b.spots} place(s) bloquée(s)`,
          spots: b.spots,
          past: false,
        }));
        setItems([...bookings, ...blocked].sort((a, b) => a.start.getTime() - b.start.getTime()));
        setIcalUrl(calendar.url);
      } catch (error) {
        // Le `catch` se contentait d'un toast sans rien réinitialiser : après une
        // bascule ratée, la page montrait le planning de la conciergerie
        // précédente sous le nom de la nouvelle — et son lien d'abonnement privé.
        if (stale()) return;
        setItems([]);
        setIcalUrl("");
        setTruncated(null);
        setLoadError(
          error instanceof ApiError ? error.message : "Impossible de charger l'agenda.",
        );
      } finally {
        if (!stale()) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!selectedId) return;
    // Vider avant de recharger : rien de l'ancienne conciergerie ne doit rester
    // à l'écran pendant que la nouvelle charge.
    setItems([]);
    setIcalUrl("");
    setTruncated(null);
    load(selectedId, month);
    // `month` est reconstruit à chaque rendu : c'est sa valeur qui compte.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, monthKey, load]);

  const occupying = useMemo(() => items.filter((i) => !i.past), [items]);

  /** Places prises un jour donné, réservations actives et blocages confondus. */
  const usedOn = useCallback(
    (target: Date) =>
      occupying.reduce((sum, item) => (covers(item, target) ? sum + item.spots : sum), 0),
    [occupying],
  );

  // Le calendrier ne connaissait qu'un état « occupé » : une journée à 1 place
  // sur 5 et une journée complète étaient peintes à l'identique.
  const { partialDays, fullDays } = useMemo(() => {
    const partial: Date[] = [];
    const full: Date[] = [];
    const seen = new Set<number>();
    for (const item of occupying) {
      const cursor = startOfDay(item.start);
      while (cursor < item.end) {
        const key = cursor.getTime();
        if (!seen.has(key)) {
          seen.add(key);
          const used = usedOn(cursor);
          if (used <= 0) {
            // rien à peindre
          } else if (pool > 0 && used >= pool) {
            full.push(new Date(cursor));
          } else {
            partial.push(new Date(cursor));
          }
        }
        cursor.setDate(cursor.getDate() + 1);
      }
    }
    return { partialDays: partial, fullDays: full };
  }, [occupying, usedOn, pool]);

  const dayItems = useMemo(() => items.filter((item) => covers(item, day)), [items, day]);
  const dayUsed = usedOn(day);

  const windowLabel = `${addMonths(month, -1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" })} → ${addMonths(month, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" })}`;
  const upcomingAll = useMemo(
    () => items.filter((item) => item.end >= new Date()),
    [items],
  );
  const upcoming = upcomingAll.slice(0, 10);

  const selectDay = (d: Date) => {
    setDay(d);
    if (d.getMonth() !== month.getMonth() || d.getFullYear() !== month.getFullYear()) {
      setMonth(startOfMonth(d));
    }
  };

  const openBlockForm = () => {
    const base = startOfDay(day);
    setBlockStart(toLocalInput(new Date(base.getTime() + 8 * 3_600_000)));
    setBlockEnd(toLocalInput(new Date(base.getTime() + 18 * 3_600_000)));
    setBlockSpots(Math.max(1, pool - dayUsed) || 1);
    setBlockReason("");
  };

  const submitBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || !blockStart || !blockEnd) return;
    setBlockBusy("create");
    try {
      await api.createBlock(selectedId, {
        start_date: new Date(blockStart).toISOString(),
        end_date: new Date(blockEnd).toISOString(),
        spots: blockSpots,
        reason: blockReason.trim() || undefined,
      });
      toast({ title: "Créneau bloqué", description: "Ces places ne sont plus réservables." });
      setBlockStart("");
      setBlockEnd("");
      setBlockReason("");
      await load(selectedId, month);
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Blocage impossible",
        description: error instanceof ApiError ? error.message : "Une erreur est survenue",
      });
    } finally {
      setBlockBusy(null);
    }
  };

  const removeBlock = async (id: string) => {
    if (!selectedId) return;
    setBlockBusy(id);
    try {
      await api.deleteBlock(selectedId, id);
      toast({ title: "Blocage retiré", description: "Les places redeviennent réservables." });
      await load(selectedId, month);
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Suppression impossible",
        description: error instanceof ApiError ? error.message : "Une erreur est survenue",
      });
    } finally {
      setBlockBusy(null);
    }
  };

  /** Annulation par l'hôte ou non-présentation : le serveur calcule remboursement et frais. */
  const submitDecision = async (text: string, photo?: File | null) => {
    if (!decision || !selectedId) return;
    const { kind, item } = decision;
    setDecisionBusy(true);
    try {
      if (kind === "waive_overstay") {
        await api.waiveOverstay(item.id, text);
        toast({ title: "Dépassement abandonné", description: "Le cycliste n'a plus rien à régler ; il est prévenu." });
        setDecision(null);
        await load(selectedId, month);
        return;
      }
      const result: { refund_amount: number; cancellation_fee: number; host_penalty?: number } =
        kind === "owner_cancel"
          ? await api.ownerCancelReservation(item.id, text)
          : await api.markNoShow(item.id, text, photo);
      const refund =
        result.refund_amount > 0
          ? `${formatMoney(result.refund_amount)} remboursé(s) au cycliste`
          : "Aucun paiement à rembourser";
      toast({
        title: kind === "owner_cancel" ? "Réservation annulée" : "Non-présentation enregistrée",
        description:
          kind === "no_show"
            ? `${formatMoney(result.cancellation_fee)} de frais retenus · ${refund}. Le cycliste est prévenu.`
            : result.host_penalty
              ? `${refund}. Pénalité de ${formatMoney(result.host_penalty)} déduite de vos prochains versements.`
              : `${refund}. Le cycliste est prévenu.`,
      });
      setDecision(null);
      await load(selectedId, month);
    } catch (error) {
      toast({
        variant: "destructive",
        title:
          kind === "owner_cancel"
            ? "Annulation impossible"
            : kind === "no_show"
              ? "Non-présentation refusée"
              : "Abandon impossible",
        description: error instanceof ApiError ? error.message : "Une erreur est survenue",
      });
    } finally {
      setDecisionBusy(false);
    }
  };

  const submitContact = async (input: { channel: ContactChannel; note?: string }) => {
    if (!contactFor || !selectedId) return;
    setContactBusy(true);
    try {
      const result = await api.traceContactAttempt(contactFor.id, input);
      const left = Math.max(0, result.required - result.attempts);
      toast({
        title: input.channel === "email" ? "Email envoyé au cycliste" : "Tentative tracée",
        description:
          left > 0
            ? `${result.attempts} tentative(s) sur ${result.required} avant de pouvoir constater une non-présentation.`
            : "Les tentatives exigées sont tracées : la non-présentation pourra être constatée après le délai de grâce.",
      });
      setContactFor(null);
      await load(selectedId, month);
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Tentative non enregistrée",
        description: error instanceof ApiError ? error.message : "Une erreur est survenue",
      });
    } finally {
      setContactBusy(false);
    }
  };

  // La pénalité ne concerne que l'hôte qui annule lui-même une réservation payée (un
  // admin qui annule à sa place n'en déclenche pas ; cette page est réservée à l'hôte).
  const penaltyNotice = (() => {
    const r = decision?.item.reservation;
    if (!r || decision?.kind !== "owner_cancel") return null;
    const estimate = hostPenaltyEstimate(r, config);
    if (estimate === 0) return null;
    return estimate === null
      ? "Annuler une réservation payée entraîne une pénalité, déduite de vos prochains versements."
      : `Cette réservation est payée : l'annuler entraîne une pénalité de ${formatMoney(estimate)}, déduite de vos prochains versements. En cas de force majeure, contactez le support pour en demander la remise.`;
  })();

  const regenerateIcalUrl = async () => {
    if (!selectedId) return;
    const siteId = selectedId;
    setRegenerating(true);
    try {
      const { url } = await api.regenerateConciergeCalendarUrl(siteId);
      // Site changé entre-temps : ne pas afficher ce lien sous le nom d'un autre site.
      if (selectedIdRef.current === siteId) setIcalUrl(url);
      toast({
        title: "Lien régénéré",
        description: "L'ancien lien ne fonctionne plus. Réabonnez vos agendas au nouveau.",
      });
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Régénération impossible",
        description: error instanceof ApiError ? error.message : "Une erreur est survenue",
      });
    } finally {
      setRegenerating(false);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }
  // Réservé à l'hôte, comme les autres pages /owner : un admin n'y verrait que les sites
  // dont il est lui-même propriétaire (aucun, en pratique) ; il agit depuis /admin.
  if (!user || userRole !== "owner") return <Navigate to="/" replace />;

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="owner" />
      <main id="contenu" className="max-w-6xl mx-auto p-6 space-y-6">
        <div className="flex items-center gap-3">
          <CalendarDays className="w-7 h-7" />
          <h1 className="text-3xl font-bold">Agenda</h1>
          {loading && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
        </div>

        {concierges.length === 0 ? (
          <div className="space-y-3">
            <p className="text-muted-foreground">
              {loading
                ? "Chargement…"
                : conciergesError
                  ? conciergesError
                  : "Vous n'avez pas encore de conciergerie."}
            </p>
            {conciergesError && !loading && (
              <Button variant="outline" onClick={() => { setLoading(true); loadConcierges(); }}>
                Réessayer
              </Button>
            )}
          </div>
        ) : (
          <>
            <Select value={selectedId} onValueChange={setSelectedId}>
              <SelectTrigger className="w-full sm:w-80" aria-label="Conciergerie">
                <SelectValue placeholder="Choisir une conciergerie" />
              </SelectTrigger>
              <SelectContent>
                {concierges.map((c) => {
                  // Une conciergerie en attente ou refusée n'a jamais de
                  // réservation : sans cette mention, son agenda vide n'avait
                  // aucune explication.
                  const note = conciergeStatusNote(c);
                  return (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                      {note ? ` — ${note}` : ""}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>

            {loadError ? (
              <div className="rounded-md border border-destructive/30 bg-destructive/5 p-6 text-center space-y-3">
                <p className="text-sm text-muted-foreground">{loadError}</p>
                <Button variant="outline" onClick={() => load(selectedId, month)}>
                  Réessayer
                </Button>
              </div>
            ) : (
              <>
                {truncated && (
                  <p
                    role="note"
                    className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
                  >
                    Agenda incomplet : {truncated.shown} réservations affichées sur {truncated.total} pour
                    ces trois mois. L'occupation affichée peut être sous-estimée ; le serveur, lui, compte
                    toutes les réservations.
                  </p>
                )}
                <div className="grid gap-6 md:grid-cols-2">
                  <Card>
                    <CardHeader>
                      <CardTitle>Calendrier</CardTitle>
                      <CardDescription>
                        {pool > 0 ? `${pool} place(s) ouvertes à la réservation` : "Aucune place ouverte"}
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <Calendar
                        mode="single"
                        selected={day}
                        onSelect={(d) => d && selectDay(d)}
                        month={month}
                        onMonthChange={(m) => setMonth(startOfMonth(m))}
                        modifiers={{ partial: partialDays, full: fullDays }}
                        modifiersClassNames={{
                          partial: "bg-bike-orange/20 font-semibold rounded-md",
                          full: "bg-destructive/20 font-semibold rounded-md",
                        }}
                      />
                      <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1.5">
                          <span className="inline-block w-3 h-3 rounded bg-bike-orange/20" />
                          Partiellement occupé
                        </span>
                        <span className="flex items-center gap-1.5">
                          <span className="inline-block w-3 h-3 rounded bg-destructive/20" />
                          Complet
                        </span>
                      </div>
                      <p className="mt-3 text-xs text-muted-foreground">
                        Les réservations terminées restent consultables dans le détail du jour,
                        mais n'occupent plus le créneau — comme dans le flux exporté ci-dessous.
                      </p>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle>
                        {day.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}
                      </CardTitle>
                      <CardDescription>
                        {/* Un blocage peut se poser sur une journée déjà pleine :
                            le serveur l'autorise (fermer des places déjà réservées
                            est un signal légitime). « 6 places prises sur 5 » se
                            lisait alors comme une erreur de calcul. */}
                        {pool <= 0
                          ? "Aucune place ouverte à la réservation"
                          : dayUsed > pool
                            ? `${dayUsed} place(s) engagée(s) pour ${pool} ouverte(s) — capacité dépassée`
                            : `${dayUsed} place(s) prise(s) sur ${pool} — ${pool - dayUsed} disponible(s)`}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {dayItems.length === 0 ? (
                        <p className="text-sm text-muted-foreground">Rien de prévu ce jour-là.</p>
                      ) : (
                        dayItems.map((item) => (
                          <div key={item.id} className="rounded-md border p-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium">{item.label}</span>
                              <div className="flex items-center gap-1">
                                <Badge variant={item.kind === "block" ? "secondary" : "outline"}>
                                  {item.kind === "block"
                                    ? "Blocage"
                                    : item.past
                                      ? "Terminée"
                                      : "Réservation"}
                                </Badge>
                                {item.kind === "block" && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7"
                                    aria-label={`Retirer le blocage ${item.label}`}
                                    disabled={blockBusy === item.id}
                                    onClick={() => removeBlock(item.id)}
                                  >
                                    {blockBusy === item.id ? (
                                      <Loader2 className="w-4 h-4 animate-spin" />
                                    ) : (
                                      <Trash2 className="w-4 h-4 text-destructive" />
                                    )}
                                  </Button>
                                )}
                              </div>
                            </div>
                            <p className="text-sm text-muted-foreground">{timeRange(item)}</p>
                            <p className="text-sm text-muted-foreground">{item.detail}</p>
                            {item.reservation && <HostActions item={item} onDecide={setDecision} onContact={setContactFor} />}
                          </div>
                        ))
                      )}
                    </CardContent>
                  </Card>
                </div>

                {/* Bloquer un créneau — l'agenda montrait les blocages sans permettre
                    d'en poser un : il fallait ressortir vers la fiche conciergerie. */}
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <CalendarOff className="w-5 h-5" /> Bloquer un créneau
                    </CardTitle>
                    <CardDescription>
                      Rendez des places indisponibles (maintenance, fermeture) sans toucher aux
                      réservations déjà prises.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {!blockStart && !blockEnd ? (
                      <Button variant="outline" onClick={openBlockForm} disabled={pool === 0}>
                        <Plus className="w-4 h-4 mr-2" />
                        Bloquer le {day.toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}
                      </Button>
                    ) : (
                      <form onSubmit={submitBlock} className="space-y-3">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-1">
                            <Label htmlFor="agenda-block-start">Début</Label>
                            <Input
                              id="agenda-block-start"
                              type="datetime-local"
                              value={blockStart}
                              onChange={(e) => setBlockStart(e.target.value)}
                              required
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="agenda-block-end">Fin</Label>
                            <Input
                              id="agenda-block-end"
                              type="datetime-local"
                              value={blockEnd}
                              onChange={(e) => setBlockEnd(e.target.value)}
                              required
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="agenda-block-spots">Places bloquées</Label>
                            <Input
                              id="agenda-block-spots"
                              type="number"
                              min={1}
                              max={selected?.capacity ?? 1}
                              value={blockSpots}
                              onChange={(e) => setBlockSpots(Number(e.target.value))}
                              required
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="agenda-block-reason">Motif (facultatif)</Label>
                            <Input
                              id="agenda-block-reason"
                              value={blockReason}
                              onChange={(e) => setBlockReason(e.target.value)}
                              placeholder="Travaux, congés…"
                            />
                          </div>
                        </div>
                        <div className="flex gap-2">
                          <Button type="submit" disabled={blockBusy === "create"}>
                            {blockBusy === "create" ? "Enregistrement…" : "Bloquer ce créneau"}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => {
                              setBlockStart("");
                              setBlockEnd("");
                              setBlockReason("");
                            }}
                          >
                            Annuler
                          </Button>
                        </div>
                      </form>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>Prochaines échéances</CardTitle>
                    <CardDescription>
                      {upcomingAll.length === 0
                        ? `Sur la fenêtre chargée (${windowLabel})`
                        : upcomingAll.length > upcoming.length
                          ? `${upcoming.length} sur ${upcomingAll.length} — fenêtre ${windowLabel}`
                          : `${upcomingAll.length} sur la fenêtre ${windowLabel}`}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {upcoming.length === 0 ? (
                      <p className="text-sm text-muted-foreground">Aucune échéance à venir.</p>
                    ) : (
                      upcoming.map((item) => (
                        <div key={item.id} className="flex items-center justify-between gap-3 text-sm">
                          <span className="flex items-center gap-2 min-w-0">
                            {/* Un blocage et une réservation s'affichaient à
                                l'identique : « Travaux de toiture » ressemblait
                                à un nom de client. */}
                            <Badge variant={item.kind === "block" ? "secondary" : "outline"}>
                              {item.kind === "block" ? "Blocage" : "Réservation"}
                            </Badge>
                            <span className="truncate">{item.label}</span>
                          </span>
                          <span className="text-muted-foreground whitespace-nowrap">
                            {timeRange(item)}
                          </span>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>S'abonner depuis son agenda</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    <p className="text-sm text-muted-foreground">
                      Collez ce lien dans Google Agenda, Apple Calendrier ou Outlook pour suivre les
                      créneaux occupés. Le flux ne contient aucune donnée sur vos clients ; traitez-le
                      comme un lien privé.
                    </p>
                    <div className="flex gap-2">
                      <Input
                        readOnly
                        value={icalUrl}
                        aria-label="Lien d'abonnement à l'agenda"
                        onFocus={(e) => e.currentTarget.select()}
                      />
                      <Button
                        variant="outline"
                        disabled={!icalUrl}
                        onClick={() => {
                          navigator.clipboard?.writeText(icalUrl);
                          toast({ title: "Lien copié" });
                        }}
                      >
                        Copier
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <Button variant="ghost" size="sm" onClick={regenerateIcalUrl} disabled={regenerating}>
                        <RefreshCw className="w-4 h-4 mr-2" />
                        {regenerating ? "Régénération…" : "Régénérer le lien"}
                      </Button>
                      <p className="text-xs text-muted-foreground">
                        La régénération invalide immédiatement le lien précédent, pour cette
                        conciergerie uniquement. Les agendas déjà abonnés cesseront de se mettre à
                        jour.
                      </p>
                    </div>
                  </CardContent>
                </Card>
              </>
            )}
          </>
        )}
      </main>
      <HostDecisionDialog
        kind={decision?.kind ?? null}
        subject={decision ? `${decision.item.label} · ${timeRange(decision.item)}` : ""}
        busy={decisionBusy}
        notice={penaltyNotice}
        onConfirm={submitDecision}
        onClose={() => setDecision(null)}
      />
      <ContactAttemptDialog
        open={contactFor !== null}
        subject={contactFor ? `${contactFor.label} · ${timeRange(contactFor)}` : ""}
        done={contactFor?.reservation?.no_show_contacts ?? 0}
        busy={contactBusy}
        onConfirm={submitContact}
        onClose={() => setContactFor(null)}
      />
    </div>
  );
}

/**
 * Ce que l'hôte peut décider sur une réservation du jour. Rien n'est proposé une
 * fois le vélo déposé : la suite passe par la validation du retrait.
 */
function HostActions({
  item,
  onDecide,
  onContact,
}: {
  item: AgendaItem;
  onDecide: (d: { kind: HostDecisionKind; item: AgendaItem }) => void;
  onContact: (item: AgendaItem) => void;
}) {
  const r = item.reservation!;
  const cancellable = canOwnerCancel(r);
  const noShow = canMarkNoShow(r);
  const graceUntil = noShowPendingUntil(r);
  const overstayDue = canWaiveOverstay(r);
  const traceable = canTraceContact(r);
  const missing = missingContacts(r);
  if (!cancellable && !noShow && !graceUntil && !overstayDue && !traceable) return null;
  return (
    <div className="mt-2 space-y-1">
      {overstayDue && (
        <p className="text-xs text-muted-foreground">
          Dépassement de {formatMoney(r.overstay_amount ?? 0)} en attente de règlement par le cycliste.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {overstayDue && (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Renoncer au dépassement de ${item.label}`}
            onClick={() => onDecide({ kind: "waive_overstay", item })}
          >
            Renoncer au dépassement
          </Button>
        )}
        {traceable && (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Tracer une tentative de contact de ${item.label}`}
            onClick={() => onContact(item)}
          >
            <PhoneCall className="w-4 h-4 mr-1" />
            Tenter de joindre
          </Button>
        )}
        {noShow && (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Déclarer la non-présentation de ${item.label}`}
            disabled={missing > 0}
            onClick={() => onDecide({ kind: "no_show", item })}
          >
            <UserX className="w-4 h-4 mr-1" />
            Non-présentation
          </Button>
        )}
        {cancellable && (
          <Button
            variant="outline"
            size="sm"
            className="text-destructive"
            aria-label={`Annuler la réservation de ${item.label}`}
            onClick={() => onDecide({ kind: "owner_cancel", item })}
          >
            <Ban className="w-4 h-4 mr-1" />
            Annuler
          </Button>
        )}
      </div>
      {(noShow || graceUntil) && (
        <p className="text-xs text-muted-foreground">
          Tentatives de contact : {Math.min(r.no_show_contacts ?? 0, NO_SHOW_CONTACTS_REQUIRED)}/{NO_SHOW_CONTACTS_REQUIRED}
          {missing > 0 ? " — à tracer avant de constater une non-présentation." : "."}
        </p>
      )}
      {graceUntil && (
        <p className="text-xs text-muted-foreground">
          Non-présentation constatable à partir du{" "}
          {graceUntil.toLocaleString("fr-FR", {
            day: "2-digit",
            month: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
          })}{" "}
          (délai de grâce).
        </p>
      )}
    </div>
  );
}
