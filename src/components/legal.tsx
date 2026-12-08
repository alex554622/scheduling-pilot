import type { ReactNode } from "react";
import { MarketingHeader } from "@/components/marketing-header";
import { MarketingFooter } from "@/components/marketing-footer";
import { SUPPORT_EMAIL } from "@/lib/contact";

/**
 * The frame shared by the legal pages (privacy policy, terms, the Mexican
 * aviso de privacidad), so they read and look the same.
 */
export function LegalPage({
  title,
  updated,
  updatedLabel = "Last updated",
  intro,
  children,
}: {
  title: string;
  updated: string;
  updatedLabel?: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background">
      <MarketingHeader />
      <main className="mx-auto max-w-3xl px-6 pb-20 pt-8 text-foreground">
        <h1 className="text-4xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          {updatedLabel} {updated}
        </p>
        {intro && <div className="mt-6 text-[15px] leading-relaxed text-muted-foreground">{intro}</div>}
        {children}
      </main>
      <MarketingFooter />
    </div>
  );
}

export function LegalSection({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section
      id={id}
      className="mt-10 scroll-mt-24 space-y-3 text-[15px] leading-relaxed text-muted-foreground [&_h3]:mt-5 [&_h3]:font-semibold [&_h3]:text-foreground [&_li]:ml-5 [&_li]:list-disc [&_li]:pl-1 [&_strong]:text-foreground [&_ul]:space-y-2"
    >
      <h2 className="text-xl font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  );
}

export function SupportMail() {
  return (
    <a href={`mailto:${SUPPORT_EMAIL}`} className="text-primary underline">
      {SUPPORT_EMAIL}
    </a>
  );
}
