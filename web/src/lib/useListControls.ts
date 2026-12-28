import { useSearchParams } from "wouter";

type Options<T extends string> = readonly { value: T }[];

/**
 * A list's sort, filter and search text, kept in the address so Back and a copied link keep them. The first option of
 * each is the default and stays out of the address. `set` takes everything that changes at once: two calls in one
 * event would both start from the old address, and the second would undo the first.
 */
export function useListControls<S extends string, F extends string>(sorts: Options<S>, filters: Options<F>) {
  const [params, setParams] = useSearchParams();
  const pick = <T extends string>(name: string, options: Options<T>): T => (options.find((o) => o.value === params.get(name)) ?? options[0]!).value;
  const set = (patch: { sort?: S; filter?: F; q?: string }) =>
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        const put = (name: string, value: string | undefined, fallback: string) => {
          if (value === undefined) return;
          if (value === fallback) out.delete(name);
          else out.set(name, value);
        };
        put("sort", patch.sort, sorts[0]!.value);
        put("show", patch.filter, filters[0]!.value);
        put("q", patch.q?.trim(), "");
        return out;
      },
      { replace: true },
    );
  return { sort: pick("sort", sorts), filter: pick("show", filters), q: params.get("q") ?? "", set };
}
