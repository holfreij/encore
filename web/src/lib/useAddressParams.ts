import { useCallback, useMemo } from "react";
import { useSearch } from "wouter";
import { navigate, usePathname } from "wouter/use-browser-location";
import { addressWith, type QueryEdit } from "../app/paths";

/**
 * The query of the address, and a way to edit it in place. For pages with a free-text name in their path: the setter
 * of wouter's `useSearchParams` writes the decoded path back, which turns the "%25" of "50% off" into a bare "%" and
 * loses the page. Make all changes of one event in one edit: a second one would start from the old address.
 */
export function useAddressParams(): [URLSearchParams, (edit: QueryEdit) => void] {
  const pathname = usePathname();
  const search = useSearch();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const change = useCallback((edit: QueryEdit) => navigate(addressWith({ pathname, search }, edit), { replace: true }), [pathname, search]);
  return [params, change];
}
