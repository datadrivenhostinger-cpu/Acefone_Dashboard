import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FEATURES, LANDING } from "@/lib/dashboard/features";
import { Skeleton } from "@/components/ui";
import { ChatgptAnalysis } from "@/components/views/ga4";

export const metadata: Metadata = { title: "ChatGPT Analysis" };

export default function Page({ searchParams }: PageProps<"/visibility/chatgpt">) {
  if (!FEATURES.chatgpt) redirect(LANDING);
  return (
    <Suspense fallback={<Skeleton title="ChatGPT Analysis" />}>
      <ChatgptAnalysis searchParams={searchParams} />
    </Suspense>
  );
}
