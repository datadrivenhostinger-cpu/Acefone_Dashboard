import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import { AiTraffic } from "@/components/views/people";

export const metadata: Metadata = { title: "AI Search Traffic" };

export default function Page({ searchParams }: PageProps<"/visibility/ai-search">) {
  return (
    <Suspense fallback={<Skeleton title="AI Search Traffic" />}>
      <AiTraffic searchParams={searchParams} />
    </Suspense>
  );
}
