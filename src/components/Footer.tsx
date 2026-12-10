import { Link } from "react-router-dom";
import MediatorNotice from "@/components/MediatorNotice";

const year = new Date().getFullYear();

const Footer = () => (
  <footer className="border-t border-border bg-background">
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 bg-gradient-to-br from-bike-green to-bike-blue rounded-lg flex items-center justify-center">
            <span className="text-white font-bold text-sm">BC</span>
          </div>
          <span className="font-semibold text-foreground">BikeConciergerie</span>
        </div>

        <nav aria-label="Liens du pied de page">
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <li>
              <Link to="/devenir-hote" className="text-muted-foreground hover:text-foreground underline-offset-4 hover:underline">
                Devenir hôte
              </Link>
            </li>
            <li>
              <Link to="/cgu" className="text-muted-foreground hover:text-foreground underline-offset-4 hover:underline">
                Conditions générales
              </Link>
            </li>
            <li>
              <Link
                to="/confidentialite"
                className="text-muted-foreground hover:text-foreground underline-offset-4 hover:underline"
              >
                Politique de confidentialité
              </Link>
            </li>
            <li>
              <Link to="/classement" className="text-muted-foreground hover:text-foreground underline-offset-4 hover:underline">
                Critères de classement
              </Link>
            </li>
          </ul>
        </nav>
      </div>

      <MediatorNotice className="mt-6 text-sm text-muted-foreground" />

      <p className="mt-6 text-sm text-muted-foreground">
        © {year} BikeConciergerie. Tous droits réservés.
      </p>
    </div>
  </footer>
);

export default Footer;
