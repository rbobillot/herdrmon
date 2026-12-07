// Files and Changes as an Emerald Bag (props.pocket "files" | "changes"), in two styles picked in
// Options → Work → Files & Changes:
//   "bag-list"  the list is a Bag pocket (item icons, ▶ cursor, quantities); the diff, file preview
//               and commit box keep the look of Herdr's own panels
//   "bag"       the whole panel is a Bag screen: the Bag sprite and pocket name, the item list, and
//               the details in a text window below
// "classic" never reaches this role: the stack then shows Herdr's own `files` / `changes` mods.
//
// Adapted from Herdr's shipped `files` and `changes` mods (Copyright Herdr contributors, Apache
// License 2.0, see LICENSE-herdr-mods.txt). Kept: repository status scans (and their shared
// cache), folder watching, lazy folder listing, bounded previews, the diff model and the commit
// flow. Changed: everything they render, plus fixture data for demo and check runs.
import { div, image, svg } from "gpui-kit";
import { Editor, EditorState, Input, InputState, Scrollbar, h_flex, v_flex, v_virtual_list } from "gpui-base";
import { checking, exec, focused, panes, readTextFile, run, settings, shared, spaces, theme, watchFolder, window } from "herdr";
import { P, copyText, frame, frameT, panelFull, pixelFont, pxSz, txt, uiFont, uiSz, upper } from "./kit.js";
import { PANEL_STYLE_KEY, readPanelStyle } from "./panels.js";
import { fileBadge, fileItem } from "./file-icons.js";

// ---- shared with Herdr's panels -----------------------------------------------------------------

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [k, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(k);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async (cx) => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}
const key = () => JSON.stringify(location());
const under = (root, path) => `${root.endsWith("/") ? root : root + "/"}${path}`;
// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie).
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const PER_FOLDER = 500, TOTAL = 5000;
const countLines = (text) => text ? text.split("\n").length - Number(text.endsWith("\n")) : 0;
const wideGlyph = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}ᄀ-ᅟ⺀-꓏가-힣︐-︙︰-﹯！-｠￠-￦]/gu;

function displayColumns(text) {
  let columns = text.length;
  for (const glyph of text.match(wideGlyph) ?? []) if (glyph.length === 1) columns++;
  return columns;
}

const rowHeight = (size) => Math.ceil(size * 1.8), charWidth = (size) => size * 0.64;
const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));

function diffRows(lines) {
  let old = 0, next = 0;
  return lines.map((line) => {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) { old = +match[1]; next = +match[2]; return { kind: "@", text: line }; }
    const kind = line[0];
    if (kind === "-") return { kind, number: old++, text: untab(line.slice(1)) || " " };
    if (kind === "+") return { kind, number: next++, text: untab(line.slice(1)) || " " };
    if (kind === " ") { old++; return { kind, number: next++, text: untab(line.slice(1)) || " " }; }
    return { kind: "", text: line };
  });
}

async function directory(path, on) {
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  const r = await exec("sh", ["-c", script, "files", path], { on });
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

// ---- what the Bag shows ---------------------------------------------------------------------------

// Changes: Potion (modified), Poké Ball (new), Escape Rope (deleted), Full Heal (conflict).
export const CHANGE_ITEMS = Object.freeze({ M: "potion", A: "poke_ball", D: "escape_rope", U: "full_heal" });
export const CHANGE_WORDS = Object.freeze({ M: "Modified", A: "Added", D: "Deleted", U: "Conflict" });
// The classic panels' own marks, kept on each item's corner: status letters, file / folder icons.
const MARK_COLORS = Object.freeze({ A: "#389858", D: "#c03028", U: "#c03028", M: "#d07818" });
// Gen 3's selection: a red rounded rectangle around the item.
const PICKED = "#e83828";
// The Bag sheet: frame 0 is closed, then one frame per pocket (Items … TMs & HMs …).
const BAG_FRAME = { changes: 1, files: 4 };

// Fixture shown in demo and `herdr-app check` runs: no Git, no file system.
const DEMO = {
  changes: [{ path: "src/auth/session.ts", status: "M", add: 1, del: 1 }, { path: "NOTES.md", status: "A", add: 1, del: 0, fresh: true }],
  diff: ["@@ -1 +1 @@", "-export const cookieTTL = 0;", "+export const cookieTTL = 604800;"],
  entries: [{ name: "src", dir: true }, { name: "NOTES.md", dir: false }, { name: "README.md", dir: false }],
};

// ---- pockets ------------------------------------------------------------------------------------

class Pocket {
  constructor(view, cx) {
    this.view = view;
    this.demo = view.demo;
    if (!this.demo) {
      this.refresh(cx);
      cx.timer.every(500, (cx) => this.refreshIfDue(cx));
    }
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading || this.busy) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async (cx) => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  current(context) {
    return this.context === context && key() === context.key;
  }

  sync(cx) {
    if (this.demo) return;
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
  }

  close() {
    this.context?.watch?.pending?.cancel();
  }
}

class ChangesPocket extends Pocket {
  constructor(view, cx) {
    super(view, cx);
    this.message = "";
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Commit message" });
    this.input.on("change", (_e, cx) => {
      const had = Boolean(this.message.trim());
      this.message = this.input.value();
      if (had !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    if (this.demo) {
      this.files = DEMO.changes.map((f) => ({ ...f }));
      this.root = "/demo/potion-shop";
      this.open = this.files[0].path;
      this.setLines(DEMO.diff);
    }
  }

  get files() { return this._files ?? []; }
  set files(value) { this._files = value; }

  refresh(cx, force = false) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      this.context?.watch?.pending?.cancel();
      this.context = { key: next, on, dirtyAt: 0 }; this.root = null; this.files = []; this.open = null;
      this.setLines([]); this.message = ""; this.input?.set_value(""); this.error = null; this.note = null; this.closed = false; this.limited = false;
      this.loading = false;
    }
    const context = this.context, now = Date.now();
    if (!cwd) {
      context.catchUp = false; context.dirtyAt = 0; context.pollAt = now + 10000;
      return;
    }
    if (this.loading || this.busy) return;
    if (force || (context.catchUp && !context.dirtyAt)) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting, urgent: force || visiting || context.catchUp, allowInactive: force || visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
        if (!this.current(context)) return;
        if (top.code !== 0) { this.root = null; this.files = []; this.setLines([]); this.open = null; this.error = "Not a git repository"; return; }
        const root = top.stdout.trim(), git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
        this.watch(root, context, cx);
        const scan = await repoStatus(root, on, request, cx, () => this.context === context);
        if (!scan || !this.current(context)) return;
        const { status, started, pollAt, watchAt } = scan;
        context.lastStatus = started; context.pollAt = pollAt; context.watchAt = watchAt;
        if (context.dirtyAt <= started) context.dirtyAt = 0;
        if (scan.error) throw scan.error;
        if (status.code !== 0) throw new Error(status.stderr);
        if (request.urgent && request.after > started) context.catchUp = true;
        const entries = status.stdout.split("\0").filter(Boolean), shown = entries.slice(0, 1000);
        const tracked = shown.some((entry) => !entry.startsWith("??"));
        const hasHead = tracked && (await git(["rev-parse", "--verify", "HEAD"])).code === 0;
        const stats = {};
        const results = !tracked ? [] : hasHead ? [await git(["diff", "HEAD", "--numstat", "-z", "--no-renames"])]
          : [await git(["diff", "--cached", "--numstat", "-z", "--no-renames"]), await git(["diff", "--numstat", "-z", "--no-renames"])];
        for (const result of results) {
          if (result.code !== 0) throw new Error(result.stderr);
          for (const entry of result.stdout.split("\0")) {
            const [a, d, ...parts] = entry.split("\t");
            if (!parts.length) continue;
            const path = parts.join("\t"), old = stats[path] ?? { add: 0, del: 0 };
            stats[path] = { add: old.add + (Number(a) || 0), del: old.del + (Number(d) || 0), binary: a === "-" };
          }
        }
        const files = shown.map((entry) => {
          const xy = entry.slice(0, 2), path = entry.slice(3), fresh = xy === "??";
          const conflict = xy.includes("U") || xy === "AA" || xy === "DD";
          const s = conflict ? "U" : xy.includes("D") ? "D" : fresh || xy.includes("A") ? "A" : "M";
          return { path, status: s, fresh, ...(stats[path] ?? { add: 0, del: 0 }) };
        });
        if (!this.current(context)) return;
        this.root = root; this.on = on; this.hasHead = hasHead; this.files = files; this.limited = entries.length > 1000; this.error = null;
        if (this.open && !files.some((f) => f.path === this.open)) { this.open = null; this.setLines([]); }
        if (!this.open && !this.closed && files.length) this.open = files[0].path;
        if (this.open) {
          try { await this.load(this.open, context); }
          catch { if (this.current(context)) this.setLines(["Cannot preview this diff (too large or unreadable)"]); }
        }
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  async load(path, context) {
    const file = this.files.find((f) => f.path === path), root = this.root, on = this.on;
    if (!file) return;
    let lines;
    if (file.fresh || (!this.hasHead && file.status === "A")) {
      const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
      if (text === null) lines = ["Cannot preview this file (binary, too large, or unreadable)"];
      else if (text.includes("\0")) lines = ["Binary file · no text diff"];
      else {
        file.add = countLines(text);
        lines = [`@@ -0,0 +1,${file.add} @@`, ...text.slice(0, 400000).replace(/\n$/, "").split("\n").slice(0, 1500).map((l) => `+${l}`)];
      }
    } else {
      const r = await exec("git", [...READ, "diff", ...(this.hasHead ? ["HEAD"] : []), "--no-ext-diff", "--no-textconv", "--no-color", "--", path], { cwd: root, on });
      if (r.code !== 0) throw new Error(r.stderr);
      const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
      lines = first < 0 ? [file.binary ? "Binary file changed" : "No text diff available"] : all.slice(first);
    }
    if (this.current(context) && this.open === path) this.setLines(lines.slice(0, 1500).map((line) => line.length > 4000 ? line.slice(0, 4000) + "… (line truncated)" : line));
  }

  setLines(lines) {
    this.rows = diffRows(lines);
    this.longest = Math.max(0, ...this.rows.map((row) => displayColumns(row.text)));
    this.gutterChars = Math.max(4, String(Math.max(0, ...this.rows.map((row) => row.number ?? 0))).length);
  }

  pick(path, cx) {
    this.open = this.open === path ? null : path; this.note = null;
    this.closed = !this.open;
    if (this.demo) { this.setLines(this.open === DEMO.changes[0].path ? DEMO.diff : ["@@ -0,0 +1 @@", "+Refresh keeps the session cookie."]); cx.notify(); return; }
    this.setLines([]);
    const context = this.context;
    if (this.open) cx.spawn(async (cx) => {
      try { await this.load(path, context); }
      catch (e) { if (this.current(context) && this.open === path) this.note = `Cannot preview this diff (too large or unreadable): ${e}`; }
      cx.notify();
    });
    cx.notify();
  }

  commit(cx) {
    if (this.demo || !this.message.trim() || !this.root || this.busy || this.loading || this.context?.key !== key()) return;
    const root = this.root, on = this.on, context = this.context, message = this.message.trim();
    this.busy = true; this.note = null;
    cx.spawn(async (cx) => {
      try {
        for (const args of [["add", "-A"], ["commit", "-m", message]]) {
          const r = await exec("git", args, { cwd: root, on });
          if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        }
        if (this.current(context)) { this.message = ""; this.input.set_value(""); }
      } catch (e) { if (this.current(context)) this.note = `Commit failed: ${e}`; }
      finally { this.busy = false; this.refresh(cx, true); cx.notify(); }
    });
    cx.notify();
  }

  // ---- what both styles draw

  title() { return "Changes"; }
  totals() { return { add: this.files.reduce((n, f) => n + f.add, 0), del: this.files.reduce((n, f) => n + f.del, 0) }; }

  items(cx) {
    return this.files.map((f) => {
      const parts = f.path.split("/"), name = parts.pop();
      return {
        id: f.path, icon: CHANGE_ITEMS[f.status], badge: { letter: f.status }, name, dir: parts.length ? parts.join("/") + "/" : "",
        qty: [f.add > 0 && `+${f.add}`, f.del > 0 && `−${f.del}`].filter(Boolean).join(" "),
        picked: this.open === f.path, onClick: (_e, cx) => this.pick(f.path, cx),
      };
    });
  }

  empty() { return this.error || (this.loading ? "Loading changes…" : this.root ? "No uncommitted changes" : "No folder"); }

  selected() {
    const f = this.files.find((x) => x.path === this.open);
    return f ? { icon: CHANGE_ITEMS[f.status], badge: { letter: f.status }, name: f.path, about: `${CHANGE_WORDS[f.status]}${f.add || f.del ? ` · +${f.add} −${f.del}` : ""}` } : null;
  }

  gutter(size) { return Math.ceil(this.gutterChars * charWidth(size)) + 2; }

  // Herdr's diff and commit box, unchanged in look (Bag list), or recoloured for the Bag screen.
  diffRow({ kind, number, text }, c, size) {
    const height = rowHeight(size);
    if (kind === "@") return div().w_full().px(12).h(height).flex_none().truncate().bg(c.hunk).text_color(c.dim).child(text);
    return h_flex().w_full().h(height).flex_none().gap(10).when(kind === "+", (e) => e.bg(c.add)).when(kind === "-", (e) => e.bg(c.del))
      .child(div().w(this.gutter(size)).flex_none().text_right().text_color(c.dim).child(number === undefined ? "" : String(number)))
      .child(div().flex_1().min_w(0).truncate().child(text));
  }

  details(c, bag) {
    const size = settings()?.font_size ?? 12, rows = this.rows ?? [];
    return div().flex_1().min_h(0).relative().font_family(settings()?.font_family ?? "JetBrains Mono").text_size(size).text_color(c.fg)
      .child(div().id(`bag-diff-x-${bag}`).size_full().overflow_x_scrollbar()
        .child(div().w_full().min_w(Math.max(300, (this.longest ?? 0) * charWidth(size) + this.gutter(size) + 20)).h_full()
          .child(v_virtual_list(`bag-diff-${bag}`, rows.length, rowHeight(size), (i) => String(i),
            (range) => rows.slice(range.start, range.end).map((row) => this.diffRow(row, c, size))).size_full())))
      .child(Scrollbar.vertical(`bag-diff-${bag}`).viewport_from_layout().absolute().inset_0())
      .when(!this.open && this.files.length > 0, (e) => e.child(div().absolute().top(6).px(12).text_size(11).text_color(c.dim).child("Select a file to view its changes")));
  }

  footer(c, bag) {
    const enabled = Boolean(this.message.trim() && this.root && !this.busy && !this.loading && !this.demo);
    const label = this.busy ? "Committing…" : "Commit";
    return v_flex().flex_none()
      .when(Boolean(this.note), (e) => e.child(div().px(10).pb(6).child(copyText(`bag-note-${bag}`, this.note, { size: 11, color: c.bad }))))
      .child(h_flex().p(bag ? 6 : 10).gap(8).when(!bag, (e) => e.border_t(1).border_color(c.border))
        .child(div().id(`bag-commit-message-${bag}`).flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(bag ? 3 : 8)
          .when(bag, (e) => e.bg(P.paper)).border_1().border_color(this.typing ? c.accent : c.border).cursor_text()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(Input.new(this.input).h_full().text_size(12).text_color(bag ? P.ink : c.fg)))
        .child(div().id(`bag-commit-${bag}`).h(32).px(14).flex().items_center().rounded(bag ? 3 : 8)
          .bg(enabled ? c.solid : c.raised).text_color(enabled ? c.solidFg : c.dim).text_size(12)
          .when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx))
          .child(bag ? txt(upper(label), { size: 12, color: enabled ? P.paper : P.creamLo, shadow: null }) : label)));
  }
}

class FilesPocket extends Pocket {
  constructor(view, cx) {
    super(view, cx);
    this.saved = new Map();
    if (this.demo) {
      this.root = "/demo/potion-shop";
      this.entries = new Map([["", DEMO.entries]]); this.folders = new Set(); this.marks = { "/demo/potion-shop/NOTES.md": "A" };
    }
  }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, { folders: this.folders, file: this.file });
        this.context.watch?.pending?.cancel();
      }
      const saved = this.saved?.get(next);
      this.context = { key: next, cwd, on, dirtyAt: 0 }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Set(); this.marks = {}; this.show(null); this.error = null; this.limited = false;
      this.loading = false;
      if (saved?.file) this.show(saved.file, cx);
    }
    const context = this.context, now = Date.now();
    if (!cwd) {
      context.catchUp = false; context.dirtyAt = 0; context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting, urgent: visiting || context.catchUp, allowInactive: visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    cx.spawn(async (cx) => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt;
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        if (!this.current(context)) return;
        const marks = {};
        let covered = dirtyAtListing;
        if (top?.code === 0) {
          const root = top.stdout.trim();
          const scan = await repoStatus(root, on, request, cx, () => this.context === context);
          if (!scan || !this.current(context)) return;
          const { status, started, pollAt, watchAt } = scan;
          context.lastStatus = started; context.pollAt = pollAt; context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[under(root, entry.slice(3))] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        } else {
          context.watchAt = Date.now();
        }
        if (!this.current(context)) return;
        if (context.dirtyAt <= covered) context.dirtyAt = 0;
        this.marks = marks; this.error = null;
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? under(root, path) : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  toggle(path, cx) {
    this.cursor = path;
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (this.demo) this.entries.set(path, [{ name: "auth", dir: true }]);
      else if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async (cx) => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  show(path, cx) {
    this.code?.release(); this.code = null; this.file = path; this.fileError = null;
    if (path) this.cursor = path;
    if (!path || !cx) return;
    if (this.demo) { this.fileError = "Preview shows here."; cx.notify(); return; }
    const context = this.context, root = this.root, on = this.on;
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(under(root, path), { on });
        if (this.file !== path || !this.current(context)) return;
        if (text === null) { this.fileError = "This file is no longer available"; return; }
        if (text.includes("\0")) { this.fileError = "Binary file · no text preview"; return; }
        const t = theme(), ext = path.includes(".") ? path.split(".").pop() : "txt";
        this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: true,
          value: text.length > 400000 ? text.slice(0, 400000) + "\n… (file truncated)" : text,
          syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
      } catch { if (this.file === path && this.current(context)) this.fileError = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { cx.notify(); }
    });
  }

  close() {
    super.close();
    this.code?.release();
  }

  title() { return "Files"; }

  items() {
    const out = [];
    const walk = (prefix, depth) => {
      if (out.length >= TOTAL || depth > 40) return;
      for (const entry of this.entries.get(prefix) ?? []) {
        if (out.length >= TOTAL) break;
        const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path);
        const mark = this.marks[under(this.root ?? "", path)];
        const count = entry.dir && open ? (this.entries.get(path)?.length ?? 0) : null;
        out.push({
          id: path, depth, icon: fileItem(entry.name, entry.dir), badge: fileBadge(entry.name, entry.dir),
          name: entry.name, folder: entry.dir, open,
          qty: entry.dir ? (count == null ? "" : `×${count}`) : (mark ?? ""), mark,
          picked: this.cursor === path,
          onClick: (_e, cx) => entry.dir ? this.toggle(path, cx) : this.show(path, cx),
        });
        if (entry.dir && open) walk(path, depth + 1);
      }
    };
    walk("", 0);
    return out;
  }

  empty() { return this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"); }

  selected() {
    if (!this.file) return null;
    const name = this.file.split("/").pop();
    return { icon: fileItem(name, false), badge: fileBadge(name, false), name: this.file, about: this.marks[under(this.root ?? "", this.file)] ? "Changed since the last commit" : "" };
  }

  details(c) {
    const font = this.code ? settings() : null;
    return this.code
      ? Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0)
      : div().flex_1().p(12).text_color(c.dim).child(this.file ? (this.fileError || "Loading file…") : "Pick a file to preview it.");
  }
}

// ---- the role -----------------------------------------------------------------------------------

export default class Bag {
  init(pr, X, cx) {
    this.X = X;
    this.demo = !!pr.demo || checking();
    this.pocketKey = pr.pocket === "files" ? "files" : "changes";
    // `herdr-app check` renders every role in one QuickJS budget: a compact fixture, no inputs.
    if (checking()) return;
    this.pocket = this.pocketKey === "files" ? new FilesPocket(this, cx) : new ChangesPocket(this, cx);
  }

  close() { this.pocket?.close(); }

  icon(key, size) {
    const file = this.X.art?.items?.[key];
    return file ? image(`${this.X.dir}/${file}`).w(size).h(size).flex_none() : div().w(size).h(size).flex_none();
  }

  // The item icon with a mark on its bottom-right corner: the change's status letter, the file
  // type's logo on its brand colour, or the classic file / folder icon.
  itemIcon(key, size, badge) {
    const b = Math.round(size * 0.5);
    const mark = badge?.brand
      ? div().size_full().flex().items_center().justify_center().rounded(3).bg(badge.hex).border(1).border_color(P.line)
        .child(svg(`mods/herdrmon/icons/brands/${badge.brand}.svg`).size(b - 4).text_color(badge.ink))
      : badge?.letter
      ? div().size_full().flex().items_center().justify_center().rounded(3).bg(MARK_COLORS[badge.letter] ?? P.ink)
        .font_family(uiFont()).text_size(Math.round(b * 0.7)).text_color(P.paper).child(badge.letter)
      : badge?.glyph
        ? div().size_full().flex().items_center().justify_center().rounded(3).bg(P.paper).border(1).border_color(P.creamLo)
          .child(svg(`mods/herdrmon/icons/${badge.glyph}.svg`).size(b - 4).text_color(P.ink))
        : null;
    return div().relative().w(size).h(size).flex_none().child(this.icon(key, size))
      .when(!!mark, (e) => e.child(div().absolute().right(-3).bottom(-3).w(b).h(b).child(mark)));
  }

  bagSprite(size) {
    const bag = this.X.art?.bag;
    if (!bag) return div().w(size).h(size).flex_none();
    return div().w(size).h(size).flex_none().relative().overflow_hidden()
      .child(image(`${this.X.dir}/${bag.file}`).absolute().left(0).top(-BAG_FRAME[this.pocketKey] * size).w(size).h(size * bag.frames));
  }

  // ⤢ / ⤡: the panel takes the terminals' and the overworld's room, and gives it back.
  fullButton(color, hover) {
    const full = !this.demo && panelFull();
    return div().id(`bag-${this.pocketKey}-full`).flex_none().w(24).h(24).flex().items_center().justify_center().rounded(4)
      .cursor_pointer().hover((s) => s.bg(hover)).on_click(() => { if (!this.demo) run("herdrmon.panel_full", {}); })
      .tooltip(full ? "Restore panes (⌃⇧↵)" : "Fullscreen (⌃⇧↵)")
      .font_family(uiFont()).text_size(uiSz(15)).text_color(color).child(full ? "⤡" : "⤢");
  }

  // Switching pockets is the same as pressing the other panel's shortcut.
  otherPocket() {
    if (!this.demo) run(this.pocketKey === "files" ? "herdrmon.changes" : "herdrmon.files", {});
  }

  // One Bag pocket row: ▶ cursor, item icon, name, quantity.
  bagRow(item) {
    const ui = uiFont();
    return h_flex().id(`bag-${this.pocketKey}-${item.id}`).h(32).flex_none().ml((item.depth ?? 0) * 14).pl(6).pr(8).gap(6).items_center()
      .rounded(6).border(2).border_color(item.picked ? PICKED : P.cream).cursor_pointer().hover((s) => s.bg("#00000010"))
      .on_click(item.onClick)
      .when(!!item.folder, (e) => e.child(div().w(12).flex_none().font_family(ui).text_size(uiSz(13)).text_color(P.creamLo).child(item.open ? "▾" : "▸")))
      .child(this.itemIcon(item.icon, 24, item.badge))
      // Names keep their case (the pixel font has capitals only); the Bag look comes from the rest.
      .child(h_flex().flex_1().min_w(0).font_family(ui).text_size(uiSz(12.5)).text_color(P.ink)
        .when(!!item.dir, (e) => e.child(div().flex_shrink_1().min_w(0).truncate().text_color(P.creamLo).child(item.dir)))
        .child(div().min_w(0).truncate().child(item.name)))
      .when(!!item.qty, (e) => e.child(div().flex_none().font_family(ui).text_size(uiSz(11.5))
        .text_color(item.mark === "A" || /^\+/.test(item.qty) ? "#389858" : item.mark === "D" || item.mark === "U" ? "#c03028" : P.ink)
        .child(item.qty)));
  }

  bagList(items) {
    return div().id(`bag-list-${this.pocketKey}`).flex_1().min_h(0).overflow_y_scroll().p(4).bg(P.cream)
      .children(items.map((item) => this.bagRow(item)))
      .when(!items.length, (e) => e.child(div().p(8).font_family(pixelFont()).text_size(pxSz(12)).text_color(P.creamLo).child(this.pocket.empty())));
  }

  render(cx) {
    if (checking()) {
      return div().id("hm-bag").size_full().bg(P.cream).child(div().id("hm-check-bag-item").child("CHANGES POCKET · session.ts +1 −1"));
    }
    this.pocket.sync(cx);
    const style = readPanelStyle(this.demo ? "bag" : shared(PANEL_STYLE_KEY));
    return style === "bag-list" ? this.renderList(cx) : this.renderBag(cx);
  }

  // Bag list: Herdr's header and details around a Bag pocket.
  renderList(cx) {
    const t = theme(), p = this.pocket, changes = this.pocketKey === "changes";
    const c = { fg: t.foreground, dim: t.dim, hunk: t.raised, add: t.ansi2 + "18", del: t.ansi1 + "18", bad: t.ansi1, border: t.border,
      accent: t.accent, solid: t.solid, solidFg: t.solid_foreground, raised: t.raised };
    const items = p.items(cx), { add, del } = changes ? p.totals() : {};
    return v_flex().id(`bag-${this.pocketKey}`).size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .rounded(10).bg(t.background).border_1().border_color(t.border)
      .when(changes, (e) => e.track_focus(p.handle).on_key_down((ev, cx) => {
        if (ev.key === "escape" && p.typing) { p.typing = false; p.handle.focus(); cx.stop_propagation(); cx.notify(); }
      }))
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .when(!changes && !!p.file, (e) => e.child(div().id("bag-files-back").w(20).cursor_pointer().text_color(t.muted)
          .on_click((_e, cx) => { p.show(null); cx.notify(); }).child("←")))
        .child(div().font_semibold().child(p.title()))
        .when(changes, (e) => e.child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${p.files.length} files`))
          .child(div().flex_1()).child(div().text_size(11).text_color(t.ansi2).child(`+${add}`)).child(div().text_size(11).text_color(t.ansi1).child(`−${del}`)))
        .when(!changes, (e) => e.child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim).child(p.file ?? p.root?.split(/[\\/]/).pop() ?? "")))
        .child(this.fullButton(t.muted, t.hover)))
      .when(changes, (e) => e
        .child(div().flex_none().h(Math.min(Math.max(44, items.length * 30 + 12), 260)).flex().flex_col().border_b(1).border_color(t.border).child(this.bagList(items)))
        .child(p.details(c, "list"))
        .child(p.footer(c, false)))
      .when(!changes, (e) => e.child(p.file ? p.details(c) : this.bagList(items)));
  }

  // Bag screen: the Bag and its pocket name, the pocket's items, the details in a text window.
  renderBag(cx) {
    const X = this.X, n = X.frameN(), p = this.pocket, changes = this.pocketKey === "changes";
    const c = { fg: P.ink, dim: "#888878", hunk: "#e8e0b0", add: "#58d08033", del: "#f8583833", bad: P.blocked, border: P.creamLo,
      accent: P.pick, solid: P.versionLo, solidFg: P.paper, raised: P.shade };
    const items = p.items(cx), picked = p.selected();
    const arrow = (id, label) => div().id(id).px(4).cursor_pointer().on_click(() => this.otherPocket()).child(txt(label, { size: 12, color: P.paper, shadow: P.line }));
    // Compact like the game's top strip: the Bag, its pocket plate, and the pocket's tally.
    const head = h_flex().flex_none().gap(8).px(8).py(4).items_center().bg(P.versionLo).border_b(2).border_color(P.line)
      .child(this.bagSprite(48))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(h_flex().flex_none().items_center().gap(2).px(4).py(1).rounded(3).bg(P.seaLo).border(1).border_color(P.line)
          .child(arrow(`bag-${this.pocketKey}-prev`, "◀"))
          .child(div().flex_1().flex().justify_center().child(txt(upper(p.title()), { size: 12, color: P.paper, shadow: P.line })))
          .child(arrow(`bag-${this.pocketKey}-next`, "▶")))
        .child(div().font_family(uiFont()).text_size(uiSz(11)).text_color("#d4e8fc").truncate()
          .child(changes ? `${p.files.length} item${p.files.length === 1 ? "" : "s"} · +${p.totals().add} −${p.totals().del}`
            : (p.root?.split(/[\\/]/).pop() ?? "No folder"))))
      .when(!changes && !!p.file, (e) => e.child(div().id("bag-files-back").flex_none().cursor_pointer()
        .on_click((_e, cx) => { p.show(null); cx.notify(); })
        .child(txt("◀ BACK", { size: 11, color: P.gold, shadow: P.line }))))
      .child(this.fullButton(P.paper, P.seaLo));
    const about = picked ? h_flex().flex_none().gap(8).items_center().pb(4)
      .child(this.itemIcon(picked.icon, 32, picked.badge))
      .child(v_flex().min_w(0).flex_1()
        .child(copyText(`bag-picked-${this.pocketKey}`, picked.name, { size: 12.5, color: P.ink }))
        .when(!!picked.about, (e) => e.child(txt(upper(picked.about), { size: 11, color: P.creamLo, shadow: null }))))
      : null;
    // A text window that fills its space (the kit's textWindow sizes to its content).
    const framed = (body) => div().relative().flex_1().min_h(0).p(frameT() + 4).children(frame(X, n))
      .child(v_flex().relative().size_full().min_h(0).child(body));
    return v_flex().id(`bag-${this.pocketKey}`).size_full().min_h(0).overflow_hidden().bg(P.cream).border(2).border_color(P.line)
      .when(changes, (e) => e.track_focus(p.handle).on_key_down((ev, cx) => {
        if (ev.key === "escape" && p.typing) { p.typing = false; p.handle.focus(); cx.stop_propagation(); cx.notify(); }
      }))
      .child(head)
      .when(changes, (e) => e
        .child(div().flex_none().h(Math.min(Math.max(44, items.length * 30 + 12), 160)).flex().flex_col().border_b(2).border_color(P.line).child(this.bagList(items)))
        .child(div().flex_1().min_h(0).p(4).flex().flex_col()
          .child(framed(v_flex().size_full().min_h(0).when(!!about, (b) => b.child(about)).child(p.details(c, "bag")))))
        .child(p.footer(c, true)))
      .when(!changes, (e) => e.child(p.file
        ? div().flex_1().min_h(0).p(4).flex().flex_col().child(framed(v_flex().size_full().min_h(0).when(!!about, (b) => b.child(about)).child(p.details(c))))
        : this.bagList(items)));
  }
}
