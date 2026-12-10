import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { inquiryQuery, readInquiryIds } from "@/lib/inquiry-context";

export const metadata: Metadata = {
  title: "Kontakt - Kostenlose Anfrage",
  description:
    "Kontaktieren Sie Möbelmontage Nürnberg für ein kostenloses Angebot. Telefon, WhatsApp oder Kontaktformular - wir sind für Sie da!",
  alternates: {
    canonical: "https://mobelmontage-nurnberg.de/kontakt",
  },
};

const attributionKeys = [
  "gclid", "gbraid", "wbraid", "gad_source", "gad_campaignid",
  "utm_source", "utm_medium", "utm_campaign",
] as const;

export default async function KontaktPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const { service, city } = readInquiryIds(params);
  const target = new URLSearchParams(inquiryQuery({ service, city }));

  for (const key of attributionKeys) {
    const value = params[key];
    if (typeof value === "string" && value.trim() && value.length <= 256 && !/[\u0000-\u001f\u007f]/.test(value)) {
      target.set(key, value);
    }
  }

  const query = target.toString();
  redirect(query ? `/?${query}#kontakt-form` : "/#kontakt-form");
}
