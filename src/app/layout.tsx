import type { Metadata, Viewport } from 'next';
import './globals.css';
import { ToastProvider } from '@/components/ui/Toast';
import { MQTTProvider } from '@/providers/MQTTProvider';
import { AuthProvider } from '@/providers/AuthProvider';
import { RobotProvider } from '@/providers/RobotProvider';
import { AppModeProvider } from '@/providers/AppModeProvider';
import { AlarmProvider } from '@/providers/AlarmProvider';
import { I18nProvider } from '@/lib/i18n';
import { ServiceWorkerRegister } from '@/components/ServiceWorkerRegister';
import { RootErrorBoundary } from '@/components/RootErrorBoundary';
import { GlobalAutoCancelFAB } from '@/components/layout/GlobalAutoCancelFAB';
import { AlarmStopFAB } from '@/components/layout/AlarmStopFAB';

export const metadata: Metadata = {
  title: 'K-Patrol Control',
  description: 'K-Patrol Robot Control Dashboard - Real-time monitoring and control',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'K-Patrol',
  },
  // Standard PWA meta — Apple variant is auto-emitted via appleWebApp above,
  // but Chrome now warns when only the Apple form is present. Both are needed
  // for cross-browser PWA install support.
  other: {
    'mobile-web-app-capable': 'yes',
  },
  icons: {
    icon: '/logo.png',
    apple: '/logo.png',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0a0f1a',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="vi" className="dark">
      <head>
        <link rel="preconnect" href="https://a.tile.openstreetmap.org" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://b.tile.openstreetmap.org" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://c.tile.openstreetmap.org" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://tile.openstreetmap.org" />
      </head>
      <body className="font-sans antialiased">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-kpatrol-500 focus:text-white focus:px-3 focus:py-2 focus:rounded"
        >
          Chuyển đến nội dung chính
        </a>
        <RootErrorBoundary>
          <I18nProvider>
            <AppModeProvider>
              <AuthProvider>
                <RobotProvider>
                  <MQTTProvider>
                    <ToastProvider>
                      <AlarmProvider>
                        <main id="main-content">{children}</main>
                        {/* V5.15c5: always-on auto-mode cancel button so
                            the operator can abort line-follow / patrol
                            from any view, not just the cockpit. */}
                        <GlobalAutoCancelFAB />
                        {/* V5.15c17: prominent red "TẮT CẢNH BÁO" button
                            that surfaces whenever the warning light,
                            buzzer, or D1 R32 lamp+horn relay is active.
                            Single-tap silences everything via
                            clear_emergency + periph RELAY:OFF. */}
                        <AlarmStopFAB />
                      </AlarmProvider>
                    </ToastProvider>
                  </MQTTProvider>
                </RobotProvider>
              </AuthProvider>
            </AppModeProvider>
          </I18nProvider>
        </RootErrorBoundary>
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
