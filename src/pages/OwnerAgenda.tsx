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
import { CalendarDays } from "lucide-react";

/** An entry shown on the agenda: either a booking or a capacity block. */
interface AgendaItem {
  id: string;
  kind: "reservation" | "block";
  start: Date;
  end: Date;
  label: string;
  detail: string;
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

  useEffect(() => {
    if (!user || (userRole !== "owner" && userRole !== "admin")) return;
    api
      .listMyConcierges()
      .then((list) => {
        setConcierges(list);
        setSelectedId((current) => current || list[0]?.id || "");
      })
      .catch(() => setConcierges([]))
      .finally(() => setLoading(false));
  }, [user, userRole]);

  useEffect(() => {
    if (!selectedId) return;
    setLoading(true);
    Promise.all([
      api.listReservations({ scope: "owner" }),
      api.listBlocks(selectedId),
      api.conciergeCalendarUrl(selectedId),
    ])
      .then(([reservations, blocks, calendar]) => {
        const bookings: AgendaItem[] = (reservations as ReservationDTO[])
          .filter((r) => r.concierge_id === selectedId && r.status !== "cancelled")
          .map((r) => ({
            id: r.id,
            kind: "reservation" as const,
            start: new Date(r.start_date),
            end: new Date(r.end_date),
            label: r.profiles?.full_name || "Réservation",
            detail: `${r.status} · ${r.total_amount} €`,
          }));
        const blocked: AgendaItem[] = (blocks as BlockDTO[]).map((b) => ({
          id: b.id,
          kind: "block" as const,
          start: new Date(b.start_date),
          end: new Date(b.end_date),
          label: b.reason || "Blocage",
          detail: `${b.spots} place(s) bloquée(s)`,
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
      const cursor = new Date(item.start.getFullYear(), item.start.getMonth(), item.start.getDate());
      while (cursor < item.end) {
        if (!days.some((d) => sameDay(d, cursor))) days.push(new Date(cursor));
        cursor.setDate(cursor.getDate() + 1);
      }
    }
    return days;
  }, [items]);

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
      <Navigation userType="owner" />
      <div className="max-w-6xl mx-auto p-6 space-y-6">
        <div className="flex items-center gap-3">
          <CalendarDays className="w-7 h-7" />
          <h1 className="text-3xl font-bold">Agenda</h1>
        </div>

        {concierges.length === 0 ? (
          <p className="text-muted-foreground">
            {loading ? "Chargement…" : "Vous n'avez pas encore de conciergerie."}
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
                    Les jours grisés comportent au moins une réservation ou un blocage.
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
                            {item.kind === "block" ? "Blocage" : "Réservation"}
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
                  <Input readOnly value={icalUrl} onFocus={(e) => e.currentTarget.select()} />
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
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
