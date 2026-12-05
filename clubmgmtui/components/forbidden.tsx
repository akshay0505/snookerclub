import Link from "next/link";
import { ShieldX } from "lucide-react";
import { buttonVariants } from "./ui/button";

export function Forbidden() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
      <div className="rounded-full bg-destructive/10 p-4 text-destructive">
        <ShieldX className="size-8" />
      </div>
      <p className="text-sm font-semibold text-muted-foreground">403</p>
      <h1 className="text-2xl font-bold">You do not have access to this page</h1>
      <p className="text-muted-foreground">
        This page is for admins only. Ask the club owner if you need access.
      </p>
      <Link href="/" className={buttonVariants()}>
        Go to Home
      </Link>
    </div>
  );
}
