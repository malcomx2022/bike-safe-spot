import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle, Key, Loader2, QrCode, RefreshCw, WifiOff, XCircle } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import Navigation from '@/components/Navigation';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import QrScanner from '@/components/QrScanner';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, ApiError } from '@/lib/api';
import {
  cachedBundles,
  dropBundle,
  checkOffline,
  parseQrInput,
  qrSiteId,
  readBundle,
  readQueue,
  removeQueued,
  readRejects,
  saveBundle,
  saveQueue,
  saveRejects,
  type CachedBundle,
} from '@/lib/access';

/** `canRevoke` : couper l'accès d'un pass (hôte, admin, owner/manager — `SITE_MANAGERS` du serveur). */
type Site = { id: string; name: string; canRevoke?: boolean };
type Result = { granted: boolean; offline: boolean; message: string; passId?: string };

const when = (iso: string) => format(new Date(iso), "d MMM 'à' HH:mm", { locale: fr });
const SITE_STAFF = ['owner', 'manager', 'staff'];
/** Lot AF (F4) : rôles qui coupent l'accès d'un pass (`setAccessRevoked`, serveur). */
const SITE_MANAGERS = ['owner', 'manager'];
/** Refus définitifs du serveur ; le reste (réseau, session, 429, 5xx) se réessaie plus tard. */
/** Refus définitifs du serveur ; toute autre erreur laisse la décision au contrôle hors ligne. */
const FINAL = [400, 403, 404, 409];
const BUNDLE_REFUSED = [403, 404];
/**
 * Réseau lent ou capté (portail Wi-Fi) : au-delà, l'appareil tranche seul plutôt que de bloquer
 * l'entrée. ponytail: si la requête aboutit quand même côté serveur, l'entrée mise en file
 * reviendra « déjà servi (rejeu) » à la synchronisation — fausse alerte, sans double entrée.
 */
const ONLINE_TIMEOUT_MS = 6000;
/** Jeton porté par le fragment du lien scanné (`/controle#qr=…`) : '' sans lien, null si illisible. */
const linkedToken = (hash: string) => {
  if (!new URLSearchParams(hash.slice(1)).has('qr')) return '';
  return parseQrInput(`/controle${hash}`);
};
/** Lot C : le minuteur est annulé dès que la réponse arrive (il restait armé 6 s à chaque contrôle). */
const withTimeout = <T,>(p: Promise<T>) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ONLINE_TIMEOUT_MS);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
};

/** Sites que ce compte peut contrôler : les siens (hôte) et ceux de ses organisations opérateur. */
async function loadSites(role: string | null): Promise<Site[]> {
  const sites = new Map<string, Site>();
  const add = (id: string, name: string, canRevoke: boolean) =>
    sites.set(id, { id, name, canRevoke: canRevoke || !!sites.get(id)?.canRevoke });
  if (role === 'owner' || role === 'admin') for (const c of await api.listMyConcierges()) add(c.id, c.name, true);
  const orgs = (await api.listMyOrganizations()).filter(
    (o) => o.type === 'operator' && o.status !== 'suspended' && SITE_STAFF.includes(o.role),
  );
  // ponytail: première page (100 sites) par organisation ; paginer si un opérateur dépasse.
  for (const o of orgs) {
    for (const s of (await api.listOperatorSites(o.id, { limit: 100, offset: 0 })).sites) {
      add(s.id, s.name, role === 'admin' || SITE_MANAGERS.includes(o.role));
    }
  }
  return [...sites.values()];
}

/**
 * Contrôle d'entrée par pass (lot C2), pour l'hôte et le personnel du site. En ligne, le
 * serveur décide. Sans réseau, l'appareil décide avec le paquet hors ligne du site, met
 * l'entrée en file, et la fait revalider par le serveur dès le retour du réseau : les
 * entrées refusées a posteriori sont listées ici (et tracées au journal d'audit).
 */
export default function AccessCheck() {
  const { user, userRole, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  // QR lu par l'appareil photo (iPhone) : le lien ouvre cette page avec le jeton en fragment —
  // au chargement, ou plus tard dans un onglet déjà ouvert (seul le fragment change).
  const linked = linkedToken(location.hash);
  const handledHash = useRef('');
  const [sites, setSites] = useState<Site[] | null>(null);
  const [bundleState, setBundle] = useState<CachedBundle | null>(null);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [queue, setQueue] = useState(readQueue);
  const [rejects, setRejects] = useState(readRejects);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [qr, setQr] = useState('');
  const [pin, setPin] = useState('');
  const [reason, setReason] = useState('');
  const siteId = params.get('site') ?? sites?.[0]?.id ?? '';
  const userId = user?.id;

  useEffect(() => {
    if (authLoading) return;
    const offlineSites = () => cachedBundles().map((b) => ({ id: b.site_id, name: b.site_name }));
    if (!userId) return setSites(offlineSites());
    loadSites(userRole)
      .then(setSites)
      .catch(() => setSites(offlineSites()));
  }, [userId, userRole, authLoading]);

  // Paquet hors ligne du site : celui en cache tout de suite, rafraîchi dès que possible.
  useEffect(() => {
    if (!siteId) return;
    setBundle(readBundle(siteId));
    setBundleError(null);
    if (!userId) return;
    let live = true;
    api
      .getOfflineBundle(siteId)
      .then((b) => {
        if (!live) return; // réponse d'une requête dépassée : ne pas écraser le cache
        const fresh = { ...b, site_name: sites?.find((s) => s.id === siteId)?.name ?? readBundle(siteId)?.site_name ?? 'Site' };
        saveBundle(fresh);
        setBundle(fresh);
      })
      .catch((error) => {
        if (!live || !(error instanceof ApiError)) return;
        // Lot AD (S2) : un refus du serveur retire le paquet gardé (la clé PIN qu'il contient
        // permettait encore de vérifier, donc de fabriquer, des PIN). Une panne le garde.
        if (BUNDLE_REFUSED.includes(error.status)) {
          dropBundle(siteId);
          setBundle(null);
        }
        setBundleError(error.message);
      });
    return () => {
      live = false;
    };
  }, [siteId, userId, sites]);

  const syncing = useRef(false);
  /** Lot AF (F1) : entrées que ce compte ne peut pas confirmer (site d'un collègue). */
  const [notMine, setNotMine] = useState(0);
  const sync = useCallback(async () => {
    if (syncing.current) return;
    syncing.current = true;
    let skipped = 0;
    try {
      // Copie de travail seulement : chaque entrée traitée est retirée de la file stockée
      // (removeQueued), jamais la file réécrite d'après cette copie — une entrée accordée
      // pendant la synchronisation reste en file.
      for (const e of readQueue()) {
        try {
          await api.verifyAccess({ site_id: e.site_id, qr: e.qr, pin: e.pin, occurred_at: e.occurred_at });
        } catch (error) {
          if (!(error instanceof ApiError) || !FINAL.includes(error.status)) break;
          // 403 : ce compte n'est pas habilité sur ce site (tablette partagée). Ce n'est pas un
          // refus de l'entrée : elle reste en file pour un compte habilité.
          if (error.status === 403) {
            skipped += 1;
            continue;
          }
          const refused = readRejects();
          refused.push({ site_id: e.site_id, pass_id: e.pass_id, method: e.qr ? 'qr' : 'pin', occurred_at: e.occurred_at, reason: error.message });
          saveRejects(refused);
        }
        removeQueued(e);
      }
    } finally {
      setQueue(readQueue());
      setRejects(readRejects());
      setNotMine(skipped);
      syncing.current = false;
    }
  }, []);

  useEffect(() => {
    const up = () => {
      setOnline(true);
      sync();
    };
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    if (navigator.onLine) sync();
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, [sync]);

  /** Décision locale, sur le paquet en cache ; anti-rejeu local par (pass, pas TOTP). */
  const decideOffline = async (input: { qr: string } | { pin: string }, site: string): Promise<Result> => {
    // Le cache local fait foi tant que l'état n'est pas encore chargé (lien ouvert à froid).
    const bundle = (site === siteId ? bundleState : null) ?? readBundle(site);
    if (!bundle) return { granted: false, offline: true, message: 'Aucun paquet hors ligne pour ce site : connectez l’appareil une fois.' };
    const r = await checkOffline(bundle, input);
    if ('reason' in r) return { granted: false, offline: true, message: r.reason };
    const pending = readQueue();
    if (pending.some((e) => e.pass_id === r.passId && e.counter === r.counter)) {
      return { granted: false, offline: true, message: 'Ce code a déjà servi (rejeu)' };
    }
    const next = [...pending, { site_id: site, ...input, occurred_at: new Date().toISOString(), pass_id: r.passId, counter: r.counter }];
    saveQueue(next);
    setQueue(next);
    return { granted: true, offline: true, passId: r.passId, message: 'Accès accordé hors ligne : confirmé à la prochaine synchronisation.' };
  };

  const submit = (e: React.FormEvent, input: { qr: string } | { pin: string }) => {
    e.preventDefault();
    return 'qr' in input ? verifyQr(input.qr) : verify(input);
  };

  /** QR scanné, collé ou tapé : jeton brut ou lien `/controle#qr=…` / `?qr=…`. */
  const verifyQr = (value: string, site = siteId) => {
    const token = parseQrInput(value);
    if (token) return verify({ qr: token }, site);
    setQr('');
    setResult({ granted: false, offline: false, message: 'QR code invalide' });
  };

  const verify = async (input: { qr: string } | { pin: string }, site = siteId) => {
    if (!site) return;
    setBusy(true);
    setResult(null);
    try {
      if (navigator.onLine) {
        try {
          const r = await withTimeout(api.verifyAccess({ site_id: site, ...input }));
          const until = r.pass_ends_at ? ` — pass valable jusqu’au ${when(r.pass_ends_at)}` : '';
          setResult({ granted: true, offline: false, passId: r.pass_id, message: `Accès accordé${until}.` });
          return;
        } catch (error) {
          // Lot Z : seul un refus du serveur (400/403/404/409) est une décision. Une erreur
          // passagère (5xx, 429, session à rouvrir) ou une coupure ⇒ décision locale, provisoire.
          if (error instanceof ApiError && FINAL.includes(error.status)) {
            setResult({ granted: false, offline: false, message: error.message });
            return;
          }
        }
      }
      setResult(await decideOffline(input, site));
    } finally {
      setBusy(false);
      setQr('');
      setPin('');
    }
  };

  const revoke = async (passId: string) => {
    try {
      await api.revokePassAccess(passId, reason.trim());
      setReason('');
      toast({ title: 'Accès coupé', description: 'Ce pass n’ouvre plus le site, sur tous les appareils à jour.' });
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Coupure impossible',
        description: error instanceof ApiError ? error.message : 'Réseau indisponible : réessayez en ligne.',
      });
    }
  };

  // Lien scanné : une fois le compte et ses sites connus, on retire le jeton de l'URL (pas de
  // nouvel envoi au rechargement), on se place sur le site du pass s'il est contrôlable, et on
  // vérifie aussitôt. Sans compte ni paquet hors ligne, la redirection vers /auth garde le lien.
  const verifyQrRef = useRef(verifyQr);
  verifyQrRef.current = verifyQr;
  const ready = !authLoading && sites !== null && (!!user || sites.length > 0);
  useEffect(() => {
    if (linked === '') {
      handledHash.current = '';
      return;
    }
    // Le retrait du fragment est une transition du routeur : ne pas traiter deux fois le même.
    if (!ready || handledHash.current === location.hash) return;
    handledHash.current = location.hash;
    const target = linked ? qrSiteId(linked) : null;
    const site = target && sites?.some((s) => s.id === target) ? target : siteId;
    // Une seule navigation : fragment retiré et, au besoin, site du pass sélectionné.
    const search = new URLSearchParams(location.search);
    if (site !== siteId) search.set('site', site);
    const query = search.toString();
    navigate({ pathname: location.pathname, search: query ? `?${query}` : '' }, { replace: true });
    if (linked === null) {
      verifyQrRef.current('');
      return;
    }
    setQr(linked);
    verifyQrRef.current(linked, site);
  }, [ready, linked, sites, siteId, navigate, location.pathname, location.search, location.hash]);

  if (authLoading || sites === null) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }
  if (!user && sites.length === 0) {
    const from = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to="/auth" replace state={{ from }} />;
  }

  const bundle = bundleState;
  const expired = bundle && Date.now() >= Date.parse(bundle.refresh_before);
  const navType = userRole === 'admin' ? 'admin' : userRole === 'owner' ? 'owner' : 'user';

  return (
    <div className="min-h-screen bg-background">
      <Navigation userType={navType} />
      <main id="contenu" className="container mx-auto px-4 py-8 max-w-2xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Contrôle des pass</h1>
          <p className="text-sm text-muted-foreground">
            Scannez le QR code du cycliste — ici, ou avec l’appareil photo du téléphone, qui ouvre cette page —
            ou saisissez son code PIN. Sans réseau, l’appareil vérifie seul et resynchronise ensuite.
          </p>
        </div>

        {sites.length === 0 ? (
          <p className="text-muted-foreground">Aucun site à contrôler avec ce compte.</p>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="site">Site</Label>
            <select
              id="site"
              className="w-full h-10 rounded-md border border-input bg-background px-3 text-sm"
              value={siteId}
              onChange={(e) => {
                setResult(null);
                setParams({ site: e.target.value });
              }}
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <p className={`text-xs ${expired || bundleError ? 'text-destructive' : 'text-muted-foreground'}`}>
              {!online && (
                <span className="inline-flex items-center gap-1 mr-1">
                  <WifiOff className="w-3 h-3" aria-hidden /> Hors ligne ·
                </span>
              )}
              {bundleError
                ? bundleError
                : bundle
                  ? `Paquet hors ligne : ${bundle.passes.length} pass, mis à jour le ${when(bundle.generated_at)}${
                      expired ? ' — périmé, reconnectez l’appareil' : `, valable jusqu’au ${when(bundle.refresh_before)}`
                    }.`
                  : 'Pas encore de paquet hors ligne pour ce site.'}
            </p>
          </div>
        )}

        {siteId && (
          <Card>
            <CardHeader>
              <CardTitle>Entrée</CardTitle>
              <CardDescription>Chaque code ne sert qu’une fois.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Tabs defaultValue="qr">
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="qr" className="flex items-center gap-2">
                    <QrCode className="w-4 h-4" /> QR code
                  </TabsTrigger>
                  <TabsTrigger value="pin" className="flex items-center gap-2">
                    <Key className="w-4 h-4" /> Code PIN
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="qr" className="mt-4">
                  <form onSubmit={(e) => submit(e, { qr: qr.trim() })} className="space-y-3">
                    {/* Lu à la caméra, le code est vérifié aussitôt, comme une saisie validée. */}
                    <QrScanner disabled={busy} onDetected={(value) => verifyQr(value)} />
                    <Label htmlFor="qr">QR code scanné</Label>
                    <Input id="qr" value={qr} onChange={(e) => setQr(e.target.value)} placeholder="BC1.… ou lien …/controle#qr=…" disabled={busy} autoComplete="off" />
                    <Button type="submit" className="w-full" disabled={!qr.trim() || busy}>
                      {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <CheckCircle className="w-4 h-4 mr-2" />}
                      Vérifier le QR code
                    </Button>
                  </form>
                </TabsContent>
                <TabsContent value="pin" className="mt-4">
                  <form onSubmit={(e) => submit(e, { pin })} className="space-y-3">
                    <Label htmlFor="pin">Code PIN (6 chiffres)</Label>
                    <Input
                      id="pin"
                      inputMode="numeric"
                      maxLength={6}
                      value={pin}
                      onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                      placeholder="000000"
                      className="text-2xl text-center tracking-widest"
                      disabled={busy}
                      autoComplete="off"
                    />
                    <Button type="submit" className="w-full" disabled={pin.length !== 6 || busy}>
                      {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <CheckCircle className="w-4 h-4 mr-2" />}
                      Vérifier le code PIN
                    </Button>
                  </form>
                </TabsContent>
              </Tabs>

              <div role="status" aria-live="polite">
                {result && (
                  <div
                    className={`rounded-md border p-4 space-y-3 ${
                      result.granted ? 'border-bike-green/40 bg-bike-green/10' : 'border-destructive/40 bg-destructive/10'
                    }`}
                  >
                    <p className="flex items-center gap-2 font-semibold">
                      {result.granted ? <CheckCircle className="w-5 h-5 text-bike-green" /> : <XCircle className="w-5 h-5 text-destructive" />}
                      {result.granted ? 'Entrée autorisée' : 'Entrée refusée'}
                    </p>
                    <p className="text-sm">{result.message}</p>
                    {result.granted && result.passId && online && (userRole === 'admin' || sites?.find((s) => s.id === siteId)?.canRevoke) && (
                      <form
                        className="flex flex-col sm:flex-row gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          revoke(result.passId!);
                        }}
                      >
                        <Label htmlFor="revoke-reason" className="sr-only">
                          Motif de la coupure
                        </Label>
                        <Input
                          id="revoke-reason"
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          placeholder="Incident : motif de la coupure"
                          maxLength={500}
                        />
                        <Button type="submit" variant="outline" disabled={reason.trim().length < 3}>
                          Couper l’accès de ce pass
                        </Button>
                      </form>
                    )}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
            <div>
              <CardTitle className="text-lg">Synchronisation</CardTitle>
              <CardDescription>
                {queue.length === 0
                  ? 'Aucune entrée hors ligne en attente.'
                  : `${queue.length} entrée${queue.length > 1 ? 's' : ''} hors ligne à faire confirmer par le serveur.`}
                {notMine > 0 &&
                  ` ${notMine} ne peu${notMine > 1 ? 'vent' : 't'} être confirmée${notMine > 1 ? 's' : ''} que par un compte habilité sur son site : elle${notMine > 1 ? 's restent' : ' reste'} en attente.`}
              </CardDescription>
            </div>
            <Button variant="outline" size="sm" onClick={sync} disabled={!online || queue.length === 0}>
              <RefreshCw className="w-4 h-4 mr-2" /> Synchroniser
            </Button>
          </CardHeader>
          {rejects.length > 0 && (
            <CardContent className="space-y-3">
              <p className="text-sm font-medium text-destructive">
                Entrées laissées passer hors ligne puis refusées par le serveur
              </p>
              <ul className="space-y-2 text-sm">
                {[...rejects].reverse().map((r) => (
                  <li key={`${r.pass_id}-${r.occurred_at}`} className="border rounded-md p-2">
                    <span className="font-medium">{when(r.occurred_at)}</span> · {r.method === 'qr' ? 'QR' : 'PIN'} · pass{' '}
                    {r.pass_id.slice(0, 8)} — {r.reason}
                  </li>
                ))}
              </ul>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  saveRejects([]);
                  setRejects([]);
                }}
              >
                Effacer la liste
              </Button>
            </CardContent>
          )}
        </Card>
      </main>
    </div>
  );
}
