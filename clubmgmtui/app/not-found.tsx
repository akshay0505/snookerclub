import Link from "next/link";
import { SearchX } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
      <div className="rounded-full bg-muted p-4 text-muted-foreground">
        <SearchX className="size-8" />
      </div>
      <p className="text-sm font-semibold text-muted-foreground">404</p>
      <h1 className="text-2xl font-bold">Page not found</h1>
      <p className="text-muted-foreground">The address may be mistyped, or the page has moved.</p>
      <Link href="/" className={buttonVariants()}>
        Go to Home
      </Link>
    </main>
  );
}
