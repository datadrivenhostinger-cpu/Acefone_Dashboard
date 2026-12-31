import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import { OrganicTraffic } from "@/components/views/people";

export const metadata: Metadata = { title: "Organic Traffic" };

export default function Page({ searchParams }: PageProps<"/traffic/organic">) {
  return (
    <Suspense fallback={<Skeleton title="Organic Traffic" />}>
      <OrganicTraffic searchParams={searchParams} />
    </Suspense>
  );
}
