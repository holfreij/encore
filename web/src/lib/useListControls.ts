import { useAddressParams } from "./useAddressParams";

type Options<T extends string> = readonly { value: T }[];

/**
 * A list's sort, filter, search text and genre, kept in the address so Back and a copied link keep them. The first option of
 * each is the default and stays out of the address.
 */
export function useListControls<S extends string, F extends string>(sorts: Options<S>, filters: Options<F>) {
  const [params, change] = useAddressParams();
  const pick = <T extends string>(name: string, options: Options<T>): T => (options.find((o) => o.value === params.get(name)) ?? options[0]!).value;
  const set = (patch: { sort?: S; filter?: F; q?: string; genre?: string }) =>
    change((out) => {
      const put = (name: string, value: string | undefined, fallback: string) => {
        if (value === undefined) return;
        if (value === fallback) out.delete(name);
        else out.set(name, value);
      };
      put("sort", patch.sort, sorts[0]!.value);
      put("show", patch.filter, filters[0]!.value);
      put("q", patch.q, "");
      put("genre", patch.genre, "");
    });
  return { sort: pick("sort", sorts), filter: pick("show", filters), q: params.get("q") ?? "", genre: params.get("genre") ?? "", set };
}
