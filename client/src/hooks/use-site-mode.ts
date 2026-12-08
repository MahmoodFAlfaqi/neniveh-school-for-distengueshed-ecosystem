import { useQuery } from "@tanstack/react-query";

export type SiteMode = "complaints" | "open";

/** "complaints" while the site waits for the principal's approval: visitors + complaint form only */
export function useSiteMode() {
  const { data, isLoading } = useQuery<{ mode: SiteMode }>({
    queryKey: ["/api/site"],
    staleTime: 60_000,
  });
  return { mode: data?.mode ?? "complaints", isLoading };
}
