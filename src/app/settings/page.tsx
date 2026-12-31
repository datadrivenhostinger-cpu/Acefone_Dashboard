import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FEATURES, LANDING } from "@/lib/dashboard/features";
import { Skeleton } from "@/components/ui";
import { Settings } from "@/components/views/settings";

export const metadata: Metadata = { title: "Data & Automation Settings" };

export default function Page() {
  if (!FEATURES.settings) redirect(LANDING);
  return (
    <Suspense fallback={<Skeleton title="Data & Automation Settings" />}>
      <Settings />
    </Suspense>
  );
}
