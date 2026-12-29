import React from 'react';
import {
  Download,
  Film,
  Languages,
  ShieldCheck,
  FolderDown,
  Smartphone,
  Layout,
  ChevronLeft,
} from 'lucide-react';

const RELEASES_URL = 'https://github.com/zulqarnainshah25-glitch/cinebox-api/releases/latest';

interface FeatureCardProps {
  icon: React.ReactNode;
  title: string;
  description: string;
}

const FeatureCard: React.FC<FeatureCardProps> = ({ icon, title, description }) => {
  return (
    <article className="group rounded-xl bg-[#131a26] border border-slate-800/60 p-6 hover:bg-[#18202f] hover:border-[#10d97b]/30 transition-all cursor-default">
      <div className="flex items-center gap-3 mb-3">
        <div className="w-9 h-9 rounded-xl bg-[#10d97b]/10 flex items-center justify-center shrink-0">
          {icon}
        </div>
        <span className="font-bold text-white">{title}</span>
      </div>
      <p className="text-sm text-slate-400 leading-relaxed">{description}</p>
    </article>
  );
};

export const LandingPage: React.FC = () => {
  return (
    <div className="min-h-screen bg-[#0b0f19] text-white relative overflow-x-hidden">
      {/* Top back/brand bar */}
      <div className="max-w-7xl mx-auto px-4 py-6 flex items-center gap-3">
        <a
          href="/"
          className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-[#10d97b] transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>Back to Home</span>
        </a>
      </div>

      {/* Hero Section */}
      <header className="relative px-4 py-12 sm:py-16 text-center">
        {/* Emerald glow behind brand */}
        <div className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-72 w-72 rounded-full bg-[#10d97b]/10 blur-3xl" />

        <div className="relative max-w-3xl mx-auto">
          <div className="inline-flex items-center justify-center w-20 h-20 rounded-2xl bg-[#10d97b]/10 border border-[#10d97b]/30 mb-6">
            <Film className="w-10 h-10 text-[#10d97b]" />
          </div>

          <h1 className="text-5xl sm:text-6xl font-extrabold tracking-tight mb-3">
            CineBox
          </h1>
          <p className="text-xl sm:text-2xl text-slate-300 max-w-xl mx-auto mb-8">
            Stream, download & enjoy multi-server cinema — anytime, anywhere.
          </p>

          <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 justify-center">
            <a
              href="/"
              className="px-6 py-3 rounded-full bg-[#10d97b] text-[#0b0f19] font-semibold hover:bg-[#0fe083] transition-colors"
            >
              Launch Web App
            </a>
            <a
              href={RELEASES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="px-6 py-3 rounded-full bg-white/5 border border-slate-700 text-white font-semibold hover:bg-white/10 transition-colors inline-flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" />
              Download Android APK
            </a>
            <a
              href="#features"
              className="px-6 py-3 rounded-full bg-white/5 border border-slate-700 text-slate-300 font-semibold hover:bg-white/10 transition-colors"
            >
              View Features
            </a>
          </div>
        </div>
      </header>

      {/* Feature Grid */}
      <section id="features" className="max-w-6xl mx-auto px-4 pb-16">
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          <FeatureCard
            icon={<Film className="w-5 h-5 text-[#10d97b]" />}
            title="Multi-Server Playback"
            description="Seamlessly switch between S1–S4 embedded sources with auto-failover and built-in SSRF-safe adblock proxy protection."
          />
          <FeatureCard
            icon={<Languages className="w-5 h-5 text-[#10d97b]" />}
            title="Multi-Language Support"
            description="Multi-language audio track switching with Hindi, Tamil and Telugu dubs, plus subtitle options."
          />
          <FeatureCard
            icon={<ShieldCheck className="w-5 h-5 text-[#10d97b]" />}
            title="Built-In WebView Ad & Popup Protection"
            description="Native Android WebView ad, popunder and tracker blocking at the process level, plus JavaScript scam overlay removal — without affecting video playback."
          />
          <FeatureCard
            icon={<FolderDown className="w-5 h-5 text-[#10d97b]" />}
            title="Download Options Viewer"
            description="Smart-sorted direct links (smallest-first, reliable hosts first), quality filter pills, and copy-link support for IDM/1DM integration."
          />
          <FeatureCard
            icon={<Smartphone className="w-5 h-5 text-[#10d97b]" />}
            title="Lightweight Android APK"
            description="Built with Capacitor, the APK is lightweight, supports Android 6.0+, and ships as a keystore-signed release build via GitHub Actions."
          />
          <FeatureCard
            icon={<Layout className="w-5 h-5 text-[#10d97b]" />}
            title="Responsive Dark UI"
            description="Mobile-first responsive design with smooth dark theme transitions and accessible focus states across all surfaces."
          />
        </div>
      </section>

      {/* Install APK Strip */}
      <section className="max-w-2xl mx-auto px-4 pb-16">
        <div className="bg-[#131a26] border border-slate-800/60 rounded-2xl p-6 sm:p-8">
          <h2 className="text-lg font-bold mb-5">How to Install the Android APK</h2>
          <ol className="space-y-4">
            <li className="flex gap-3">
              <span className="flex items-center justify-center w-7 h-7 rounded-full bg-[#10d97b]/10 text-[#10d97b] font-bold text-sm shrink-0">1</span>
              <span className="text-sm text-slate-300 leading-relaxed">
                Open{' '}
                <a
                  href={RELEASES_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#10d97b] hover:underline"
                >
                  the Releases page
                </a>{' '}
                and download the latest signed <code className="text-slate-400">app-release.apk</code>.
              </span>
            </li>
            <li className="flex gap-3">
              <span className="flex items-center justify-center w-7 h-7 rounded-full bg-[#10d97b]/10 text-[#10d97b] font-bold text-sm shrink-0">2</span>
              <span className="text-sm text-slate-300 leading-relaxed">
                On your Android device, go to <span className="text-slate-400">Settings → Security → Install unknown apps</span> and allow it for your browser or file manager.
              </span>
            </li>
            <li className="flex gap-3">
              <span className="flex items-center justify-center w-7 h-7 rounded-full bg-[#10d97b]/10 text-[#10d97b] font-bold text-sm shrink-0">3</span>
              <span className="text-sm text-slate-300 leading-relaxed">
                Tap the downloaded APK to install it, then launch CineBox and start streaming.
              </span>
            </li>
          </ol>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-slate-800/60 py-8">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-4">
          <p className="text-xs text-slate-500">© {new Date().getFullYear()} CineBox. All rights reserved.</p>
          <nav className="flex flex-wrap justify-center gap-x-6 gap-y-2">
            <a href="/privacy" className="text-xs text-slate-400 hover:text-[#10d97b] transition-colors">
              Privacy Policy
            </a>
            <a href="/terms" className="text-xs text-slate-400 hover:text-[#10d97b] transition-colors">
              Terms
            </a>
            <a href="/contact" className="text-xs text-slate-400 hover:text-[#10d97b] transition-colors">
              Contact
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
};
