import React, { Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import Navbar from './components/layout/Navbar';
import Footer from './components/layout/Footer';
import FloatingWhatsApp from './components/ui/FloatingWhatsApp';

// Pages
import Home from './pages/Home';
import ScrollToTop from './components/layout/ScrollToTop';
import LeadFormModal from './components/ui/LeadFormModal';

import { AuthProvider } from './context/AuthContext';

const Services = React.lazy(() => import('./pages/Services'));
const About = React.lazy(() => import('./pages/About'));
const Contact = React.lazy(() => import('./pages/Contact'));

const AdminLayout = React.lazy(() => import('./components/admin/AdminLayout'));
const AdminLogin = React.lazy(() => import('./pages/admin/Login'));
const SetupPassword = React.lazy(() => import('./pages/admin/SetupPassword'));
const AdminDashboard = React.lazy(() => import('./pages/admin/Dashboard'));
const PropertiesManager = React.lazy(() => import('./pages/admin/PropertiesManager'));
const PropertyForm = React.lazy(() => import('./pages/admin/PropertyForm'));
const EnquiriesManager = React.lazy(() => import('./pages/admin/EnquiriesManager'));
const SiteVisitsManager = React.lazy(() => import('./pages/admin/SiteVisitsManager'));
const TestimonialsManager = React.lazy(() => import('./pages/admin/TestimonialsManager'));
const AreasManager = React.lazy(() => import('./pages/admin/AreasManager'));

function PageFallback() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center bg-brand-50">
      <div className="w-8 h-8 border-2 border-brand-900 border-t-transparent rounded-full animate-spin" aria-label="Loading" />
    </div>
  );
}

function App() {
  return (
    <AuthProvider>
      <Router>
        <ScrollToTop />
        <Suspense fallback={<PageFallback />}>
          <Routes>
            {/* Admin Routes - without global Navbar/Footer */}
            <Route path="/admin/login" element={<AdminLogin />} />
            <Route path="/admin/setup-password" element={<SetupPassword />} />
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<AdminDashboard />} />
              <Route path="properties" element={<PropertiesManager />} />
              <Route path="properties/new" element={<PropertyForm />} />
              <Route path="properties/:id/edit" element={<PropertyForm />} />
              <Route path="enquiries" element={<EnquiriesManager />} />
              <Route path="site-visits" element={<SiteVisitsManager />} />
              <Route path="testimonials" element={<TestimonialsManager />} />
              <Route path="areas" element={<AreasManager />} />
            </Route>

            {/* Public Routes - with global Navbar/Footer */}
            <Route path="/*" element={
              <div className="min-h-screen flex flex-col bg-brand-50">
                <Navbar />
                <main className="flex-grow">
                  <Suspense fallback={<PageFallback />}>
                    <Routes>
                      <Route path="/" element={<Home />} />
                      <Route path="/services" element={<Services />} />
                      <Route path="/about" element={<About />} />
                      <Route path="/contact" element={<Contact />} />
                    </Routes>
                  </Suspense>
                </main>
                <Footer />
                <FloatingWhatsApp />
                <LeadFormModal />
              </div>
            } />
          </Routes>
        </Suspense>
      </Router>
    </AuthProvider>
  );
}

export default App;
