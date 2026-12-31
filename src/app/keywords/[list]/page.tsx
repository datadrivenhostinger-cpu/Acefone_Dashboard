import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import { KeywordReport } from "@/components/views/keywords";
import { KEYWORD_PAGES, type KeywordPage } from "@/lib/dashboard/nav";

type Props = PageProps<"/keywords/[list]">;

export const generateStaticParams = () => Object.keys(KEYWORD_PAGES).map((list) => ({ list }));

export async function generateMetadata({ params }: Props) {
  const { list } = await params;
  return { title: KEYWORD_PAGES[list as KeywordPage] ?? "Not found" };
}

/** Never reads the address itself, so one prefetched shell serves every keyword link. */
export default function Page({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<Skeleton cards={8} />}>
      <KeywordList params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function KeywordList({ params, searchParams }: Props) {
  const { list } = await params;
  if (!Object.hasOwn(KEYWORD_PAGES, list)) notFound();
  const page = list as KeywordPage;
  return (
    <Suspense fallback={<Skeleton title={KEYWORD_PAGES[page]} cards={8} />}>
      <KeywordReport page={page} searchParams={searchParams} />
    </Suspense>
  );
}
