import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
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
  ArrowRightOnRectangleIcon
} from "@heroicons/react/24/outline";

interface NavigationProps {
  // Callers sometimes pass the raw role (e.g. 'cyclist'); it is normalized below.
  userType: 'user' | 'owner' | 'admin' | 'cyclist' | (string & {});
}

const Navigation = ({ userType }: NavigationProps) => {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const { user, signOut } = useAuth();
  const navigate = useNavigate();

  // 'cyclist' (and any unknown value) map to the standard 'user' navigation,
  // which is what the menuItems/labels maps are keyed on.
  const navType: 'user' | 'owner' | 'admin' =
    userType === 'owner' ? 'owner' : userType === 'admin' ? 'admin' : 'user';

  const menuItems = {
    user: [
      { icon: MapIcon, label: "Carte", id: "map", path: "/" },
      { icon: UserIcon, label: "Mes réservations", id: "bookings", path: "/reservations" },
      { icon: BanknotesIcon, label: "Paiements", id: "payments", path: "/payments" },
      { icon: ShieldCheckIcon, label: "Litiges", id: "disputes", path: "/disputes" },
      { icon: CogIcon, label: "Profil", id: "profile", path: "/profile" },
    ],
    owner: [
      { icon: CogIcon, label: "Dashboard", id: "dash", path: "/owner" },
      { icon: ChartBarIcon, label: "Statistiques", id: "stats", path: "/owner/stats" },
      { icon: CalendarDaysIcon, label: "Agenda", id: "agenda", path: "/owner/agenda" },
      { icon: BuildingStorefrontIcon, label: "Mes conciergeries", id: "concierges", path: "/owner/concierges" },
      { icon: BanknotesIcon, label: "Revenus", id: "earnings", path: "/owner/commissions" },
      { icon: ShieldCheckIcon, label: "Validation", id: "validation", path: "/owner/validation" },
      { icon: UserIcon, label: "Profil", id: "profile", path: "/profile" },
    ],
    admin: [
      { icon: CogIcon, label: "Dashboard", id: "dash", path: "/admin" },
      { icon: BuildingStorefrontIcon, label: "Conciergeries", id: "concierges", path: "/admin/concierges" },
      { icon: UserIcon, label: "Utilisateurs", id: "users", path: "/admin/users" },
      { icon: BanknotesIcon, label: "Commissions", id: "commissions", path: "/admin/commissions" },
      { icon: BanknotesIcon, label: "Reversements", id: "payouts", path: "/admin/payouts" },
      { icon: ShieldCheckIcon, label: "Litiges", id: "disputes", path: "/admin/disputes" },
      { icon: ChartBarIcon, label: "Reporting", id: "reports", path: "/admin/reports" },
      { icon: BookOpenIcon, label: "Grand-livre", id: "ledger", path: "/admin/ledger" },
      { icon: ClipboardDocumentListIcon, label: "Audit", id: "audit", path: "/admin/audit" },
    ]
  };

  const userTypeLabels = {
    user: "Cycliste",
    owner: "Propriétaire", 
    admin: "Administrateur"
  };

  return (
    <nav className="bg-white border-b border-border shadow-sm">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between h-16">
          {/* Logo */}
          <div className="flex items-center">
            <div className="flex-shrink-0 flex items-center">
              <div className="w-8 h-8 bg-gradient-to-br from-bike-green to-bike-blue rounded-lg flex items-center justify-center">
                <span className="text-white font-bold text-sm">BC</span>
              </div>
              <span className="ml-2 text-xl font-bold text-foreground">BikeConciergerie</span>
            </div>
          </div>

          {/* Desktop Menu */}
          <div className="hidden md:flex items-center space-x-4">
            {menuItems[navType].map((item) => (
              <Button 
                key={item.id}
                variant="ghost" 
                className="flex items-center space-x-2"
                onClick={() => navigate(item.path)}
              >
                <item.icon className="w-4 h-4" />
                <span>{item.label}</span>
              </Button>
            ))}
          </div>

          {/* User Info & Logout */}
          <div className="hidden md:flex items-center space-x-4">
            {user ? (
              <>
                <div className="flex items-center space-x-2 text-sm">
                  <span className="text-muted-foreground">Mode:</span>
                  <span className="font-medium text-foreground">{userTypeLabels[navType]}</span>
                </div>
                <div className="h-6 w-px bg-border"></div>
                <span className="text-sm text-muted-foreground">{user?.email}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={signOut}
                  className="flex items-center space-x-2"
                >
                  <ArrowRightOnRectangleIcon className="w-4 h-4" />
                  <span>Déconnexion</span>
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="ghost"
                  onClick={() => navigate('/auth')}
                >
                  Connexion
                </Button>
                <Button
                  onClick={() => navigate('/auth')}
                  className="bg-bike-green hover:bg-bike-green/90"
                >
                  Inscription
                </Button>
              </>
            )}
          </div>

          {/* Mobile menu button */}
          <div className="md:hidden flex items-center">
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
        <div className="md:hidden border-t border-border">
          <div className="px-2 pt-2 pb-3 space-y-1">
            {menuItems[navType].map((item) => (
              <Button 
                key={item.id}
                variant="ghost" 
                className="w-full justify-start flex items-center space-x-2"
                onClick={() => {
                  navigate(item.path);
                  setIsMobileMenuOpen(false);
                }}
              >
                <item.icon className="w-4 h-4" />
                <span>{item.label}</span>
              </Button>
            ))}
            
            {/* Mobile User Info */}
            <div className="pt-4 border-t border-border mt-4">
              {user ? (
                <>
                  <div className="px-3 pb-2">
                    <p className="text-sm text-muted-foreground">Mode actuel</p>
                    <p className="font-medium">{userTypeLabels[navType]}</p>
                    <p className="text-sm text-muted-foreground mt-2">{user?.email}</p>
                  </div>
                  <Button
                    variant="ghost"
                    className="w-full justify-start text-destructive"
                    onClick={() => {
                      signOut();
                      setIsMobileMenuOpen(false);
                    }}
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
                    onClick={() => {
                      navigate('/auth');
                      setIsMobileMenuOpen(false);
                    }}
                  >
                    Connexion
                  </Button>
                  <Button
                    className="w-full bg-bike-green hover:bg-bike-green/90"
                    onClick={() => {
                      navigate('/auth');
                      setIsMobileMenuOpen(false);
                    }}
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
  );
};

export default Navigation;