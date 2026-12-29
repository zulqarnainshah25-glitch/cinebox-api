import React, { useState } from 'react';
import { Check, Copy, Mail, ChevronLeft } from 'lucide-react';

const SUPPORT_EMAIL = 'allforu.ai@gmail.com';

export const ContactPage: React.FC = () => {
  const [copied, setCopied] = useState<boolean>(false);

  const handleCopyEmail = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(SUPPORT_EMAIL);
      } else {
        // Fallback for older browsers / WebView contexts
        const textarea = document.createElement('textarea');
        textarea.value = SUPPORT_EMAIL;
        textarea.setAttribute('readonly', 'true');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // Fallback: show the mailto link in an overlay is acceptable, but do not silently fail
      window.alert('Copy failed. You can copy manually from the email link below.');
    }
  };

  return (
    <div className="min-h-screen bg-[#0b0f19] text-white px-4 py-12">
      {/* Top back/brand bar */}
      <div className="max-w-7xl mx-auto mb-8 flex items-center gap-2">
        <a href="/" className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-[#10d97b] transition-colors">
          <ChevronLeft className="w-4 h-4" />
          <span>Back to Home</span>
        </a>
      </div>

      <div className="max-w-2xl mx-auto">
        <h1 className="text-3xl sm:text-4xl font-bold mb-2">Contact & Support</h1>
        <p className="text-sm text-slate-400 mb-8">
          Need help with a bug, APK issue, or general feedback? Reach us.
        </p>

        {/* Primary support email */}
        <section className="mb-8">
          <h2 className="text-lg font-semibold mb-3 text-white flex items-center gap-2">
            <Mail className="w-5 h-5 text-amber-400" /> Primary Support Email
          </h2>
          <p className="text-sm text-slate-300 mb-3">
            The fastest way to get support is to email us directly.
          </p>
          <div className="flex flex-col sm:flex-row gap-3">
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              className="flex items-center justify-center gap-2 flex-1 rounded-xl bg-amber-950/20 border border-amber-500/30 text-amber-400 px-4 py-3 font-medium hover:bg-amber-950/30 transition-colors"
            >
              <Mail className="w-4 h-4" />
              {SUPPORT_EMAIL}
            </a>
            <button
              type="button"
              onClick={handleCopyEmail}
              className="flex items-center justify-center gap-2 flex-1 rounded-xl bg-slate-800 border border-slate-700 text-slate-200 px-4 py-3 font-medium hover:bg-slate-700 transition-colors"
              aria-label="Copy support email"
            >
              {copied ? (
                <>
                  <Check className="w-4 h-4 text-emerald-400" />
                  Copied!
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  Copy Email
                </>
              )}
            </button>
          </div>
          <p className="text-xs text-slate-500 mt-2">
            Response time: typically within 1-3 business days.
          </p>
        </section>

        {/* GitHub Issues */}
        <section className="mb-8">
          <h2 className="text-lg font-semibold mb-3 text-white flex items-center gap-2">
            <Mail className="w-5 h-5 text-amber-400" /> GitHub Issues
          </h2>
          <p className="text-sm text-slate-300 mb-3">
            For bug reports, APK feedback, or feature requests, please open an issue on our GitHub repository:
          </p>
          <a
            href="https://github.com/zulqarnainshah25-glitch/cinebox-api/issues"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-800 border border-slate-700 text-slate-200 px-4 py-3 font-medium hover:bg-slate-700 transition-colors"
          >
            <Mail className="w-4 h-4" />
            github.com/zulqarnainshah25-glitch/cinebox-api/issues
          </a>
        </section>

        {/* Response time & navigation */}
        <section className="mb-8">
          <h2 className="text-lg font-semibold mb-3 text-white">Response Time</h2>
          <p className="text-sm text-slate-300">
            We aim to respond to all support inquiries within 1-3 business days.
          </p>
        </section>

        {/* Back to home */}
        <section className="text-center">
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-xl bg-amber-950/20 border border-amber-500/30 text-amber-400 px-6 py-3 font-bold hover:bg-amber-950/30 transition-colors"
          >
            ← Back to Home
          </a>
        </section>
      </div>
    </div>
  );
};
