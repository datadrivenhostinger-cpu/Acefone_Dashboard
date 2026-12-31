import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import { SearchMetrics } from "@/components/views/search-metrics";

export const metadata: Metadata = { title: "Search Metrics" };

export default function Page({ searchParams }: PageProps<"/traffic/search-metrics">) {
  return (
    <Suspense fallback={<Skeleton title="Search Metrics" />}>
      <SearchMetrics searchParams={searchParams} />
    </Suspense>
  );
}
