import { useQuery } from "@tanstack/react-query";
import { Leaf, Printer, ShieldCheck } from "lucide-react";
import { useParams } from "react-router";
import { Alert, Button, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { formatDate } from "../lib/rewards";

interface PublicCertificate {
  title: string;
  kind: string;
  issuedAt: string;
  verificationId: string;
  name: string;
}

/** Public, printable certificate. Anyone with the ID can confirm it was issued by WasteWise. */
export default function CertificatePage() {
  const { id = "" } = useParams();
  const q = useQuery({
    queryKey: ["certificate", id],
    queryFn: () =>
      api<{ certificate: PublicCertificate }>(`/api/rewards/certificates/verify/${encodeURIComponent(id)}`).then(
        (r) => r.certificate,
      ),
  });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <Alert>{q.error.message}</Alert>;
  const c = q.data!;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-center justify-between print:hidden">
        <p className="flex items-center gap-1.5 text-sm text-eco-700 dark:text-eco-500">
          <ShieldCheck className="h-4 w-4" /> Verified: issued by WasteWise
        </p>
        <Button variant="secondary" onClick={() => window.print()}>
          <Printer className="h-4 w-4" /> Print
        </Button>
      </div>
      <article className="rounded-2xl border-4 border-double border-eco-600 bg-white p-10 text-center text-slate-900 shadow-sm">
        <Leaf className="mx-auto h-10 w-10 text-eco-600" />
        <p className="mt-2 text-sm uppercase tracking-[0.3em] text-slate-600 dark:text-slate-400">
          WasteWise certificate
        </p>
        <p className="mt-8 text-slate-600">This certifies that</p>
        <h1 className="mt-2 text-3xl font-bold">{c.name}</h1>
        <p className="mt-6 text-lg">{c.title}</p>
        <p className="mt-8 text-sm text-slate-600 dark:text-slate-400">Issued {formatDate(c.issuedAt)}</p>
        <p className="mt-6 font-mono text-xs text-slate-600 dark:text-slate-400">
          Verification ID {c.verificationId} · verify at {window.location.origin}/certificates/{c.verificationId}
        </p>
      </article>
    </div>
  );
}
