import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import { DirectTraffic } from "@/components/views/people";

export const metadata: Metadata = { title: "Direct Traffic" };

export default function Page({ searchParams }: PageProps<"/traffic/direct">) {
  return (
    <Suspense fallback={<Skeleton title="Direct Traffic" />}>
      <DirectTraffic searchParams={searchParams} />
    </Suspense>
  );
}
