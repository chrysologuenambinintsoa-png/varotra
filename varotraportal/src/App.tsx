import { useState } from 'react';
import { MotionConfig, AnimatePresence } from 'framer-motion';
import { AppProvider, useApp } from './contexts/AppContext';
import { CookieConsentBanner, ErrorBoundary, ToastContainer } from './components/UI';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { BackToTopButton, PageTransition, ScrollProgressBar } from './components/MotionPrimitives';
import { PortalSplash } from './components/PortalSplash';
import { HomePage } from './pages/HomePage';
import { DiscoverFeaturesPage } from './pages/DiscoverFeaturesPage';
import { PricingPage } from './pages/PricingPage';
import { DownloadsPage } from './pages/DownloadsPage';
import { ContactPage } from './pages/ContactPage';
import { FaqPage, LegalPage } from './pages/LegalAndDocsPage';
import { PostgresPortalPage } from './pages/PostgresPortalPage';
import { TurnstileGate } from './components/TurnstileGate';

function AppShell() {
  const { route } = useApp();
  const [splashVisible, setSplashVisible] = useState(true);
  const isReferencePage = route === 'auth' || route === 'client' || route === 'admin' || route === 'portal';
  const isCompactFooterPage = route === 'auth' || route === 'client' || route === 'admin' || route === 'portal';

  const renderPage = () => {
    switch (route) {
      case 'discover':
        return <DiscoverFeaturesPage mode="discover" />;
      case 'features':
        return <DiscoverFeaturesPage mode="features" />;
      case 'pricing':
        return <PricingPage />;
      case 'downloads':
        return <DownloadsPage />;
      case 'contact':
        return <ContactPage />;
      case 'faq':
        return <FaqPage />;
      case 'terms':
        return <LegalPage type="terms" />;
      case 'privacy':
        return <LegalPage type="privacy" />;
      case 'cookies':
        return <LegalPage type="cookies" />;
      case 'legal':
        return <LegalPage type="legal" />;
      case 'auth':
      case 'client':
      case 'admin':
      case 'portal':
        return (
          <TurnstileGate>
            <PostgresPortalPage />
          </TurnstileGate>
        );
      case 'home':
      default:
        return <HomePage />;
    }
  };

  return (
    <div className="min-h-dvh min-w-0 flex flex-col bg-slate-50 dark:bg-[#07111F] text-slate-900 dark:text-slate-100 transition-colors">
      {splashVisible && <PortalSplash onDone={() => setSplashVisible(false)} />}
      <ScrollProgressBar />
      <div className={isReferencePage ? 'hidden' : 'sticky top-0 z-40'}>
        <Navbar />
      </div>
      <main className="min-w-0 flex-1">
        <AnimatePresence mode="wait">
          <PageTransition
            routeKey={isReferencePage ? 'portal-area' : route}
            animateOnMount={!isReferencePage}
          >
            {renderPage()}
          </PageTransition>
        </AnimatePresence>
      </main>
      {isCompactFooterPage ? null : (
        <Footer />
      )}
      <BackToTopButton />
      <ToastContainer />
      <CookieConsentBanner />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <AppProvider>
          <AppShell />
        </AppProvider>
      </MotionConfig>
    </ErrorBoundary>
  );
}
