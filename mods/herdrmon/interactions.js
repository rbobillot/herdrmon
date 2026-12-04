// Pure cast identity, interaction graph and draw relationships. The clock comes from the caller.
export const TALK_TTL_MS = 30_000;
export const INTERACTION_CUE_MS = 1_200;
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const ordered = (a, b) => cmp(a, b) <= 0 ? [a, b] : [b, a];
const labelsOf = (person) => person?.labels ?? {};

// Keep this standalone parser identical to the copy in tools/subagents-hook.mjs.
export function parseHcSendTargets(command, self = "") {
  const targets = new Set();
  function segments(text) {
    const result = [];
    let words = [], value = "", started = false, quote = "", dynamic = false, quoted = false;
    const push = () => {
      if (started) words.push({ value, dynamic });
      value = ""; started = dynamic = quoted = false;
    };
    const split = () => { push(); if (words.length) result.push(words); words = []; };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i], next = text[i + 1];
      if (ch === quote) { quote = ""; continue; }
      if (!quote && (ch === "'" || ch === '"')) { quote = ch; started = quoted = true; continue; }
      if (quote !== "'" && ch === "\\"
        && (!quote || next === "$" || next === "`" || next === '"' || next === "\\" || next === "\n")) {
        if (next === undefined) return result;
        if (next !== "\n") { value += next; started = quoted = true; }
        i++;
        continue;
      }
      // Do not mistake substitutions or here-doc text for commands. This is a literal parser.
      if (quote !== "'" && (ch === "`" || (ch === "$" && next === "("))) return result;
      if (!quote && ((ch === "<" && next === "<") || (/[<>]/.test(ch) && next === "("))) return result;
      if (!quote && ch === "#" && !started) {
        split();
        const end = text.indexOf("\n", i);
        if (end < 0) break;
        i = end;
        continue;
      }
      if (!quote && (/[<>]/.test(ch) || ch === "&" && next === ">")) {
        // A literal redirection's operator and destination aren't command arguments.
        if (ch !== "&" && !quoted && /^\d+$/.test(value)) { value = ""; started = dynamic = false; }
        push(); words.push({ redirect: true });
        if (next && (/[<>&]/.test(next) || ch === ">" && next === "|")) i++;
        if (ch === "&" && text[i + 1] === ">") i++;
        continue;
      }
      if (!quote && /[;&|()\n]/.test(ch)) { split(); continue; }
      if (!quote && /\s/.test(ch)) { push(); continue; }
      if ((quote !== "'" && ch === "$") || (!quote && /[*?[\]~]/.test(ch))) dynamic = true;
      value += ch; started = true;
    }
    if (!quote) split();
    return result;
  }
  function visit(input, depth) {
    if (depth > 8) return;
    const batches = Array.isArray(input)
      ? input.every((value) => typeof value === "string") ? [input.map((value) => ({ value }))] : []
      : typeof input === "string" ? segments(input) : [];
    for (const raw of batches) {
      const batch = [];
      let malformed = false;
      for (let i = 0; i < raw.length; i++) {
        if (!raw[i].redirect) batch.push(raw[i]);
        else if (!raw[i + 1] || raw[++i].redirect) { malformed = true; break; }
      }
      if (malformed) continue;
      let start = 0;
      while (/^[A-Za-z_][A-Za-z0-9_]*=/.test(batch[start]?.value ?? "")) start++;
      const [bin, verb, ...args] = batch.slice(start);
      if (!bin || bin.dynamic) continue;
      const name = bin.value.split("/").pop();
      if (/^(?:bash|sh|zsh)$/.test(name)) {
        for (let i = 1; i < batch.length - start; i++) {
          const option = batch[start + i].value;
          if (!/^-[a-zA-Z]+$/.test(option)) break;
          if (option.includes("c")) { visit(batch[start + i + 1]?.value, depth + 1); break; }
        }
        continue;
      }
      if (name !== "hc" || verb?.value !== "send" || verb.dynamic) continue;
      const positional = [];
      let options = true, valid = true;
      for (let i = 0; i < args.length; i++) {
        const arg = args[i], word = arg.value;
        if (options && word === "--") { options = false; continue; }
        if (options && (word === "-h" || word === "--help")) { valid = false; break; }
        if (options && ["--wait", "--force", "--json"].includes(word)) continue;
        if (options && /^--(?:timeout|if)=.+/.test(word)) continue;
        if (options && (word === "--timeout" || word === "--if")) {
          if (!args[++i]?.value || args[i].value.startsWith("-")) { valid = false; break; }
          continue;
        }
        if (options && word.startsWith("-")) { valid = false; break; }
        positional.push(arg);
      }
      const [target, text] = positional;
      const to = target?.value;
      if (valid && positional.length === 2 && !target.dynamic && text.value.trim()
        && to.trim() === to && to && to !== self && to !== "." && to !== ".."
        && !/[\u0000-\u001f\u007f]/.test(to)) targets.add(to);
    }
  }
  visit(command, 0);
  return [...targets];
}

export function parseTalkRecord(record, now) {
  if (record?.kind !== "talk" || record.version !== 1 || !Number.isSafeInteger(record.at)
    || !Number.isFinite(now) || record.at < 0 || now - record.at < 0 || now - record.at >= TALK_TTL_MS) return null;
  const endpoint = (s) => typeof s === "string" && s.length > 0 && s.length <= 256
    && s === s.trim() && s !== "." && s !== ".." && !/[\u0000-\u001f\u007f]/.test(s);
  const { from, to, at } = record;
  return endpoint(from) && endpoint(to) && from !== to ? { kind: "talk", version: 1, from, to, at } : null;
}

export function resolveTalkRecords(records, terms, panes, now) {
  const addresses = new Set(), names = new Map(), paneIds = new Map();
  const add = (map, key, address) => {
    if (typeof key !== "string" || !key) return;
    map.set(key, !map.has(key) || map.get(key) === address ? address : null);
  };
  for (const t of terms) {
    if (t.state !== "live" || !t.address) continue;
    addresses.add(t.address);
    add(names, t.name, t.address);
  }
  for (const p of panes) if (addresses.has(p.terminal)) add(paneIds, p.pane, p.terminal);
  return records.flatMap((raw) => {
    const rec = parseTalkRecord(raw, now);
    if (!rec || !addresses.has(rec.from)) return [];
    const to = addresses.has(rec.to) ? rec.to : (names.get(rec.to) ?? paneIds.get(rec.to));
    return to && to !== rec.from ? [{ ...rec, to }] : [];
  });
}

export function parseInteraction(value) {
  const match = String(value ?? "").trim().toLowerCase().match(/^(propose|challenge|arbitrate):([a-z0-9._-]{1,64})$/);
  return match ? { role: match[1], group: match[2] } : null;
}

const ROLES = {
  propose: /\b(propose|proposer|proposal|designer)\b/i,
  challenge: /\b(challenge|reviewer|critic|challenger|opponent)\b/i,
  arbitrate: /\b(arbitrate|arbiter|judge|referee|tie[- ]?breaker)\b/i,
};
export function inferRole(person) {
  if (person?.status !== "working") return null;
  for (const value of [person.name, String(person.title ?? "").slice(0, 160)]) {
    const text = String(value ?? "").replaceAll("_", " ");
    const roles = Object.keys(ROLES).filter((role) => ROLES[role].test(text));
    if (roles.length) return roles.length === 1 ? roles[0] : null;
  }
  return null;
}

function actorIndex(cast) {
  const actors = new Map();
  for (const person of cast) if (person?.address) {
    actors.set(person.address, { address: person.address, rootAddress: person.address, source: "agent", person });
  }
  for (const parent of cast) for (const sub of parent?.subs ?? []) {
    if (!sub.address || sub.address === parent.address || actors.get(sub.address)?.source === "sub") continue;
    const labels = { ...labelsOf(actors.get(sub.address)?.person), ...labelsOf(sub) };
    actors.set(sub.address, { address: sub.address, rootAddress: parent.address, source: "sub",
      person: { ...sub, labels, parent: parent.address, space: parent.space } });
  }
  return actors;
}

const isDuelist = ({ role }) => role === "propose" || role === "challenge";

function declaredGroup(group, entries, actors) {
  const duelists = entries.filter(isDuelist);
  const arbitrators = entries.filter((a) => a.role === "arbitrate");
  const parent = duelists[0]?.rootAddress;
  const siblings = !!parent && duelists.every((a) => a.source === "sub" && a.rootAddress === parent);
  const mixed = duelists.some((a) => a.role === "propose") && duelists.some((a) => a.role === "challenge");
  const orchestrated = siblings && (mixed || duelists.length >= 3);
  const referee = orchestrated && !entries.some((a) => a.address === parent) && actors.has(parent)
    ? { ...actors.get(parent), role: "referee", group } : null;
  return {
    group, kind: group.startsWith("parent:") ? "subs" : "label", duelists, challengers: duelists, arbitrators, referee,
    orchestrator: orchestrated ? parent : null, mixed,
    participants: referee ? [...entries, referee] : entries,
  };
}

export function buildInteractionIndex(regionCast = [], { talk = [], now } = {}) {
  const actors = actorIndex(regionCast), declared = new Map(), edges = new Map();
  const sorted = [...actors.values()].sort((a, b) => cmp(a.address, b.address));
  for (const actor of sorted) {
    const label = parseInteraction(labelsOf(actor.person)["herdrmon.interaction"]);
    const role = label?.role ?? (actor.source === "sub" ? inferRole(actor.person) : null);
    if (!role) continue;
    const group = label?.group ?? `parent:${actor.rootAddress}`;
    if (!declared.has(group)) declared.set(group, []);
    declared.get(group).push({ ...actor, role, group });
  }
  const groups = [...declared].map(([group, entries]) => declaredGroup(group, entries, actors));
  for (const raw of talk) {
    const rec = parseTalkRecord(raw, now);
    if (!rec || !actors.has(rec.from) || !actors.has(rec.to)) continue;
    const [a, b] = ordered(rec.from, rec.to), key = JSON.stringify([a, b]);
    if (!edges.has(key) || edges.get(key).at < rec.at) edges.set(key, { a, b, at: rec.at });
  }
  return { actors, groups, talk: [...edges.values()].sort((a, b) => cmp(a.a, b.a) || cmp(a.b, b.b)) };
}

export function declaredSides(binding, focused) {
  const { duelists, arbitrators, referee, mixed } = binding;
  let left = mixed ? duelists.filter((a) => a.role === "propose")
    : duelists.filter((a) => a.rootAddress === focused.rootAddress);
  let right = duelists.filter((a) => !left.includes(a));
  if (!left.length || !right.length) {
    left = [duelists.find((a) => a.address === focused.address) ?? duelists[0]].filter(Boolean);
    right = duelists.filter((a) => !left.includes(a));
  }
  if (right.some((a) => a.address === focused.address)
    || (!left.some((a) => a.rootAddress === focused.rootAddress) && right.some((a) => a.rootAddress === focused.rootAddress))) {
    [left, right] = [right, left];
  }
  return { left, right, neutral: arbitrators, referee };
}

function declaredLinks(binding, focused) {
  const { left, right, neutral, referee } = declaredSides(binding, focused);
  if (!left.length || !right.length) {
    const actors = binding.participants;
    return actors.length === 2 ? [{ a: actors[0].address, b: actors[1].address }] : [];
  }
  const link = (a, b) => ({ a: a.address, b: b.address });
  return [
    ...Array.from({ length: Math.max(left.length, right.length) }, (_, i) =>
      link(left[Math.min(i, left.length - 1)], right[Math.min(i, right.length - 1)])),
    ...[...neutral, referee].filter(Boolean).map((a) => link(a, left[0])),
  ];
}

export function talkComponent(index, focused) {
  const adjacent = new Map();
  for (const { a, b } of index.talk) for (const [from, to] of [[a, b], [b, a]]) {
    if (!adjacent.has(from)) adjacent.set(from, []);
    adjacent.get(from).push(to);
  }
  // Focus the actual terminal first; an orchestrator may also own a participating child.
  const start = adjacent.has(focused.address) ? focused.address
    : [...adjacent.keys()].filter((a) => index.actors.get(a).rootAddress === focused.rootAddress).sort(cmp)[0];
  if (!start) return null;
  const queue = [start], colors = new Map([[start, 0]]);
  let clean = true;
  for (let i = 0; i < queue.length; i++) {
    for (const to of adjacent.get(queue[i])) {
      if (!colors.has(to)) { colors.set(to, 1 - colors.get(queue[i])); queue.push(to); }
      else if (colors.get(to) === colors.get(queue[i])) clean = false;
    }
  }
  const participants = queue.sort(cmp).map((a) => index.actors.get(a));
  const links = index.talk.filter(({ a, b }) => colors.has(a) && colors.has(b));
  const sides = clean ? { left: participants.filter((a) => colors.get(a.address) === 0),
    right: participants.filter((a) => colors.get(a.address) === 1), neutral: [], referee: null } : null;
  return { group: `talk:${participants[0].address}`, kind: "talk", participants, links, sides,
    challengers: [], arbitrators: [], focusedRoot: focused.rootAddress };
}

export function faceX(a, b, aKey, bKey) {
  return a.x !== b.x ? (a.x < b.x ? "right" : "left")
    : (a.y !== b.y ? a.y < b.y : cmp(aKey, bKey) < 0) ? "right" : "left";
}

export const SURF_RISE = 8;
export const SURF_PARTNER_SCALE = 0.75;

export function surfPartnerOffset(face, scale) {
  const dx = face === "left" ? -8 : face === "right" ? 8 : 0;
  const dy = face === "up" ? -4 : face === "down" ? 5 : 0;
  return { x: dx * scale, y: (6 + dy) * scale };
}

// Pixel bounds used by the actor renderer, links, emotes, and the sub-agent hit targets.
export function fieldSpriteBox(spot, { tile, scale, w = 32 * scale, h = 32 * scale,
  footOffset = 4, presentation = "land", face = "down", offsetX = 0, offsetY = 0 } = {}) {
  const surf = presentation === "surf";
  const left = spot.x * tile + (tile - w) / 2 + offsetX;
  const top = (spot.y + 1) * tile - h + footOffset + offsetY - (surf ? SURF_RISE * scale : 0);
  const front = surf ? surfPartnerOffset(face, scale) : { x: 0, y: 0 };
  return { left, top, w, h: h + (surf ? SURF_RISE * scale : 0),
    center: { x: left + w / 2 + front.x, y: top + h / 2 + front.y } };
}

export function interactionFacing(index, visibleAnchors, { now, planLinks, planGroup } = {}) {
  const links = new Map(), peers = new Map(), membership = new Map();
  const add = ({ a, b, at }, group) => {
    if (!visibleAnchors.has(a) || !visibleAnchors.has(b)) return;
    const key = JSON.stringify(ordered(a, b));
    if (!links.has(key) || at != null) links.set(key, { a, b, at, group });
    for (const [from, to] of [[a, b], [b, a]]) {
      if (!membership.has(from)) membership.set(from, new Set());
      membership.get(from).add(group);
      const old = peers.get(from), time = at ?? -Infinity;
      if (!old || time > old.time || (time === old.time && cmp(to, old.to) < 0)) peers.set(from, { to, time });
    }
  };
  for (const group of index.groups) {
    const focus = group.duelists[0] ?? group.participants[0];
    const groupLinks = planLinks && planGroup === group.group ? planLinks : declaredLinks(group, focus);
    for (const link of groupLinks) add(link, `${group.kind}:${group.group}`);
  }
  for (const link of index.talk) if (now >= link.at && now - link.at < TALK_TTL_MS) add(link, "talk");
  return {
    links: [...links.values()], membership, interactingVisible: new Set(peers.keys()),
    facing: new Map([...peers].map(([a, { to: b }]) => [a, faceX(visibleAnchors.get(a), visibleAnchors.get(b), a, b)])),
  };
}

/** Interior dots between final sprite centers (ends are kept clear for the sprites). */
export function linkDots(a, b, { spacing = 12, limit = 12 } = {}) {
  const distance = Math.hypot(b.x - a.x, b.y - a.y);
  const count = Math.min(limit, Math.max(0, Math.floor(distance / spacing) - 1));
  return Array.from({ length: count }, (_, i) => {
    const t = (i + 1) / (count + 1);
    return { x: Math.round(a.x + (b.x - a.x) * t), y: Math.round(a.y + (b.y - a.y) * t) };
  });
}

export { declaredLinks };
