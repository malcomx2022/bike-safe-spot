import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "@/hooks/useAuth";
import VerificationBanner from "@/components/VerificationBanner";
import InstallAppPrompt from "@/components/InstallAppPrompt";
import TermsUpdateDialog from "@/components/TermsUpdateDialog";
import ProtectedRoute from "@/components/ProtectedRoute";
import Index from "./pages/Index"; // eager: landing page (first paint)

// Route pages are lazy-loaded so heavy dependencies (recharts, stripe, …) are
// split into per-route chunks instead of the initial bundle.
const Auth = lazy(() => import("./pages/Auth"));
const AuthAdmin = lazy(() => import("./pages/AuthAdmin"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const VerifyEmail = lazy(() => import("./pages/VerifyEmail"));
const Terms = lazy(() => import("./pages/Terms"));
const Privacy = lazy(() => import("./pages/Privacy"));
const Reservations = lazy(() => import("./pages/Reservations"));
const ReservationQRCode = lazy(() => import("./pages/ReservationQRCode"));
const ReviewPage = lazy(() => import("./pages/ReviewPage"));
const AdminCommissions = lazy(() => import("./pages/AdminCommissions"));
const AdminPayouts = lazy(() => import("./pages/AdminPayouts"));
const AdminConcierges = lazy(() => import("./pages/AdminConcierges"));
const OwnerCommissions = lazy(() => import("./pages/OwnerCommissions"));
const OwnerValidation = lazy(() => import("./pages/OwnerValidation"));
const OwnerConcierges = lazy(() => import("./pages/OwnerConcierges"));
const OwnerConciergeForm = lazy(() => import("./pages/OwnerConciergeForm"));
const OwnerConciergeDetail = lazy(() => import("./pages/OwnerConciergeDetail"));
const OwnerDashboard = lazy(() => import("./pages/OwnerDashboard"));
const OwnerStats = lazy(() => import("./pages/OwnerStats"));
const OwnerAgenda = lazy(() => import("./pages/OwnerAgenda"));
const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));
const AdminUsers = lazy(() => import("./pages/AdminUsers"));
const AdminDisputes = lazy(() => import("./pages/AdminDisputes"));
const AdminReports = lazy(() => import("./pages/AdminReports"));
const AdminLedger = lazy(() => import("./pages/AdminLedger"));
const AdminAudit = lazy(() => import("./pages/AdminAudit"));
const AdminSettings = lazy(() => import("./pages/AdminSettings"));
const AdminIntegrations = lazy(() => import("./pages/AdminIntegrations"));
const Pass = lazy(() => import("./pages/Pass"));
const Employers = lazy(() => import("./pages/Employers"));
const AdminLeads = lazy(() => import("./pages/AdminLeads"));
const BecomeHost = lazy(() => import("./pages/BecomeHost"));
const AdminHostLeads = lazy(() => import("./pages/AdminHostLeads"));
const AdminOrganizations = lazy(() => import("./pages/AdminOrganizations"));
const AdminCompliance = lazy(() => import("./pages/AdminCompliance"));
const RankingCriteria = lazy(() => import("./pages/RankingCriteria"));
const OperatorHome = lazy(() => import("./pages/operator/OperatorHome"));
const OperatorSite = lazy(() => import("./pages/operator/OperatorSite"));
const MyPasses = lazy(() => import("./pages/MyPasses"));
const PassAccess = lazy(() => import("./pages/PassAccess"));
const AccessCheck = lazy(() => import("./pages/AccessCheck"));
const Payments = lazy(() => import("./pages/Payments"));
const Receipt = lazy(() => import("./pages/Receipt"));
const Profile = lazy(() => import("./pages/Profile"));
const Disputes = lazy(() => import("./pages/Disputes"));
const NotFound = lazy(() => import("./pages/NotFound"));

const queryClient = new QueryClient();

const PageFallback = () => (
  <div className="min-h-screen flex items-center justify-center">
    <div className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full animate-spin" />
  </div>
);

const App = () => (
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <TooltipProvider>
        <Toaster />
        <BrowserRouter>
          <VerificationBanner />
          <InstallAppPrompt />
          <TermsUpdateDialog />
          <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route path="/" element={<Index />} />
            <Route path="/auth" element={<Auth />} />
            <Route path="/auth/admin" element={<AuthAdmin />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/verify-email" element={<VerifyEmail />} />
            <Route path="/pass" element={<Pass />} />
            <Route path="/employeurs" element={<Employers />} />
            <Route path="/devenir-hote" element={<BecomeHost />} />
            <Route path="/cgu" element={<Terms />} />
            <Route path="/confidentialite" element={<Privacy />} />
            <Route path="/classement" element={<RankingCriteria />} />
            <Route path="/reservations" element={<ProtectedRoute><Reservations /></ProtectedRoute>} />
            <Route path="/reservation/:id/qr" element={<ProtectedRoute><ReservationQRCode /></ProtectedRoute>} />
            <Route path="/reservation/:reservationId/review" element={<ProtectedRoute><ReviewPage /></ProtectedRoute>} />
            <Route path="/admin" element={<ProtectedRoute roles={["admin"]}><AdminDashboard /></ProtectedRoute>} />
            <Route path="/admin/commissions" element={<ProtectedRoute roles={["admin"]}><AdminCommissions /></ProtectedRoute>} />
            <Route path="/admin/payouts" element={<ProtectedRoute roles={["admin"]}><AdminPayouts /></ProtectedRoute>} />
            <Route path="/admin/concierges" element={<ProtectedRoute roles={["admin"]}><AdminConcierges /></ProtectedRoute>} />
            <Route path="/admin/users" element={<ProtectedRoute roles={["admin"]}><AdminUsers /></ProtectedRoute>} />
            <Route path="/admin/disputes" element={<ProtectedRoute roles={["admin"]}><AdminDisputes /></ProtectedRoute>} />
            <Route path="/admin/reports" element={<ProtectedRoute roles={["admin"]}><AdminReports /></ProtectedRoute>} />
            <Route path="/admin/ledger" element={<ProtectedRoute roles={["admin"]}><AdminLedger /></ProtectedRoute>} />
            <Route path="/admin/audit" element={<ProtectedRoute roles={["admin"]}><AdminAudit /></ProtectedRoute>} />
            <Route path="/admin/settings" element={<ProtectedRoute roles={["admin"]}><AdminSettings /></ProtectedRoute>} />
            <Route path="/admin/integrations" element={<ProtectedRoute roles={["admin"]}><AdminIntegrations /></ProtectedRoute>} />
            <Route path="/admin/leads" element={<ProtectedRoute roles={["admin"]}><AdminLeads /></ProtectedRoute>} />
            <Route path="/admin/host-leads" element={<ProtectedRoute roles={["admin"]}><AdminHostLeads /></ProtectedRoute>} />
            <Route path="/admin/organizations" element={<ProtectedRoute roles={["admin"]}><AdminOrganizations /></ProtectedRoute>} />
            <Route path="/admin/conformite" element={<ProtectedRoute roles={["admin"]}><AdminCompliance /></ProtectedRoute>} />
            <Route path="/operator" element={<ProtectedRoute><OperatorHome /></ProtectedRoute>} />
            <Route path="/operator/:orgId/sites/:siteId" element={<ProtectedRoute><OperatorSite /></ProtectedRoute>} />
            <Route path="/passes" element={<ProtectedRoute><MyPasses /></ProtectedRoute>} />
            <Route path="/acces" element={<PassAccess />} />
            <Route path="/controle" element={<AccessCheck />} />
            <Route path="/owner" element={<ProtectedRoute roles={["owner"]}><OwnerDashboard /></ProtectedRoute>} />
            <Route path="/owner/stats" element={<ProtectedRoute roles={["owner"]}><OwnerStats /></ProtectedRoute>} />
            <Route path="/owner/agenda" element={<ProtectedRoute roles={["owner"]}><OwnerAgenda /></ProtectedRoute>} />
            <Route path="/owner/commissions" element={<ProtectedRoute roles={["owner"]}><OwnerCommissions /></ProtectedRoute>} />
            <Route path="/owner/validation" element={<ProtectedRoute roles={["owner"]}><OwnerValidation /></ProtectedRoute>} />
            <Route path="/owner/concierges" element={<ProtectedRoute roles={["owner"]}><OwnerConcierges /></ProtectedRoute>} />
            <Route path="/owner/concierge/new" element={<ProtectedRoute roles={["owner"]}><OwnerConciergeForm /></ProtectedRoute>} />
            <Route path="/owner/concierge/:id" element={<ProtectedRoute roles={["owner"]}><OwnerConciergeDetail /></ProtectedRoute>} />
            <Route path="/owner/concierge/:id/edit" element={<ProtectedRoute roles={["owner"]}><OwnerConciergeForm /></ProtectedRoute>} />
            <Route path="/owner/disputes" element={<ProtectedRoute roles={["owner"]}><Disputes /></ProtectedRoute>} />
            <Route path="/payments" element={<ProtectedRoute><Payments /></ProtectedRoute>} />
            <Route path="/receipt/:id" element={<ProtectedRoute><Receipt /></ProtectedRoute>} />
            <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />
            <Route path="/disputes" element={<ProtectedRoute><Disputes /></ProtectedRoute>} />
            {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
            <Route path="*" element={<NotFound />} />
          </Routes>
          </Suspense>
        </BrowserRouter>
      </TooltipProvider>
    </AuthProvider>
  </QueryClientProvider>
);

export default App;
