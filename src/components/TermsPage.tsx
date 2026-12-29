import React from 'react';
import { Mail, ChevronLeft } from 'lucide-react';

const TERMS_SECTIONS: { title: string; body: React.ReactNode }[] = [
  {
    title: 'Acceptable Use',
    body: 'You agree to use CineBox only for lawful purposes. You may not upload, post, transmit, or make available any content that is unlawful, harmful, threatening, abusive, harassing, defamatory, vulgar, obscene, or otherwise objectionable.',
  },
  {
    title: 'Third-Party Content & Links',
    body: 'CineBox may contain links to third-party websites and embedded media providers that are not owned or controlled by us. We do not endorse or assume responsibility for any third-party content, privacy practices, or products. Your use of third-party content is at your own risk.',
  },
  {
    title: 'Availability / As-Is Notice',
    body: 'CineBox is provided on an "as is" and "as available" basis without warranties of any kind, either express or implied, including but not limited to warranties of merchantability, fitness for a particular purpose, title, or non-infringement. We do not warrant that CineBox will be error-free or uninterrupted.',
  },
  {
    title: 'Intellectual Property / DMCA',
    body: 'All content, logos, branding, and code in CineBox are owned by CineBox or its licensors and are protected by intellectual property laws. If you believe any material infringes your copyright, please direct DMCA infringement inquiries to allforu.ai@gmail.com with sufficient detail to identify the claimed work and location.',
  },
  {
    title: 'Limitation of Liability',
    body: 'In no event shall CineBox be liable for any indirect, incidental, special, consequential, or punitive damages, or any loss of profits or revenues, whether incurred directly or indirectly, or any loss of data, use, goodwill, or other intangible losses, arising out of or relating to your use or inability to use CineBox.',
  },
  {
    title: 'Changes to Terms',
    body: 'We may revise these Terms at any time. Continued use of CineBox after any revisions constitutes your acceptance of the new terms.',
  },
];

export const TermsPage: React.FC = () => {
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
        <h1 className="text-3xl sm:text-4xl font-bold mb-2">Terms of Service</h1>
        <p className="text-sm text-slate-400 mb-8">Last Updated: 2026-12-28</p>

        {TERMS_SECTIONS.map((section) => (
          <section key={section.title} className="mb-8">
            <h2 className="text-lg font-semibold mb-2 text-white">{section.title}</h2>
            <p className="text-sm text-slate-300 leading-relaxed">{section.body}</p>
          </section>
        ))}

        <section className="mb-8">
          <h2 className="text-lg font-semibold mb-2 text-white">Contact</h2>
          <p className="text-sm text-slate-300">
            For any questions about these Terms, contact us at{' '}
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
