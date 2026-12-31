import Link from "next/link";

export default function NotFound() {
  return (
    <div className="panel px-6 py-12 text-center">
      <p className="text-[15px] font-bold text-ink">Page not found</p>
      <Link href="/traffic/search-metrics" className="mt-3 inline-block font-medium text-brand underline">
        Go to Search Metrics
      </Link>
    </div>
  );
}
