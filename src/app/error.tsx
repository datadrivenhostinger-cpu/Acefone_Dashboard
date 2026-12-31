"use client";

export default function ErrorPage({ retry }: { retry: () => void }) {
  return (
    <div role="alert" className="panel px-6 py-12 text-center">
      <p className="text-[15px] font-bold text-ink">This report could not be loaded</p>
      <p className="mt-1 mb-4 text-muted">The saved data may be updating. Try again in a moment.</p>
      <button type="button" className="control" onClick={() => retry()}>
        Try again
      </button>
    </div>
  );
}
