"use client";

import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { businessInfo } from "@/lib/data";
import { inquiryQuery, readInquiryIds, resolveInquiry, type DirectoryReference } from "@/lib/inquiry-context";

const QuickContactForm = dynamic(() => import("./QuickContactForm"), {
  loading: () => <p className="form-loading" role="status">Formular wird geladen …</p>,
});

type Props = { projectTitles: Record<string, string> };

function Entry({ query, projectTitles }: Props & { query: string }) {
  const ids = readInquiryIds(new URLSearchParams(query));
  const directoryQuery = inquiryQuery({ task: ids.task, city: ids.city });
  const [directory, setDirectory] = useState<DirectoryReference | null>(null);
  const pendingDirectory = useRef<Promise<DirectoryReference> | null>(null);
  useEffect(() => {
    if (!directoryQuery) return;
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 4500);
    const lookup: Promise<DirectoryReference> = fetch("/api/anfrage-kontext?" + directoryQuery, { signal: controller.signal })
      .then(response => response.ok ? response.json() : {})
      .catch(() => ({}))
      .finally(() => window.clearTimeout(timeout));
    pendingDirectory.current = lookup;
    lookup.then(result => { if (active) setDirectory(result); });
    return () => { active = false; window.clearTimeout(timeout); controller.abort(); };
  }, [directoryQuery]);
  const context = resolveInquiry(ids, projectTitles, directory ?? {});
  return <QuickContactForm initialService={context.ids.service} initialDetails={context.reference}
    resolveInitialDetails={directoryQuery ? async () => {
      const verified = directory ?? await pendingDirectory.current ?? {};
      return resolveInquiry(ids, projectTitles, verified).reference;
    } : undefined}
    contactLabels={{ task: context.ids.task ? directory?.task?.name : undefined,
      city: directory?.city?.unconfirmed ? undefined : directory?.city?.name,
      project: context.ids.project ? projectTitles[context.ids.project] : undefined }}
    inquiryContext={context.ids} businessInquiry={Boolean(context.ids.business)} embedded/>;
}

function CurrentEntry({ projectTitles }: Props) {
  const query = inquiryQuery(readInquiryIds(useSearchParams()));
  return <Entry key={query} query={query} projectTitles={projectTitles}/>;
}

export default function InquiryPanel({ projectTitles }: Props) {
  return <section id="kontakt-form" className="studio-inquiry"><div className="studio-shell inquiry-grid">
    <div><h2>Kostenloses Angebot anfragen</h2><p>Ihr Name und eine Telefonnummer oder E-Mail-Adresse genügen. Wenn Sie schon wissen, was ansteht, helfen uns ein paar Angaben oder ein Foto bei der Preiskalkulation.</p>
      <a className="inquiry-phone" href={"tel:" + businessInfo.phone.replace(/\s/g,"")}>{businessInfo.phone}</a>
      <a className="inquiry-email" href={"mailto:" + businessInfo.email}>{businessInfo.email}</a></div>
    <div className="inquiry-entry">
      <Suspense fallback={<Entry query="" projectTitles={projectTitles}/>}>
        <CurrentEntry projectTitles={projectTitles}/>
      </Suspense>
    </div>
  </div></section>;
}
