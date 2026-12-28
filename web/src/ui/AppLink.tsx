import type { ComponentProps } from "react";
import { Link, useSearchParams } from "wouter";
import { listeningIn } from "../lib/listening";
import { rangeSearch } from "../lib/range";

/** Builds hrefs that keep the current date range, so moving between surfaces keeps the scope. Between Patterns tabs they also keep what is counted. */
export function useRangeHref() {
  const [params] = useSearchParams();
  const range = rangeSearch({ from: params.get("from") ?? undefined, to: params.get("to") ?? undefined });
  const of = listeningIn(params);
  return (path: string) => {
    const search = of !== "music" && path.startsWith("/patterns/") && !path.includes("of=") ? `${range || "?"}${range ? "&" : ""}of=${of}` : range;
    if (!search) return path;
    return path.includes("?") ? `${path}&${search.slice(1)}` : `${path}${search}`;
  };
}

export function AppLink({ to, ...props }: { to: string } & Omit<ComponentProps<"a">, "href">) {
  const href = useRangeHref();
  return <Link href={href(to)} {...props} />;
}
