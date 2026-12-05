// Progress reporting shared by the installer and the tools it runs (build-art, music-index).
//
// Text mode prints one line per update ("[2/4] Baking art: towns 7/12"), so both a person and an
// agent tailing the output can follow it. JSON mode (`install.mjs --progress-json`, or
// HERDRMON_PROGRESS=json in a child tool) prints one JSON object per line instead:
//
//   {"event":"phase","phase":"art","index":2,"total":4,"label":"Baking art"}
//   {"event":"step","phase":"art","label":"towns","done":7,"of":12}
//   {"event":"done","phase":"install","ok":true}
//
// The installer passes its phase position to children through HERDRMON_PROGRESS_PHASE
// ("art:2:4:Baking art") so their steps carry the installer's numbering.
export const PROGRESS_ENV = "HERDRMON_PROGRESS";
export const PHASE_ENV = "HERDRMON_PROGRESS_PHASE";

export function parsePhaseEnv(value) {
  const m = /^([a-z-]+):(\d+):(\d+):(.*)$/.exec(String(value ?? ""));
  return m ? { phase: m[1], index: +m[2], total: +m[3], label: m[4] } : null;
}

export function formatPhase({ index, total, label }) {
  return `[${index}/${total}] ${label}`;
}

export function formatStep(current, { label, done, of }) {
  const head = current ? `[${current.index}/${current.total}] ${current.label}: ` : "";
  const count = done == null ? "" : of ? ` ${done}/${of}` : ` ${done}`;
  return `${head}${label}${count}`;
}

export function createProgress({ json = false, env = process.env, write = (line) => process.stdout.write(`${line}\n`) } = {}) {
  const useJson = json || env[PROGRESS_ENV] === "json";
  let current = parsePhaseEnv(env[PHASE_ENV]);
  const emit = (obj, text) => write(useJson ? JSON.stringify(obj) : text);
  return {
    json: useJson,
    /** Start installer phase `index` of `total`. */
    phase(phase, index, total, label) {
      current = { phase, index, total, label };
      emit({ event: "phase", phase, index, total, label }, formatPhase(current));
    },
    /** Report progress inside the current phase; `of` is optional. */
    step(label, done, of) {
      emit({ event: "step", phase: current?.phase ?? null, label, done: done ?? null, of: of ?? null }, formatStep(current, { label, done, of }));
    },
    /** Free-form message, kept as plain text in text mode. */
    info(message) {
      emit({ event: "info", phase: current?.phase ?? null, message }, message);
    },
    done(ok = true, message = "") {
      emit({ event: "done", phase: "install", ok, ...(message ? { message } : {}) }, message || (ok ? "Done." : "Failed."));
    },
    /** Environment for a child tool, so it reports inside the current phase in the same mode. */
    childEnv(base = process.env) {
      return {
        ...base,
        ...(useJson ? { [PROGRESS_ENV]: "json" } : {}),
        ...(current ? { [PHASE_ENV]: `${current.phase}:${current.index}:${current.total}:${current.label}` } : {}),
      };
    },
  };
}

/** Whether to report item `done` of `of`: every `every` items, plus the first and last. */
export function shouldReport(done, of, every) {
  return done === 1 || done === of || done % every === 0;
}
