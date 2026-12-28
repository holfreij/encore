import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { request } from "../../api/client";
import { useSpoken, type SpokenKind } from "../../api/queries";
import { genresOf, NO_GENRE } from "../../lib/spoken";
import { showToast } from "../../lib/toast";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Field, Input } from "../../ui/Field";
import { describeError } from "../../ui/States";
import { SPOKEN_COPY } from "../Podcasts";

/** The genre of a show or book, and the way to change it. */
export function GenreButton({ kind, show, genre }: { kind: SpokenKind; show: string; genre: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)} aria-label={genre ? `Genre: ${genre}. Change` : undefined}>
        {genre ?? "Set genre"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title="Genre" description={show} width={440}>
        {open && <GenreForm kind={kind} show={show} genre={genre} onDone={() => setOpen(false)} />}
      </Dialog>
    </>
  );
}

function GenreForm({ kind, show, genre, onDone }: { kind: SpokenKind; show: string; genre: string | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const known = genresOf(useSpoken(kind, {}).data?.shows ?? []).filter((g) => g.genre !== NO_GENRE);
  const [text, setText] = useState(genre ?? "");
  const [busy, setBusy] = useState<"save" | "lookup" | null>(null);
  const list = useId();
  const target = { kind: kind === "podcasts" ? "episode" : "audiobook", show };
  const run = async (what: "save" | "lookup", work: () => Promise<void>) => {
    setBusy(what);
    try {
      await work();
    } catch (error) {
      showToast(describeError(error), "problem");
    } finally {
      setBusy(null);
    }
  };
  const save = () =>
    run("save", async () => {
      await request("/api/shows/genre", { method: "PUT", json: { ...target, genre: text.trim() || null } });
      await queryClient.invalidateQueries();
      onDone();
    });
  const lookUp = () =>
    run("lookup", async () => {
      const found = await request<{ genre: string | null }>("/api/shows/genre/lookup", { method: "POST", json: target });
      if (found.genre) setText(found.genre);
      else showToast(`Apple has no ${SPOKEN_COPY[kind].what} with this title`);
    });
  return (
    <form
      className="flex flex-col gap-4 pb-5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field label="Genre" hint="Leave it empty for no genre. Look up asks Apple's catalogue, in the US and in your home country if you set one. It sends only this title.">
        {({ invalid, ...field }) => <Input {...field} invalid={invalid} list={list} disabled={busy !== null} maxLength={60} autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />}
      </Field>
      <datalist id={list}>
        {known.map((g) => (
          <option key={g.genre} value={g.genre} />
        ))}
      </datalist>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" busy={busy === "lookup"} disabled={busy === "save"} onClick={lookUp}>
          Look up
        </Button>
        <Button type="submit" variant="primary" busy={busy === "save"} disabled={busy === "lookup"}>
          Save
        </Button>
      </div>
    </form>
  );
}
