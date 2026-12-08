import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import QRCode from 'qrcode';
import { Loader2, WifiOff } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { useAuth } from '@/hooks/useAuth';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { api, ApiError } from '@/lib/api';
import { buildQrUrl, fromB64url, opensNow, readCards, saveCards, STEP_MS, totpCode, type AccessCard } from '@/lib/access';

const day = (iso: string) => format(new Date(iso), 'd MMMM yyyy', { locale: fr });

/** Recharge les identifiants de chaque pass ouvrant l'accès, et les garde pour le hors ligne. */
/** Lot Z : seuls ces refus retirent une carte (pass introuvable, accès coupé). */
const CARD_GONE = [404, 409];

async function refreshCards(userId: string): Promise<AccessCard[]> {
  const passes = (await api.listMyPasses()).filter((p) => opensNow(p));
  const saved = readCards();
  const previous = saved?.user_id === userId ? saved.cards : [];
  const cards = await Promise.all(
    passes.map(async (p) => {
      try {
        const c = await api.getPassCredential(p.id);
        const { pass_id, site_id, token, pin_secret, expires_at } = c;
        return { pass_id, site_id, token, pin_secret, expires_at, site_name: p.concierge_services!.name };
      } catch (error) {
        // 404/409 : pass introuvable ou accès coupé sur incident — la carte disparaît de
        // l'appareil. Toute autre erreur (5xx, 429, réseau) garde la carte déjà enregistrée.
        if (error instanceof ApiError && CARD_GONE.includes(error.status)) return null;
        return previous.find((c) => c.pass_id === p.id) ?? null;
      }
    }),
  );
  const kept = cards.filter((c): c is AccessCard => c !== null);
  saveCards(userId, kept);
  return kept;
}

/** QR du moment (jeton signé + code TOTP) et PIN, renouvelés toutes les 30 s, sans réseau. */
function AccessCardView({ card }: { card: AccessCard }) {
  const [now, setNow] = useState(Date.now);
  const [code, setCode] = useState<string | null>(null);
  const [qr, setQr] = useState('');
  const step = Math.floor(now / STEP_MS);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    let live = true;
    (async () => {
      const c = await totpCode(fromB64url(card.pin_secret), step * STEP_MS);
      // Un lien, et non le jeton brut : l'appareil photo d'un iPhone l'ouvre sur /controle.
      const url = await QRCode.toDataURL(buildQrUrl(`${card.token}.${c}`), { width: 300, margin: 2 });
      if (live) {
        setCode(c);
        setQr(url);
      }
    })();
    return () => {
      live = false;
    };
  }, [card, step]);

  const left = Math.ceil(((step + 1) * STEP_MS - now) / 1000);
  return (
    <Card>
      <CardHeader className="text-center">
        <CardTitle className="text-lg">{card.site_name}</CardTitle>
        <p className="text-sm text-muted-foreground">Pass valable jusqu’au {day(card.expires_at)}</p>
      </CardHeader>
      <CardContent className="flex flex-col items-center gap-4">
        {qr ? (
          <div className="bg-white p-3 rounded-lg shadow-sm">
            <img src={qr} alt={`QR code d’accès à ${card.site_name}`} className="w-full max-w-[16rem]" />
          </div>
        ) : (
          <div className="w-64 h-64 bg-muted animate-pulse rounded-lg" />
        )}
        <div className="text-center">
          <p className="text-sm text-muted-foreground">ou code PIN</p>
          <p className="text-4xl font-bold tracking-widest" data-testid="access-pin">
            {code ?? '······'}
          </p>
          <p className="text-xs text-muted-foreground mt-1">Nouveau code dans {left} s</p>
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * « Mon accès » (lot C2) : le cycliste présente son pass à l'entrée du site. Fonctionne sans
 * réseau avec les identifiants enregistrés lors de la dernière visite en ligne — y compris
 * session non restaurée, l'appareil étant celui du cycliste (secrets effacés à la déconnexion).
 */
export default function PassAccess() {
  const { user, loading: authLoading } = useAuth();
  const [cards, setCards] = useState<AccessCard[] | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const userId = user?.id;

  useEffect(() => {
    if (authLoading) return;
    const cached = readCards();
    const fallback = () => {
      const usable = cached && (!userId || cached.user_id === userId) ? cached : null;
      setCards(usable?.cards ?? []);
      setSavedAt(usable?.saved_at ?? '');
    };
    if (!userId) return fallback();
    let live = true;
    refreshCards(userId)
      .then((c) => {
        if (!live) return;
        setCards(c);
        setSavedAt(null);
      })
      .catch(() => live && fallback());
    return () => {
      live = false;
    };
  }, [userId, authLoading]);

  const valid = (cards ?? []).filter((c) => Date.parse(c.expires_at) > Date.now());

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType="user" />
      <main id="contenu" className="container mx-auto px-4 py-8 max-w-md space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Mon accès</h1>
          <p className="text-sm text-muted-foreground">
            Présentez le QR code à l’entrée — il se lit avec l’appareil photo de n’importe quel téléphone —, ou
            dictez le code PIN. Une capture d’écran ne sert pas : le code change toutes les 30 secondes.
          </p>
        </div>

        {savedAt && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <WifiOff className="w-4 h-4" aria-hidden />
            Serveur injoignable : identifiants enregistrés le{' '}
            {format(new Date(savedAt), "d MMMM 'à' HH:mm", { locale: fr })}. Si votre code est refusé
            à l’entrée, rouvrez cette page avec du réseau : le site a pu renouveler ses codes.
          </p>
        )}

        {cards === null ? (
          <Loader2 className="w-6 h-6 animate-spin" aria-label="Chargement de vos accès" />
        ) : valid.length === 0 ? (
          <div className="space-y-3">
            <p className="text-muted-foreground">
              {savedAt !== null
                ? 'Ouvrez cette page une fois avec du réseau pour enregistrer votre accès sur cet appareil.'
                : 'Aucun pass ne vous donne accès en ce moment.'}
            </p>
            <Button asChild variant="outline">
              <Link to={user ? '/passes' : '/auth'}>{user ? 'Mes pass' : 'Se connecter'}</Link>
            </Button>
          </div>
        ) : (
          <ul className="space-y-4">
            {valid.map((c) => (
              <li key={c.pass_id}>
                <AccessCardView card={c} />
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
