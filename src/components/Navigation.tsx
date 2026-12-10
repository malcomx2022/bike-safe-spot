import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  MapIcon,
  UserIcon,
  BuildingStorefrontIcon,
  CogIcon,
  Bars3Icon,
  XMarkIcon,
  BanknotesIcon,
  ShieldCheckIcon,
  ChartBarIcon,
  CalendarDaysIcon,
  BookOpenIcon,
  ClipboardDocumentListIcon,
  AdjustmentsHorizontalIcon,
  BriefcaseIcon,
  BuildingOffice2Icon,
  TicketIcon,
  QrCodeIcon,
  ArrowRightOnRectangleIcon,
  EllipsisHorizontalIcon,
  ChevronDownIcon,
  ServerStackIcon,
  ScaleIcon,
} from "@heroicons/react/24/outline";

interface NavigationProps {
  // Callers sometimes pass the raw role (e.g. 'cyclist'); it is normalized below.
  userType: 'user' | 'owner' | 'admin' | 'cyclist' | (string & {});
}

type NavRole = 'user' | 'owner' | 'admin';
type NavItem = { icon: typeof MapIcon; label: string; id: string; path: string };

// Le menu est volontairement court : au plus 4 entrées principales par rôle,
// le reste vit dans « Plus ». Toute entrée ajoutée ici doit pointer vers une
// route déclarée dans src/App.tsx et accessible au rôle concerné.
const primaryItems: Record<NavRole, NavItem[]> = {
  user: [
    { icon: MapIcon, label: "Carte", id: "map", path: "/" },
    { icon: CalendarDaysIcon, label: "Mes réservations", id: "bookings", path: "/reservations" },
    { icon: TicketIcon, label: "Mes pass", id: "passes", path: "/passes" },
    { icon: QrCodeIcon, label: "Mon accès", id: "access", path: "/acces" },
  ],
  owner: [
    { icon: CogIcon, label: "Dashboard", id: "dash", path: "/owner" },
    { icon: BuildingStorefrontIcon, label: "Mes conciergeries", id: "concierges", path: "/owner/concierges" },
    { icon: CalendarDaysIcon, label: "Agenda", id: "agenda", path: "/owner/agenda" },
    { icon: BanknotesIcon, label: "Revenus", id: "earnings", path: "/owner/commissions" },
    { icon: BuildingOffice2Icon, label: "Console opérateur", id: "operator", path: "/operator" },
  ],
  admin: [
    { icon: CogIcon, label: "Dashboard", id: "dash", path: "/admin" },
    { icon: BuildingStorefrontIcon, label: "Conciergeries", id: "concierges", path: "/admin/concierges" },
    { icon: UserIcon, label: "Utilisateurs", id: "users", path: "/admin/users" },
    { icon: ShieldCheckIcon, label: "Litiges", id: "disputes", path: "/admin/disputes" },
  ],
};

const secondaryItems: Record<NavRole, NavItem[]> = {
  user: [
    { icon: BanknotesIcon, label: "Paiements", id: "payments", path: "/payments" },
    { icon: ShieldCheckIcon, label: "Litiges", id: "disputes", path: "/disputes" },
  ],
  owner: [
    { icon: ChartBarIcon, label: "Statistiques", id: "stats", path: "/owner/stats" },
    { icon: ShieldCheckIcon, label: "Validation", id: "validation", path: "/owner/validation" },
    { icon: QrCodeIcon, label: "Contrôle des pass", id: "access-check", path: "/controle" },
    { icon: ShieldCheckIcon, label: "Litiges", id: "disputes", path: "/owner/disputes" },
  ],
  admin: [
    { icon: BanknotesIcon, label: "Commissions", id: "commissions", path: "/admin/commissions" },
    { icon: BanknotesIcon, label: "Reversements", id: "payouts", path: "/admin/payouts" },
    { icon: BookOpenIcon, label: "Grand-livre", id: "ledger", path: "/admin/ledger" },
    { icon: ChartBarIcon, label: "Reporting", id: "reports", path: "/admin/reports" },
    { icon: ClipboardDocumentListIcon, label: "Audit", id: "audit", path: "/admin/audit" },
    { icon: BriefcaseIcon, label: "Prospects", id: "leads", path: "/admin/leads" },
    { icon: BriefcaseIcon, label: "Prospects hôtes", id: "host-leads", path: "/admin/host-leads" },
    { icon: BuildingOffice2Icon, label: "Organisations", id: "organizations", path: "/admin/organizations" },
    { icon: ScaleIcon, label: "Conformité", id: "compliance", path: "/admin/conformite" },
    { icon: AdjustmentsHorizontalIcon, label: "Réglages", id: "settings", path: "/admin/settings" },
    { icon: ServerStackIcon, label: "Intégrations", id: "integrations", path: "/admin/integrations" },
  ],
};

const userTypeLabels: Record<NavRole, string> = {
  user: "Cycliste",
  owner: "Propriétaire",
  admin: "Administrateur",
};

const Navigation = ({ userType }: NavigationProps) => {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  // 'cyclist' (and any unknown value) map to the standard 'user' navigation.
  const navType: NavRole =
    userType === 'owner' ? 'owner' : userType === 'admin' ? 'admin' : 'user';

  // Un visiteur non connecté ne voit aucune entrée privée : ces pages
  // redirigent vers /auth et n'ont rien à afficher sans session.
  const primary = user ? primaryItems[navType] : [];
  const secondary = user ? secondaryItems[navType] : [];

  const isActive = (path: string) =>
    path === "/" ? location.pathname === "/" : location.pathname.startsWith(path);

  const go = (path: string) => {
    navigate(path);
    setIsMobileMenuOpen(false);
  };

  const handleSignOut = () => {
    signOut();
    setIsMobileMenuOpen(false);
  };

  // Lien d'évitement : au clavier, le premier Tab propose de sauter la navigation.
  // Il vise la zone <main> de la page, quelle qu'elle soit.
  const skipToContent = (e: React.MouseEvent<HTMLAnchorElement>) => {
    const main = document.querySelector('main');
    if (!main) return;
    e.preventDefault();
    if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
    main.focus();
  };

  return (
    <>
    <a
      href="#contenu"
      onClick={skipToContent}
      className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:shadow-lg focus:ring-2 focus:ring-ring"
    >
      Aller au contenu
    </a>
    <nav className="bg-background border-b border-border shadow-sm" aria-label="Navigation principale">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between h-16 gap-4">
          {/* Logo */}
          <button
            type="button"
            onClick={() => go("/")}
            className="flex items-center flex-shrink-0"
            aria-label="Accueil BikeConciergerie"
          >
            <div className="w-8 h-8 bg-gradient-to-br from-bike-green to-bike-blue rounded-lg flex items-center justify-center">
              <span className="text-white font-bold text-sm">BC</span>
            </div>
            <span className="ml-2 text-xl font-bold text-foreground hidden sm:inline">
              BikeConciergerie
            </span>
          </button>

          {/* Desktop Menu */}
          <div className="hidden lg:flex items-center gap-1">
            {primary.map((item) => (
              <Button
                key={item.id}
                variant={isActive(item.path) ? "secondary" : "ghost"}
                aria-current={isActive(item.path) ? "page" : undefined}
                className="flex items-center space-x-2"
                onClick={() => go(item.path)}
              >
                <item.icon className="w-4 h-4" />
                <span>{item.label}</span>
              </Button>
            ))}

            {secondary.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="flex items-center space-x-2">
                    <EllipsisHorizontalIcon className="w-4 h-4" />
                    <span>Plus</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {secondary.map((item) => (
                    <DropdownMenuItem key={item.id} onSelect={() => go(item.path)}>
                      <item.icon className="w-4 h-4 mr-2" />
                      {item.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>

          {/* Compte */}
          <div className="hidden lg:flex items-center gap-2">
            {user ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="flex items-center gap-2 max-w-[16rem]">
                    <UserIcon className="w-4 h-4 flex-shrink-0" />
                    <span className="truncate">{user.email}</span>
                    <ChevronDownIcon className="w-4 h-4 flex-shrink-0" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel className="font-normal">
                    <p className="text-xs text-muted-foreground">Connecté en tant que</p>
                    <p className="font-medium">{userTypeLabels[navType]}</p>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => go("/profile")}>
                    <CogIcon className="w-4 h-4 mr-2" />
                    Profil
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={handleSignOut}>
                    <ArrowRightOnRectangleIcon className="w-4 h-4 mr-2" />
                    Déconnexion
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <>
                <Button variant="ghost" onClick={() => go("/auth")}>
                  Connexion
                </Button>
                {/* Les deux boutons menaient à la même URL, qui s'ouvre sur
                    l'onglet Connexion : « Inscription » n'ouvrait donc pas le
                    formulaire d'inscription. */}
                <Button onClick={() => go("/auth?tab=signup")} className="bg-bike-green hover:bg-bike-green/90">
                  Inscription
                </Button>
              </>
            )}
          </div>

          {/* Mobile menu button */}
          <div className="lg:hidden flex items-center">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
              aria-label={isMobileMenuOpen ? 'Fermer le menu' : 'Ouvrir le menu'}
              aria-expanded={isMobileMenuOpen}
            >
              {isMobileMenuOpen ? (
                <XMarkIcon className="w-6 h-6" />
              ) : (
                <Bars3Icon className="w-6 h-6" />
              )}
            </Button>
          </div>
        </div>
      </div>

      {/* Mobile Menu */}
      {isMobileMenuOpen && (
        <div className="lg:hidden border-t border-border">
          <div className="px-2 pt-2 pb-3 space-y-1">
            {[...primary, ...secondary].map((item) => (
              <Button
                key={item.id}
                variant={isActive(item.path) ? "secondary" : "ghost"}
                aria-current={isActive(item.path) ? "page" : undefined}
                className="w-full justify-start flex items-center space-x-2"
                onClick={() => go(item.path)}
              >
                <item.icon className="w-4 h-4" />
                <span>{item.label}</span>
              </Button>
            ))}

            <div className="pt-4 border-t border-border mt-4">
              {user ? (
                <>
                  <div className="px-3 pb-2">
                    <p className="text-sm text-muted-foreground">Connecté en tant que</p>
                    <p className="font-medium">{userTypeLabels[navType]}</p>
                    <p className="text-sm text-muted-foreground mt-2 break-all">{user.email}</p>
                  </div>
                  <Button
                    variant="ghost"
                    className="w-full justify-start"
                    onClick={() => go("/profile")}
                  >
                    <CogIcon className="w-4 h-4 mr-2" />
                    Profil
                  </Button>
                  <Button
                    variant="ghost"
                    className="w-full justify-start text-destructive"
                    onClick={handleSignOut}
                  >
                    <ArrowRightOnRectangleIcon className="w-4 h-4 mr-2" />
                    Déconnexion
                  </Button>
                </>
              ) : (
                <div className="space-y-2 px-2">
                  <Button
                    variant="ghost"
                    className="w-full justify-start"
                    onClick={() => go("/auth")}
                  >
                    Connexion
                  </Button>
                  <Button
                    className="w-full bg-bike-green hover:bg-bike-green/90"
                    onClick={() => go("/auth?tab=signup")}
                  >
                    Inscription
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </nav>
    </>
  );
};

export default Navigation;
