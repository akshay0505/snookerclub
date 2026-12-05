"use client";

import { formatPaise } from "@snooker/billing-engine";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { RequireRole } from "@/components/require-role";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/label";
import { Table, TBody, Td, Th, THead, Tr } from "@/components/ui/table";
import { toast } from "@/components/ui/toaster";
import { api } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { keys } from "@/lib/queries";

interface Row {
  line: number;
  name: string;
  phone: string | null;
  amountPaise: number | null;
  action: "create" | "match" | null;
  problem: string | null;
}
interface Report {
  dryRun: boolean;
  rows: Row[];
  totalPaise: number;
  problems: number;
  imported: number;
}

const EXAMPLE = "name,phone,amount\nArjun Mehta,9876543210,1250\nBala,,300.50";

function ImportScreen() {
  const qc = useQueryClient();
  const router = useRouter();
  const [csv, setCsv] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const run = useMutation({
    mutationFn: (dryRun: boolean) =>
      api<Report>("/customers/import-opening", { method: "POST", body: { csv, dryRun } }),
    onSuccess: (r) => {
      setReport(r);
      if (!r.dryRun) {
        qc.invalidateQueries({ queryKey: ["customers"] });
        qc.invalidateQueries({ queryKey: keys.creditSummary });
        toast.success(
          `Imported ${r.imported} opening balances, ${formatPaise(r.totalPaise)} in all`,
        );
        router.push("/customers/?hasDues=1");
      }
    },
  });

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-4">
      <div className="flex items-center gap-2">
        <Link
          href="/customers/"
          className={buttonVariants({ variant: "ghost", size: "icon" })}
          aria-label="Back to customers"
        >
          <ArrowLeft />
        </Link>
        <div>
          <h1 className="text-2xl font-bold">Import opening balances</h1>
          <p className="text-sm text-muted-foreground">
            From your Excel: save it as CSV with columns name, phone (optional), amount.
          </p>
        </div>
      </div>
      <Card className="grid gap-3 p-4">
        <Field label="CSV file" htmlFor="csv-file">
          <input
            id="csv-file"
            type="file"
            accept=".csv,text/csv"
            className="text-sm"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) {
                setCsv(await f.text());
                setReport(null);
              }
            }}
          />
        </Field>
        <Field label="…or paste it here" htmlFor="csv-text">
          <textarea
            id="csv-text"
            className="min-h-40 w-full rounded-md border border-input bg-card p-3 font-mono text-sm"
            placeholder={EXAMPLE}
            value={csv}
            onChange={(e) => {
              setCsv(e.target.value);
              setReport(null);
            }}
          />
        </Field>
        {run.error && <p className="text-sm text-destructive">{errorText(run.error)}</p>}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!csv.trim()}
            loading={run.isPending && run.variables === true}
            onClick={() => run.mutate(true)}
          >
            Check (dry run)
          </Button>
          <Button
            disabled={!report || report.problems > 0 || !report.rows.length}
            loading={run.isPending && run.variables === false}
            onClick={() => run.mutate(false)}
          >
            Import {report && !report.problems ? `${report.rows.length} balances` : ""}
          </Button>
        </div>
      </Card>
      {report && (
        <Card className="grid gap-3 p-4">
          <p className="text-sm">
            <strong>{report.rows.length}</strong> rows · total{" "}
            <strong>{formatPaise(report.totalPaise)}</strong> ·{" "}
            {report.problems ? (
              <span className="font-semibold text-destructive">
                {report.problems} with problems. Fix them in the file and check again.
              </span>
            ) : (
              <span className="text-primary">ready to import</span>
            )}
          </p>
          <Table>
            <THead>
              <Tr>
                <Th>Line</Th>
                <Th>Name</Th>
                <Th className="text-right">Amount</Th>
                <Th>Result</Th>
              </Tr>
            </THead>
            <TBody>
              {report.rows.map((r) => (
                <Tr key={r.line} className={r.problem ? "bg-destructive/5" : undefined}>
                  <Td className="text-muted-foreground">{r.line}</Td>
                  <Td>
                    {r.name || "—"}
                    {r.phone && (
                      <span className="block text-xs text-muted-foreground">{r.phone}</span>
                    )}
                  </Td>
                  <Td className="text-right tabular-nums">
                    {r.amountPaise ? formatPaise(r.amountPaise) : "—"}
                  </Td>
                  <Td>
                    {r.problem ? (
                      <span className="text-sm text-destructive">{r.problem}</span>
                    ) : (
                      <Badge variant={r.action === "create" ? "default" : "muted"}>
                        {r.action === "create" ? "new customer" : "existing customer"}
                      </Badge>
                    )}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
    </div>
  );
}

export default function ImportPage() {
  return (
    <RequireRole roles={["admin"]}>
      <ImportScreen />
    </RequireRole>
  );
}
