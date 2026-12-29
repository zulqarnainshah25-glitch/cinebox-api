import React from 'react';
import { Mail, ChevronLeft } from 'lucide-react';

const POLICY_SECTIONS: { title: string; body: React.ReactNode }[] = [
  {
    title: 'Information We Collect',
    body: 'CineBox is primarily a client-side streaming and download application. We may collect and store the following local data: watch history, watchlist entries, downloaded items (movie files), playback preferences, search history, and custom movie links. These are stored locally on your device or in Supabase-backed user accounts, depending on your preferences.',
  },
  {
    title: 'Local Storage Preferences',
    body: 'CineBox stores user preferences (watch history, resume positions, subtitle preferences, download state) in your device storage. These preferences never leave your device unless you sign in with a Supabase account.',
  },
  {
    title: 'Optional Account Features',
    body: 'If you choose to sign in via Supabase (email/password), we may store your username, profile details, and authenticated session tokens. Account data is used only to sync your watchlist, watch history, and in-app downloads across your registered devices.',
  },
  {
    title: 'Third-Party Embedded Media Providers',
    body: 'Playback streams are served through third-party embed providers (e.g., VidSrc.sh, VidLink.pro, VidFast, 2Embed, nxsha.space) that may have their own privacy policies. We are not responsible for the data practices of these providers. We encourage you to review their privacy policies.',
  },
  {
    title: 'No Selling of Personal Data',
    body: 'We do not sell, rent, or trade your personal data to third parties.',
  },
  {
    title: "Children's Privacy",
    body: 'CineBox is not directed at children under 13. We do not knowingly collect personal data from children under 13. If you believe a child has provided us data, contact us and we will delete it.',
  },
  {
    title: 'Updates',
    body: 'We may update our privacy policy from time to time. Changes will be posted on this page with an updated "Last Updated" date.',
  },
];

export const PrivacyPage: React.FC = () => {
  return (
    <div className="min-h-screen bg-[#0b0f19] text-white px-4 py-12">
      {/* Top back/brand bar */}
      <div className="max-w-7xl mx-auto mb-8 flex items-center gap-2">
        <a href="/" className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-[#10d97b] transition-colors">
          <ChevronLeft className="w-4 h-4" />
          <span>Back to Home</span>
        </a>
      </div>

      <div className="max-w-3xl mx-auto">
        <h1 className="text-3xl sm:text-4xl font-bold mb-2">Privacy Policy</h1>
        <p className="text-sm text-slate-400 mb-8">Last Updated: 2026-12-28</p>

        {POLICY_SECTIONS.map((section) => (
          <section key={section.title} className="mb-8">
            <h2 className="text-lg font-semibold mb-2 text-white">{section.title}</h2>
            <p className="text-sm text-slate-300 leading-relaxed">{section.body}</p>
          </section>
        ))}

        <section className="mb-8">
          <h2 className="text-lg font-semibold mb-2 text-white">Contact</h2>
          <p className="text-sm text-slate-300">
            For any privacy questions or requests, contact us at{' '}
            <a href="mailto:allforu.ai@gmail.com" className="text-amber-400 hover:underline">
              allforu.ai@gmail.com
            </a>
            .
          </p>
        </section>
      </div>
    </div>
  );
};
