type SkeletonVariant = 'auth' | 'session' | 'overview' | 'form' | 'table' | 'profile' | 'settings';

interface PortalLoadingSkeletonProps {
  variant: SkeletonVariant;
  label: string;
  isAdmin?: boolean;
}

function SkeletonBlock({ className = '' }: { className?: string }) {
  return <div className={`skeleton-shimmer rounded-lg ${className}`} />;
}

export function PortalLoadingSkeleton({ variant, label, isAdmin = false }: PortalLoadingSkeletonProps) {
  const content = (() => {
    if (variant === 'session') {
      return (
        <div className="min-h-dvh bg-[#f4f6f9] dark:bg-[#07111f]">
          <div className="flex h-16 items-center justify-between border-b border-slate-200 bg-white px-5 dark:border-slate-800 dark:bg-[#0D1A2E]">
            <SkeletonBlock className="h-8 w-32" />
            <div className="flex items-center gap-3">
              <SkeletonBlock className="h-8 w-8 rounded-full" />
              <SkeletonBlock className="h-8 w-28" />
            </div>
          </div>
          <div className="flex">
            <aside className="hidden w-60 shrink-0 border-r border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1A2E] lg:block">
              <SkeletonBlock className="h-10 w-full" />
              <div className="mt-8 space-y-4">
                {Array.from({ length: isAdmin ? 8 : 6 }, (_, index) => <SkeletonBlock key={index} className="h-8 w-full" />)}
              </div>
            </aside>
            <main className="w-full px-4 py-6 sm:px-7 lg:px-8">
              <SkeletonBlock className="h-4 w-52" />
              <SkeletonBlock className="mt-5 h-8 w-72 max-w-full" />
              <SkeletonBlock className="mt-3 h-4 w-96 max-w-full" />
              <div className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {Array.from({ length: isAdmin ? 8 : 4 }, (_, index) => (
                  <div key={index} className="rounded-[12px] border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0D1A2E]">
                    <SkeletonBlock className="h-3 w-2/3" />
                    <SkeletonBlock className="mt-3 h-7 w-1/3" />
                  </div>
                ))}
              </div>
              <TableSkeleton columnCount={isAdmin ? 8 : 7} />
            </main>
          </div>
        </div>
      );
    }

    if (variant === 'auth') {
      return (
        <div className="mx-auto mt-2 w-full max-w-[440px] rounded-[20px] border border-slate-200 bg-white p-8 shadow-stage dark:border-slate-800 dark:bg-[#0D1A2E] max-sm:mx-0 max-sm:mt-0 max-sm:max-w-none max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent max-sm:p-6 max-sm:shadow-none dark:max-sm:bg-transparent">
          <div className="mb-8 flex items-center justify-between">
            <SkeletonBlock className="h-8 w-28" />
            <SkeletonBlock className="h-4 w-24" />
          </div>
          <SkeletonBlock className="h-7 w-52 max-w-full" />
          <SkeletonBlock className="mt-3 h-4 w-full" />
          <SkeletonBlock className="mt-2 h-4 w-4/5" />
          <div className="mt-7 space-y-5">
            <SkeletonBlock className="h-11 w-full" />
            <SkeletonBlock className="h-11 w-full" />
            <SkeletonBlock className="h-11 w-full" />
            <SkeletonBlock className="h-11 w-full rounded-[10px]" />
          </div>
          <SkeletonBlock className="mx-auto mt-6 h-4 w-40" />
        </div>
      );
    }

    if (variant === 'overview') {
      return (
        <>
          <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: isAdmin ? 8 : 4 }, (_, index) => (
              <div key={index} className="rounded-[12px] border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#0D1A2E]">
                <SkeletonBlock className="h-3 w-2/3" />
                <SkeletonBlock className="mt-3 h-7 w-1/3" />
                <SkeletonBlock className="mt-2 h-3 w-1/2" />
              </div>
            ))}
          </div>
          <div className="mb-5 grid gap-4 xl:grid-cols-2">
            {[0, 1].map((item) => (
              <section key={item} className="rounded-[14px] border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1A2E]">
                <SkeletonBlock className="h-5 w-40" />
                <SkeletonBlock className="mt-2 h-3 w-3/5" />
                <div className="mt-6 space-y-5">
                  {[0, 1, 2].map((row) => <SkeletonBlock key={row} className="h-3 w-full" />)}
                </div>
              </section>
            ))}
          </div>
          <TableSkeleton columnCount={isAdmin ? 8 : 7} />
        </>
      );
    }

    if (variant === 'form') {
      return (
        <section className="max-w-3xl rounded-[14px] border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-[#0D1A2E] sm:p-6">
          <SkeletonBlock className="h-5 w-40" />
          <SkeletonBlock className="mt-2 h-3 w-3/4" />
          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            {[0, 1, 2].map((item) => <SkeletonBlock key={item} className="h-24 rounded-[11px]" />)}
          </div>
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {Array.from({ length: 6 }, (_, item) => <SkeletonBlock key={item} className="h-11" />)}
          </div>
          <SkeletonBlock className="mt-6 h-10 w-36" />
        </section>
      );
    }

    if (variant === 'profile' || variant === 'settings') {
      return (
        <div className="max-w-3xl space-y-5">
          {Array.from({ length: variant === 'profile' ? 3 : 2 }, (_, item) => (
            <section key={item} className="rounded-[14px] border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0D1A2E] sm:p-6">
              <SkeletonBlock className="h-5 w-44" />
              <SkeletonBlock className="mt-2 h-3 w-3/5" />
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                {[0, 1, 2, 3].map((field) => <SkeletonBlock key={field} className="h-10" />)}
              </div>
              <SkeletonBlock className="mt-5 h-9 w-32" />
            </section>
          ))}
        </div>
      );
    }

    return <TableSkeleton />;
  })();

  return (
    <section role="status" aria-label={label} aria-busy="true">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true">{content}</div>
    </section>
  );
}

function TableSkeleton({ columnCount = 6 }: { columnCount?: number }) {
  return (
    <section className="overflow-hidden rounded-[14px] border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#0D1A2E]">
      <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
        <div className="w-full">
          <SkeletonBlock className="h-4 w-44" />
          <SkeletonBlock className="mt-2 h-3 w-64 max-w-full" />
        </div>
        <SkeletonBlock className="h-9 w-28 shrink-0" />
      </div>
      <div className="space-y-5 p-5">
        {[0, 1, 2, 3, 4].map((row) => (
          <div key={row} className={`grid grid-cols-4 items-center gap-4 sm:grid-cols-6 ${columnCount > 6 ? 'xl:grid-cols-8' : ''}`}>
            {Array.from({ length: columnCount }, (_, column) => (
              <SkeletonBlock key={column} className={`${column > 2 ? 'hidden sm:block' : ''} h-3 ${column === 0 ? 'w-4/5' : 'w-full'}`} />
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
