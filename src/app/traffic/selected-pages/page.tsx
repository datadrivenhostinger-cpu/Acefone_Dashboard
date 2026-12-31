import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import { SelectedPages } from "@/components/views/people";

export const metadata: Metadata = { title: "Selected Pages" };

export default function Page({ searchParams }: PageProps<"/traffic/selected-pages">) {
  return (
    <Suspense fallback={<Skeleton title="Selected Pages" />}>
      <SelectedPages searchParams={searchParams} />
    </Suspense>
  );
}
