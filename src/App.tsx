import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "@/hooks/useAuth";
import VerificationBanner from "@/components/VerificationBanner";
import InstallAppPrompt from "@/components/InstallAppPrompt";
import TermsUpdateDialog from "@/components/TermsUpdateDialog";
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
const Pass = lazy(() => import("./pages/Pass"));
const Employers = lazy(() => import("./pages/Employers"));
const AdminLeads = lazy(() => import("./pages/AdminLeads"));
const AdminOrganizations = lazy(() => import("./pages/AdminOrganizations"));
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
        <Sonner />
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
            <Route path="/cgu" element={<Terms />} />
            <Route path="/confidentialite" element={<Privacy />} />
            <Route path="/reservations" element={<Reservations />} />
            <Route path="/reservation/:id/qr" element={<ReservationQRCode />} />
            <Route path="/reservation/:reservationId/review" element={<ReviewPage />} />
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="/admin/commissions" element={<AdminCommissions />} />
          <Route path="/admin/payouts" element={<AdminPayouts />} />
          <Route path="/admin/concierges" element={<AdminConcierges />} />
          <Route path="/admin/users" element={<AdminUsers />} />
          <Route path="/admin/disputes" element={<AdminDisputes />} />
          <Route path="/admin/reports" element={<AdminReports />} />
          <Route path="/admin/ledger" element={<AdminLedger />} />
          <Route path="/admin/audit" element={<AdminAudit />} />
          <Route path="/admin/settings" element={<AdminSettings />} />
          <Route path="/admin/leads" element={<AdminLeads />} />
          <Route path="/admin/organizations" element={<AdminOrganizations />} />
          <Route path="/operator" element={<OperatorHome />} />
          <Route path="/operator/:orgId/sites/:siteId" element={<OperatorSite />} />
          <Route path="/passes" element={<MyPasses />} />
          <Route path="/acces" element={<PassAccess />} />
          <Route path="/controle" element={<AccessCheck />} />
            <Route path="/owner" element={<OwnerDashboard />} />
            <Route path="/owner/stats" element={<OwnerStats />} />
          <Route path="/owner/agenda" element={<OwnerAgenda />} />
            <Route path="/owner/commissions" element={<OwnerCommissions />} />
            <Route path="/owner/validation" element={<OwnerValidation />} />
            <Route path="/owner/concierges" element={<OwnerConcierges />} />
            <Route path="/owner/concierge/new" element={<OwnerConciergeForm />} />
            <Route path="/owner/concierge/:id" element={<OwnerConciergeDetail />} />
            <Route path="/owner/concierge/:id/edit" element={<OwnerConciergeForm />} />
            <Route path="/owner/disputes" element={<Disputes />} />
            <Route path="/payments" element={<Payments />} />
            <Route path="/receipt/:id" element={<Receipt />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/disputes" element={<Disputes />} />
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
