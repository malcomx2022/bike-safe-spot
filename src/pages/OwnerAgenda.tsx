import { useEffect, useMemo, useState } from "react";
import { Navigate } from "react-router-dom";
import Navigation from "@/components/Navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Calendar } from "@/components/ui/calendar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import type { BlockDTO, ConciergeDTO, ReservationDTO } from "@/lib/apiTypes";
import { CalendarDays, RefreshCw } from "lucide-react";
import { formatMoney } from "@/lib/money";
import { reservationStatusLabel } from "@/lib/reservationStatus";

/** An entry shown on the agenda: either a booking or a capacity block. */
interface AgendaItem {
  id: string;
  kind: "reservation" | "block";
  start: Date;
  end: Date;
  label: string;
  detail: string;
  /** Une réservation terminée reste consultable, mais n'occupe plus le créneau. */
  past: boolean;
}

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** True when [start, end) covers `day` — a booking can span several days. */
const covers = (item: AgendaItem, day: Date) => {
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  return item.start < dayEnd && item.end > dayStart;
};

const timeRange = (item: AgendaItem) => {
  const fmt = (d: Date) => d.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  return `${fmt(item.start)} → ${fmt(item.end)}`;
};

export default function OwnerAgenda() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();

  const [concierges, setConcierges] = useState<ConciergeDTO[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [items, setItems] = useState<AgendaItem[]>([]);
  const [icalUrl, setIcalUrl] = useState("");
  const [day, setDay] = useState<Date>(new Date());
  const [loading, setLoading] = useState(true);
  const [conciergesError, setConciergesError] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  // Dépendre de l'identifiant, pas de l'objet `user` : une nouvelle référence à
  // chaque rendu relancerait le chargement en boucle.
  const userId = user?.id;
  useEffect(() => {
    if (!userId || (userRole !== "owner" && userRole !== "admin")) return;
    api
      .listMyConcierges()
      .then((list) => {
        setConcierges(list);
        setSelectedId((current) => current || list[0]?.id || "");
      })
      .catch(() => {
        // Sans cette distinction, un appel en échec s'affichait comme un compte
        // sans conciergerie.
        setConcierges([]);
        setConciergesError(true);
      })
      .finally(() => setLoading(false));
  }, [userId, userRole]);

  useEffect(() => {
    if (!selectedId) return;
    setLoading(true);
    Promise.all([
      api.listReservations({ scope: "owner", conciergeId: selectedId }),
      api.listBlocks(selectedId),
      api.conciergeCalendarUrl(selectedId),
    ])
      .then(([reservations, blocks, calendar]) => {
        const bookings: AgendaItem[] = (reservations as ReservationDTO[])
          .filter((r) => r.status !== "cancelled")
          .map((r) => ({
            id: r.id,
            kind: "reservation" as const,
            start: new Date(r.start_date),
            end: new Date(r.end_date),
            label: r.profiles?.full_name || "Réservation",
            detail: `${reservationStatusLabel(r.status)} · ${formatMoney(r.total_amount)}`,
            // `completed` n'occupe plus la capacité (cf. availability.ts) et ne
            // figure donc pas dans le flux iCal : l'afficher comme un créneau
            // pris ferait diverger l'agenda de l'application et celui auquel le
            // propriétaire s'abonne.
            past: r.status === "completed",
          }));
        const blocked: AgendaItem[] = (blocks as BlockDTO[]).map((b) => ({
          id: b.id,
          kind: "block" as const,
          start: new Date(b.start_date),
          end: new Date(b.end_date),
          label: b.reason || "Blocage",
          detail: `${b.spots} place(s) bloquée(s)`,
          past: false,
        }));
        setItems([...bookings, ...blocked].sort((a, b) => a.start.getTime() - b.start.getTime()));
        setIcalUrl(calendar.url);
      })
      .catch((error) => {
        toast({
          variant: "destructive",
          title: "Chargement impossible",
          description: error instanceof ApiError ? error.message : "Une erreur est survenue",
        });
      })
      .finally(() => setLoading(false));
  }, [selectedId, toast]);

  const busyDays = useMemo(() => {
    const days: Date[] = [];
    for (const item of items) {
      if (item.past) continue;
      const cursor = new Date(item.start.getFullYear(), item.start.getMonth(), item.start.getDate());
      while (cursor < item.end) {
        if (!days.some((d) => sameDay(d, cursor))) days.push(new Date(cursor));
        cursor.setDate(cursor.getDate() + 1);
      }
    }
    return days;
  }, [items]);

  const regenerateIcalUrl = async () => {
    if (!selectedId) return;
    setRegenerating(true);
    try {
      const { url } = await api.regenerateConciergeCalendarUrl(selectedId);
      setIcalUrl(url);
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

  const dayItems = useMemo(() => items.filter((item) => covers(item, day)), [items, day]);
  const upcoming = useMemo(
    () => items.filter((item) => item.end >= new Date()).slice(0, 10),
    [items],
  );

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }
  if (!user || (userRole !== "owner" && userRole !== "admin")) return <Navigate to="/" replace />;

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType={userRole === "admin" ? "admin" : "owner"} />
      <div className="max-w-6xl mx-auto p-6 space-y-6">
        <div className="flex items-center gap-3">
          <CalendarDays className="w-7 h-7" />
          <h1 className="text-3xl font-bold">Agenda</h1>
        </div>

        {concierges.length === 0 ? (
          <p className="text-muted-foreground">
            {loading
              ? "Chargement…"
              : conciergesError
                ? "Impossible de charger vos conciergeries."
                : "Vous n'avez pas encore de conciergerie."}
          </p>
        ) : (
          <>
            <Select value={selectedId} onValueChange={setSelectedId}>
              <SelectTrigger className="w-full sm:w-80">
                <SelectValue placeholder="Choisir une conciergerie" />
              </SelectTrigger>
              <SelectContent>
                {concierges.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <div className="grid gap-6 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>Calendrier</CardTitle>
                </CardHeader>
                <CardContent>
                  <Calendar
                    mode="single"
                    selected={day}
                    onSelect={(d) => d && setDay(d)}
                    modifiers={{ busy: busyDays }}
                    modifiersClassNames={{ busy: "bg-primary/15 font-semibold rounded-md" }}
                  />
                  <p className="mt-3 text-xs text-muted-foreground">
                    Les jours grisés comportent au moins un créneau occupé. Les réservations
                    terminées restent consultables dans le détail du jour, mais n'occupent plus
                    le créneau — comme dans le flux exporté ci-dessous.
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>
                    {day.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {dayItems.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Rien de prévu ce jour-là.</p>
                  ) : (
                    dayItems.map((item) => (
                      <div key={item.id} className="rounded-md border p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{item.label}</span>
                          <Badge variant={item.kind === "block" ? "secondary" : "outline"}>
                            {item.kind === "block" ? "Blocage" : item.past ? "Terminée" : "Réservation"}
                          </Badge>
                        </div>
                        <p className="text-sm text-muted-foreground">{timeRange(item)}</p>
                        <p className="text-sm text-muted-foreground">{item.detail}</p>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardHeader>
                <CardTitle>Prochaines échéances</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {upcoming.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Aucune échéance à venir.</p>
                ) : (
                  upcoming.map((item) => (
                    <div key={item.id} className="flex items-center justify-between gap-3 text-sm">
                      <span>{item.label}</span>
                      <span className="text-muted-foreground">{timeRange(item)}</span>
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
      </div>
    </div>
  );
}
