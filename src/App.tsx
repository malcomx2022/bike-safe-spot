import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "@/hooks/useAuth";
import Index from "./pages/Index";
import Auth from "./pages/Auth";
import AuthAdmin from "./pages/AuthAdmin";
import Reservations from "./pages/Reservations";
import ReservationQRCode from "./pages/ReservationQRCode";
import ReviewPage from "./pages/ReviewPage";
import AdminCommissions from "./pages/AdminCommissions";
import AdminPayouts from "./pages/AdminPayouts";
import AdminConcierges from "./pages/AdminConcierges";
import OwnerCommissions from "./pages/OwnerCommissions";
import OwnerValidation from "./pages/OwnerValidation";
import OwnerConcierges from "./pages/OwnerConcierges";
import OwnerConciergeForm from "./pages/OwnerConciergeForm";
import OwnerConciergeDetail from "./pages/OwnerConciergeDetail";
import NotFound from "./pages/NotFound";

const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Index />} />
            <Route path="/auth" element={<Auth />} />
            <Route path="/auth/admin" element={<AuthAdmin />} />
            <Route path="/reservations" element={<Reservations />} />
            <Route path="/reservation/:id/qr" element={<ReservationQRCode />} />
            <Route path="/reservation/:reservationId/review" element={<ReviewPage />} />
          <Route path="/admin/commissions" element={<AdminCommissions />} />
          <Route path="/admin/payouts" element={<AdminPayouts />} />
          <Route path="/admin/concierges" element={<AdminConcierges />} />
            <Route path="/owner/commissions" element={<OwnerCommissions />} />
            <Route path="/owner/validation" element={<OwnerValidation />} />
            <Route path="/owner/concierges" element={<OwnerConcierges />} />
            <Route path="/owner/concierge/new" element={<OwnerConciergeForm />} />
            <Route path="/owner/concierge/:id" element={<OwnerConciergeDetail />} />
            <Route path="/owner/concierge/:id/edit" element={<OwnerConciergeForm />} />
            {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
    </AuthProvider>
  </QueryClientProvider>
);

export default App;
