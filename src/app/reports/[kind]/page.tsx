import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { FEATURES, LANDING } from "@/lib/dashboard/features";
import { Skeleton } from "@/components/ui";
import { PeriodReport } from "@/components/views/reports";

const TITLES = { weekly: "Weekly Report", monthly: "Monthly Report" };
type Kind = keyof typeof TITLES;
type Props = PageProps<"/reports/[kind]">;

export const generateStaticParams = () => Object.keys(TITLES).map((kind) => ({ kind }));

export async function generateMetadata({ params }: Props) {
  const { kind } = await params;
  return { title: TITLES[kind as Kind] ?? "Not found" };
}

/** Never reads the address itself, so one prefetched shell serves every report link. */
export default function Page({ params, searchParams }: Props) {
  if (!FEATURES.reports) redirect(LANDING);
  return (
    <Suspense fallback={<Skeleton />}>
      <Report params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Report({ params, searchParams }: Props) {
  const { kind } = await params;
  if (!Object.hasOwn(TITLES, kind)) notFound();
  return (
    <Suspense fallback={<Skeleton title={TITLES[kind as Kind]} />}>
      <PeriodReport kind={kind as Kind} searchParams={searchParams} />
    </Suspense>
  );
}
