import { Forbidden } from "@/components/forbidden";

export const metadata = { title: "No access" };

export default function ForbiddenPage() {
  return (
    <main className="p-6">
      <Forbidden />
    </main>
  );
}
