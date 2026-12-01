// The overworld: the shown space's town, drawn from the real map.
//
//   agents     appear as Pokémon alone on walkable tiles (with sub-agents and wild encounters)
//   shells     appear as townsfolk dressed for what runs in them
//   player     one trainer (Brendan or May, and Green / Red / Blue outfit, chosen in settings).
//              Switching agents in the same town runs along walkable tiles; switching to another
//              town plays the Gen 3 Fly animation.

import { div, image } from "gpui-kit";
import { checking, focused, nextCommand, panes, playSound, run, setAgentOrder, setShared, settings, shared, spaces, window } from "herdr";
import { D, P, txt, upper, clip, hash, walker, walkerSize, icon, partnerIcon, effect, flick, koStars, renderAttack, shinySparkle, textWindow, pick, front, animOn, shouldHop } from "./kit.js";
import { pickAttack } from "./attacks.js";
import { cast, demoTown, towns, weather, levels, speciesAt, shinyOdds, START_LEVEL } from "./model.js";
import { isShiny } from "./shiny.js";
import { monLabel } from "./editions/pokedex.js";
import { gitStore } from "./git.js";

const T = 16 * D; // one map block on screen
const MSG_MS = 5000;
const FLY_SWOOP_MS = 850;
const FLY_JUMP_MS = 300;
const FLY_DEPART_MS = 500;
const FLY_TOTAL_MS = FLY_SWOOP_MS + FLY_JUMP_MS + FLY_DEPART_MS;

const keyOf = (x, y) => `${x},${y}`;
const faceToward = (ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "down" : "up";
};

function playerLook() {
  const gender = shared("herdrmon.trainerGender") === "may" ? "may" : "brendan";
  const c = shared("herdrmon.trainerColor");
  const color = c === "red" || c === "blue" ? c : "green";
  return {
    gender,
    color,
    walkKey: `${gender}_${color}`,
    runKey: `${gender}_run_${color}`,
    walkShoeKey: null,
    runShoeKey: null,
  };
}

function bfsPath(walkSet, sx, sy, gx, gy, blocked = null) {
  const start = keyOf(sx, sy), goal = keyOf(gx, gy);
  if (start === goal) return [[sx, sy]];
  if (!walkSet.has(start) || !walkSet.has(goal)) return null;
  const q = [[sx, sy]], parent = new Map([[start, null]]);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let head = 0; head < q.length && parent.size < 4096; head++) {
    const [x, y] = q[head];
    for (const [dx, dy] of dirs) {
      const nx = x + dx, ny = y + dy, k = keyOf(nx, ny);
      if (!walkSet.has(k) || parent.has(k)) continue;
      if (blocked && k !== goal && blocked.has(k)) continue;
      parent.set(k, [x, y]);
      if (k === goal) {
        const path = [[gx, gy]];
        let cur = [x, y];
        while (cur) {
          path.push(cur);
          cur = parent.get(keyOf(cur[0], cur[1]));
        }
        return path.reverse();
      }
      q.push([nx, ny]);
    }
  }
  return null;
}

const WALK_DIRS = [[-1, 0], [1, 0], [0, 1], [0, -1], [-1, 1], [1, 1], [1, -1], [-1, -1]];
const _walkCache = new WeakMap();
function getWalkSet(town) {
  let s = _walkCache.get(town);
  if (!s) {
    s = new Set(town.walk.map(([x, y]) => keyOf(x, y)));
    _walkCache.set(town, s);
  }
  return s;
}

function nearbyWalkable(walkSet, ax, ay, occupied, localUsed, maxCount) {
  if (maxCount <= 0) return [];
  const out = [], seen = new Set([keyOf(ax, ay)]);
  const q = [[ax, ay, 0]];
  for (let head = 0; head < q.length && out.length < maxCount; head++) {
    const [x, y, dist] = q[head];
    if (dist > 0) {
      const k = keyOf(x, y);
      if (!occupied.has(k) && !localUsed.has(k)) out.push([x, y]);
    }
    if (dist >= 3) continue;
    for (const [dx, dy] of WALK_DIRS) {
      const nx = x + dx, ny = y + dy, k = keyOf(nx, ny);
      if (!walkSet.has(k) || seen.has(k)) continue;
      seen.add(k);
      q.push([nx, ny, dist + 1]);
    }
  }
  return out;
}

export default class World {
  init(pr, X, cx) {
    this.X = X;
    this.demo = !!pr.demo;
    this.size = { width: 1200, height: 320 };
    this.prev = {};      // address → last status, to see tasks finish
    this.prevKind = {};  // address → last kind ("agent" | "shell"), to spot crashes
    this.msgs = [];      // { text, until }
    this.ray = null;     // Rayquaza's flight: { phase, until }
    this.wasBusy = false;
    this.visible = window()?.visible !== false;
    this.player = null;  // { spaceId, townKey, targetAddr, x, y, face, mode, path, stepMs, startedAt, tx, ty, endFace }
    this.animLoop = false;
    this.unsub = this.demo || checking() ? null : gitStore.subscribe(cx);
    if (!checking()) {
      // Messages expire on their own: redraw once a second only while one is up or due, and watch visibility.
      cx.timer.every(1000, (cx) => {
        const v = window()?.visible !== false, now = Date.now();
        if (v !== this.visible || (v && this.msgs.some((m) => m.until > now - 1000))) {
          this.visible = v;
          cx.notify();
        }
      });
      // herdrmon.rayquaza (a key, or herdr-app do): summon the flyover.
      cx.spawn(async (cx) => { for (;;) { const c = await nextCommand(); if (c === "rayquaza" && !this.ray) { this.fly(cx); cx.notify(); } } });
    }
  }

  ensureAnimTicker(cx) {
    if (this.animLoop || this.demo || checking()) return;
    this.animLoop = true;
    const step = (c) => {
      if (!this.player || this.player.mode === "idle" || !animOn("world")) {
        this.animLoop = false;
        return;
      }
      c.notify();
      c.timer.after(33, step);
    };
    cx.timer.after(33, step);
  }

  // Levels and messages from status changes. Only the overworld writes levels, so a finished task
  // counts once however many copies are shown.
  observe(list, cx) {
    const lv = { ...levels() }, now = Date.now();
    const sfxOn = !this.demo && !checking() && shared("herdrmon.sfx") === true;
    let changed = false, sfxDone = false, sfxBlocked = false;
    for (const p of list) {
      const wasKind = this.prevKind[p.address];
      this.prevKind[p.address] = p.kind;
      if (p.kind !== "agent") {
        if (wasKind === "agent" && p.kind === "shell" && p.ko) {
          sfxBlocked = true;
          this.say(`Oh no! ${upper(p.ko.displaySpecies ?? p.ko.species)} fainted!`, now);
        }
        delete this.prev[p.address];
        continue;
      }
      const was = this.prev[p.address];
      this.prev[p.address] = p.status;
      if (was == null || was === p.status) continue;
      if (was === "working" && (p.status === "done" || p.status === "idle")) {
        const before = lv[p.address] ?? START_LEVEL, after = before + 1;
        lv[p.address] = after; changed = true;
        if (p.status === "done") sfxDone = true;
        if (p.line) {
          const a = speciesAt(p.line, before), b = speciesAt(p.line, after);
          this.say(`${upper(monLabel(a))} grew to Lv. ${after}!`, now);
          if (a !== b) this.say(`What? ${upper(monLabel(a))} is evolving! … Congratulations! Your ${upper(monLabel(a))} evolved into ${upper(monLabel(b))}!`, now + MSG_MS);
        } else {
          this.say(`${upper(p.displaySpecies ?? p.species)} grew to Lv. ${after}!`, now);
        }
      }
      if (p.status === "blocked") {
        sfxBlocked = true;
        this.say(`${upper(p.displaySpecies ?? p.species)} is waiting for your command…`, now);
      }
    }
    if (changed && !this.demo) setShared("herdrmon.levels", lv);
    if (sfxOn && sfxBlocked) playSound("blocked");
    else if (sfxOn && sfxDone) playSound("done");
    // When the last agent stops working and nobody waits, Rayquaza crosses the sky.
    const w = weather(list), busy = w.working > 0;
    if (this.wasBusy && !busy && w.blocked === 0 && !this.ray) this.fly(cx);
    this.wasBusy = busy;
  }

  say(text, from) { this.msgs.push({ text, from, until: from + MSG_MS }); this.msgs = this.msgs.slice(-4); }

  fly(cx) {
    this.ray = { phase: 0 };
    cx.timer.after(150, (cx) => { this.ray = { phase: 1 }; cx.notify(); });
    cx.timer.after(7000, (cx) => { this.ray = null; cx.notify(); });
    this.say("RAYQUAZA flew across the sky. The weather cleared!", Date.now());
  }

  close() { this.unsub?.(); }

  // Spots: every Pokémon, trainer standing tile, wild encounter tile, sub-agent tile, and townsperson
  // gets a verified walkable tile from `town.walk` — never over buildings, bushes, or signs.
  place(list, town, seed = "", demo = false) {
    const [ox, oy, w, h] = town.town;
    const walkSet = getWalkSet(town);
    const inTown = demo
      ? town.walk.filter(([x, y]) => x >= ox + 2 && y >= oy + 12 && x < ox + w - 3 && y <= oy + 17)
      : town.walk.filter(([x, y]) => x >= ox + 1 && y >= oy + 2 && x < ox + w - 2 && y < oy + h - 1);
    const spots = inTown.length ? inTown : town.walk;
    const occupied = new Set();
    const entityTiles = new Set();
    const anchors = [];
    const out = {};

    const wildDirs = [
      [2, 0], [-2, 0], [1, 0], [-1, 0],
      [2, -1], [-2, -1], [2, 1], [-2, 1],
      [0, -1], [0, 1],
      [1, -1], [-1, -1], [1, 1], [-1, 1],
    ];

    const tryAgentAnchor = (s, subCount, requireSpacing, requireBothNeighbors) => {
      const [ax, ay] = s;
      if (occupied.has(keyOf(ax, ay))) return null;
      if (requireSpacing && anchors.some(([x, y]) => Math.abs(x - ax) < (demo ? 4 : 3) && Math.abs(y - ay) < (demo ? 3 : 2))) return null;
      const battleBlocked = new Set([keyOf(ax, ay)]);
      let wildSpot = null;
      for (const [dx, dy] of wildDirs) {
        const wx = ax + dx, wy = ay + dy, wk = keyOf(wx, wy);
        if (!walkSet.has(wk) || occupied.has(wk) || battleBlocked.has(wk)) continue;
        if (Math.abs(dx) === 2 && dy === 0) {
          const midK = keyOf(ax + dx / 2, ay);
          if (!walkSet.has(midK) || occupied.has(midK) || battleBlocked.has(midK)) continue;
          battleBlocked.add(midK);
        }
        wildSpot = { x: wx, y: wy };
        battleBlocked.add(wk);
        break;
      }
      if (requireBothNeighbors && !wildSpot) return null;
      const wdx = wildSpot ? Math.sign(wildSpot.x - ax) : 1;
      const h1 = wdx ? -wdx : -1, h2 = -h1;
      // When working, stay horizontal behind the Pokémon if possible, moving above only if left/right are blocked.
      const battleTrainerOrder = [
        [h1, 0], [0, -1], [h1, -1], [h2, -1],
        [h1, 1], [0, 1], [h2, 1], [h2, 0],
      ];
      let battleTrainerSpot = null;
      for (const [dx, dy] of battleTrainerOrder) {
        const tx = ax + dx, ty = ay + dy, tk = keyOf(tx, ty);
        if (walkSet.has(tk) && !occupied.has(tk) && !battleBlocked.has(tk)) {
          battleTrainerSpot = { x: tx, y: ty };
          break;
        }
      }
      // When not working, always prefer the same horizontal row (left or right), just like townsfolk.
      const idleTrainerOrder = [
        [h1, 0], [h2, 0], [0, -1], [0, 1],
        [h1, -1], [h2, -1], [h1, 1], [h2, 1],
      ];
      let trainerSpot = null;
      for (const [dx, dy] of idleTrainerOrder) {
        const tx = ax + dx, ty = ay + dy, tk = keyOf(tx, ty);
        if (walkSet.has(tk) && !occupied.has(tk) && keyOf(ax, ay) !== tk) {
          trainerSpot = { x: tx, y: ty };
          break;
        }
      }
      if (!trainerSpot) trainerSpot = battleTrainerSpot;
      if (!battleTrainerSpot) battleTrainerSpot = trainerSpot;
      if (!trainerSpot) return null;
      const localUsed = new Set(battleBlocked);
      localUsed.add(keyOf(trainerSpot.x, trainerSpot.y));
      localUsed.add(keyOf(battleTrainerSpot.x, battleTrainerSpot.y));
      const subCoords = nearbyWalkable(walkSet, ax, ay, occupied, localUsed, subCount);
      if (requireBothNeighbors && subCoords.length < subCount) return null;
      return {
        x: ax, y: ay, grass: s[2] === 1,
        trainerSpot,
        battleTrainerSpot,
        wildSpot: wildSpot ?? trainerSpot,
        subSpots: subCoords.map(([x, y]) => ({ x, y })),
      };
    };

    const trainerDirs = [[-1, 0], [1, 0], [0, 1], [0, -1]];
    const sorted = [...list].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "agent" ? -1 : 1;
      return a.address < b.address ? -1 : 1;
    });

    for (const p of sorted) {
      const start = hash(seed ? `${seed}:${p.address}` : p.address) % spots.length;
      if (p.kind === "agent") {
        const subCount = Math.min(8, p.subs?.length ?? 0);
        let chosen = null;
        for (const [reqSpace, reqAll] of [[true, true], [false, true], [true, false], [false, false]]) {
          let i = start, tries = 0;
          while (tries < spots.length) {
            chosen = tryAgentAnchor(spots[i], subCount, reqSpace, reqAll);
            if (chosen) break;
            i = (i + 37) % spots.length;
            tries++;
          }
          if (chosen) break;
        }
        if (!chosen) {
          const s = spots[start];
          chosen = { x: s[0], y: s[1], grass: s[2] === 1, trainerSpot: { x: s[0], y: s[1] }, battleTrainerSpot: { x: s[0], y: s[1] }, wildSpot: { x: s[0], y: s[1] }, subSpots: [] };
        }
        anchors.push([chosen.x, chosen.y]);
        occupied.add(keyOf(chosen.x, chosen.y));
        occupied.add(keyOf(chosen.trainerSpot.x, chosen.trainerSpot.y));
        occupied.add(keyOf(chosen.battleTrainerSpot.x, chosen.battleTrainerSpot.y));
        occupied.add(keyOf(chosen.wildSpot.x, chosen.wildSpot.y));
        entityTiles.add(keyOf(chosen.x, chosen.y));
        if (p.status === "working") entityTiles.add(keyOf(chosen.wildSpot.x, chosen.wildSpot.y));
        for (const sb of chosen.subSpots) { occupied.add(keyOf(sb.x, sb.y)); entityTiles.add(keyOf(sb.x, sb.y)); }
        out[p.address] = chosen;
      } else {
        const tryShellAnchor = (cand, requireSpacing, requireNeighbor) => {
          const [sx, sy] = cand;
          if (occupied.has(keyOf(sx, sy))) return null;
          if (requireSpacing && anchors.some(([x, y]) => Math.abs(x - sx) < (demo ? 4 : 3) && Math.abs(y - sy) < (demo ? 3 : 2))) return null;
          const localUsed = new Set([keyOf(sx, sy)]);
          let trainerSpot = null;
          for (const [dx, dy] of trainerDirs) {
            const tx = sx + dx, ty = sy + dy, tk = keyOf(tx, ty);
            if (walkSet.has(tk) && !occupied.has(tk) && !localUsed.has(tk)) {
              trainerSpot = { x: tx, y: ty };
              localUsed.add(tk);
              break;
            }
          }
          if (requireNeighbor && !trainerSpot) return null;
          let koSpot = null;
          if (p.ko) {
            for (const [dx, dy] of wildDirs) {
              const kx = sx + dx, ky = sy + dy, kk = keyOf(kx, ky);
              if (walkSet.has(kk) && !occupied.has(kk) && !localUsed.has(kk)) {
                koSpot = { x: kx, y: ky };
                localUsed.add(kk);
                break;
              }
            }
            if (requireNeighbor && !koSpot) return null;
          }
          return { x: sx, y: sy, grass: cand[2] === 1, trainerSpot: trainerSpot ?? { x: sx, y: sy }, koSpot: koSpot ?? (p.ko ? (trainerSpot ?? { x: sx, y: sy }) : null) };
        };
        let chosen = null;
        for (const [reqSpace, reqAdj] of [[true, true], [false, true], [true, false], [false, false]]) {
          let i = start, tries = 0;
          while (tries < spots.length) {
            chosen = tryShellAnchor(spots[i], reqSpace, reqAdj);
            if (chosen) break;
            i = (i + 37) % spots.length;
            tries++;
          }
          if (chosen) break;
        }
        if (!chosen) {
          const s = spots[start];
          chosen = { x: s[0], y: s[1], grass: s[2] === 1, trainerSpot: { x: s[0], y: s[1] }, koSpot: p.ko ? { x: s[0], y: s[1] } : null };
        }
        anchors.push([chosen.x, chosen.y]);
        occupied.add(keyOf(chosen.x, chosen.y));
        occupied.add(keyOf(chosen.trainerSpot.x, chosen.trainerSpot.y));
        entityTiles.add(keyOf(chosen.x, chosen.y));
        if (chosen.koSpot) { occupied.add(keyOf(chosen.koSpot.x, chosen.koSpot.y)); entityTiles.add(keyOf(chosen.koSpot.x, chosen.koSpot.y)); }
        out[p.address] = chosen;
      }
    }
    return { out, walkSet, entityTiles };
  }

  // Computes current interpolated player trainer state & handles same-town Run vs cross-town Fly transitions.
  syncPlayer(spaceId, townKey, walkSet, entityTiles, target, targetSpot, anim, now, cx) {
    if (!target || !targetSpot) {
      if (spaceId) {
        this.player = { spaceId, townKey, targetAddr: null, mode: "idle", x: 0, y: 0, tx: 0, ty: 0, face: "down", endFace: "down", path: null, stepMs: 125, startedAt: now };
      }
      return null;
    }

    const { x: tx, y: ty } = targetSpot.trainerSpot;
    const endFace = faceToward(tx, ty, targetSpot.x, targetSpot.y);

    if (this.demo || checking() || !anim || !this.player) {
      this.player = { spaceId, townKey, targetAddr: target.address, mode: "idle", x: tx, y: ty, tx, ty, face: endFace, endFace, path: null, stepMs: 125, startedAt: now };
      return { x: tx, y: ty, face: endFace, mode: "idle", progress: 0 };
    }

    // Advance current running / flying position before evaluating any target change.
    const cur = this.playerPos(now);
    const sameSpace = this.player.spaceId === spaceId;
    const targetChanged = this.player.tx !== tx || this.player.ty !== ty || this.player.targetAddr !== target.address || !sameSpace;

    if (targetChanged) {
      if (!sameSpace) {
        this.player = { spaceId, townKey, targetAddr: target.address, mode: "fly", x: tx, y: ty, tx, ty, face: "left", endFace, path: null, stepMs: 125, startedAt: now };
        this.ensureAnimTicker(cx);
      } else {
        const sx = Math.round(cur.x), sy = Math.round(cur.y);
        const path = bfsPath(walkSet, sx, sy, tx, ty, entityTiles) ?? bfsPath(walkSet, sx, sy, tx, ty);
        if (path && path.length > 1) {
          const steps = path.length - 1;
          const stepMs = steps > 16 ? Math.max(70, Math.round(2000 / steps)) : 125;
          const f0 = faceToward(path[0][0], path[0][1], path[1][0], path[1][1]);
          this.player = { spaceId, townKey, targetAddr: target.address, mode: "run", x: sx, y: sy, tx, ty, face: f0, endFace, path, stepMs, startedAt: now };
          this.ensureAnimTicker(cx);
        } else if (sx !== tx || sy !== ty) {
          this.player = { spaceId, townKey, targetAddr: target.address, mode: "fly", x: tx, y: ty, tx, ty, face: "left", endFace, path: null, stepMs: 125, startedAt: now };
          this.ensureAnimTicker(cx);
        } else {
          this.player = { spaceId, townKey, targetAddr: target.address, mode: "idle", x: tx, y: ty, tx, ty, face: endFace, endFace, path: null, stepMs: 125, startedAt: now };
        }
      }
    }

    return this.playerPos(now);
  }

  playerPos(now) {
    const p = this.player;
    if (!p) return null;
    if (p.mode === "run" && p.path && p.path.length > 1) {
      const elapsed = now - p.startedAt;
      const total = (p.path.length - 1) * p.stepMs;
      if (elapsed >= total) {
        p.mode = "idle";
        p.x = p.tx; p.y = p.ty; p.face = p.endFace; p.path = null;
        return { x: p.tx, y: p.ty, face: p.endFace, mode: "idle", progress: 0 };
      }
      const f = elapsed / p.stepMs;
      const idx = Math.min(p.path.length - 2, Math.floor(f));
      const frac = f - idx;
      const [x0, y0] = p.path[idx], [x1, y1] = p.path[idx + 1];
      p.x = x0 + (x1 - x0) * frac;
      p.y = y0 + (y1 - y0) * frac;
      p.face = faceToward(x0, y0, x1, y1);
      return { x: p.x, y: p.y, face: p.face, mode: "run", progress: elapsed / total };
    }
    if (p.mode === "fly") {
      const elapsed = now - p.startedAt;
      if (elapsed >= FLY_TOTAL_MS) {
        p.mode = "idle";
        p.x = p.tx; p.y = p.ty; p.face = p.endFace;
        return { x: p.tx, y: p.ty, face: p.endFace, mode: "idle", progress: 0 };
      }
      return { x: p.tx, y: p.ty, face: p.endFace, mode: "fly", elapsed };
    }
    return { x: p.x, y: p.y, face: p.face, mode: "idle", progress: 0 };
  }

  render(cx) {
    const X = this.X;
    const fs = focused(), allSpaces = this.demo ? [] : spaces(), ps = this.demo ? [] : panes();
    const spaceId = this.demo ? "demo" : fs?.space ?? allSpaces.find((s) => s.active)?.id;
    const list = cast(X, { space: spaceId, demo: this.demo });
    this.observe(list, cx);
    if (!this.demo) setAgentOrder(list.filter((p) => p.kind === "agent").map((p) => p.address));
    const townInfo = this.demo ? demoTown(X) : (towns(X, allSpaces, gitStore.snapshot(), ps)[spaceId] ?? X.towns[0]);
    const town = X.art.towns[townInfo.key];
    const placed = this.demo
      ? (this._demoPlaced ??= this.place(list, town, "", true))
      : this.place(list, town, townInfo.linked ? spaceId : "", false);
    const { out: spots, walkSet, entityTiles } = placed;
    const z = Number(settings().zoom ?? 1) || 1;
    const vw = this.size.width / z, vh = this.size.height / z, mw = town.w * T, mh = town.h * T;

    const w = weather(list), now = Date.now(), rayAnim = animOn("world"), anim = rayAnim && !this.ray;
    const target = list.find((p) => p.focused) ?? list.find((p) => p.kind === "agent") ?? list[0] ?? null;
    const look = target ? playerLook() : null;
    const rawTargetSpot = target ? spots[target.address] : null;
    const targetSpot = target && rawTargetSpot && target.kind === "agent" && target.status === "working"
      ? { ...rawTargetSpot, trainerSpot: rawTargetSpot.battleTrainerSpot ?? rawTargetSpot.trainerSpot }
      : rawTargetSpot;
    const playerState = this.syncPlayer(spaceId, townInfo.key, walkSet, entityTiles, target, targetSpot, anim, now, cx);

    // Camera: on the focused person (or target), else the middle of the town; never past the map's edge.
    const me = target;
    const [ox, oy, tw, th] = town.town;
    const at = this.demo ? { x: 33, y: 20 } : me ? spots[me.address] : { x: ox + tw / 2, y: oy + th / 2 };
    const camX = mw <= vw ? Math.round((mw - vw) / 2) : Math.round(Math.max(0, Math.min(mw - vw, at.x * T - vw / 2)));
    const camY = mh <= vh ? Math.round((mh - vh) / 2) : Math.round(Math.max(0, Math.min(mh - vh, at.y * T - vh / 2)));
    const msg = this.msgs.find((m) => m.from <= now && m.until > now);

    // Entities sort by their feet so lower ones draw in front; flying trainer renders above ground entities.
    const drawList = list.map((p) => ({ kind: p.kind, y: spots[p.address].y, p }));
    if (playerState && target && playerState.mode !== "fly") {
      drawList.push({ kind: "player", y: playerState.y, p: target, ps: playerState, look });
    }
    drawList.sort((a, b) => a.y - b.y);

    const groundedPlayer = playerState && playerState.mode !== "fly" ? playerState : null;
    const mapEl = div().id("hm-map").absolute().left(-camX).top(-camY).w(mw).h(mh)
      .child(image(`${X.dir}/${town.file}`).absolute().left(0).top(0).w(mw).h(mh))
      .children(drawList.map((item) => item.kind === "player"
        ? this.renderPlayer(item.p, item.ps, item.look, anim)
        : this.person(item.p, spots[item.p.address], anim, target?.address === item.p.address && playerState?.mode === "idle", groundedPlayer)))
      .when(!!(playerState && target && playerState.mode === "fly"), (e) => e.children(this.renderFly(target, playerState, look)));

    return div().id("hm-world").relative().size_full().overflow_hidden().bg(P.night)
      .on_size_change((size, cx) => { this.size = size; cx.notify(); })
      .child(anim ? mapEl.transition("left", { duration: 700, easing: "ease-out" }).transition("top", { duration: 700, easing: "ease-out" }) : mapEl)
      .when(w.kind === "drought", (e) => e.children(this.drought(vw, vh, anim)))
      .when(w.kind === "rain", (e) => e.children(this.rain(vw, vh, anim)))
      .when(!!this.ray, (e) => e.children(this.rayquaza(vw, vh, rayAnim)))
      .when(!!msg, (e) => e.child(div().absolute().left(8).right(8).bottom(8).child(
        textWindow(X, this.frameN(), txt(msg.text, { size: 16 }).whitespace_normal()))));
  }

  frameN() { return this.X.frameN?.() ?? 1; }

  renderPlayer(target, ps, look, anim) {
    const X = this.X;
    const running = ps.mode === "run";
    const key = running ? look.runKey : look.walkKey;
    const shoeKey = running ? look.runShoeKey : look.walkShoeKey;
    const { w: sw, h: sh } = walkerSize(X, key);
    const left = Math.round(ps.x * T + (T - sw) / 2);
    const top = Math.round((ps.y + 1) * T - sh);
    const focus = (_e, cx) => {
      cx.stop_propagation?.();
      run(target.kind === "agent" ? "agent.focus" : "pane.focus", target.kind === "agent" ? { terminal: target.address } : { pane: target.pane });
    };
    return div().id("hm-player").absolute().left(left).top(top).cursor_pointer().on_click(focus)
      .child(walker(X, key, ps.face, anim && running, "hm-player-w", D, { period: 240, shoeKey }));
  }

  renderFly(target, ps, look) {
    const X = this.X, bird = X.art.effects.fly_bird;
    const { w: sw, h: sh } = walkerSize(X, look.walkKey);
    const bw = (bird?.fw ?? 32) * D, bh = (bird?.fh ?? 32) * D;
    const landX = ps.x * T;
    const elapsed = ps.elapsed ?? 0;
    const focus = (_e, cx) => {
      cx.stop_propagation?.();
      run(target.kind === "agent" ? "agent.focus" : "pane.focus", target.kind === "agent" ? { terminal: target.address } : { pane: target.pane });
    };

    let birdOffX = 0, birdOffY = 0, birdOpacity = 1;
    let trLeft = Math.round(landX + (T - sw) / 2);
    let trTop = Math.round((ps.y + 1) * T - sh);
    let trFace = ps.face;

    if (elapsed < FLY_SWOOP_MS) {
      const u = Math.max(0, Math.min(1, elapsed / FLY_SWOOP_MS));
      const theta = u * (Math.PI / 2);
      birdOffX = Math.round(Math.cos(theta) * 140);
      birdOffY = Math.round((Math.sin(theta) - 1) * 72);
      trFace = "left";
      trLeft = Math.round(landX + birdOffX + (T - sw) / 2);
      trTop = Math.round((ps.y + 1) * T - sh + birdOffY - 8 * D);
    } else if (elapsed < FLY_SWOOP_MS + FLY_JUMP_MS) {
      const u = (elapsed - FLY_SWOOP_MS) / FLY_JUMP_MS;
      const hop = Math.round(Math.sin(u * Math.PI) * 10 * D);
      trTop = Math.round((ps.y + 1) * T - sh - hop);
    } else {
      const u = Math.min(1, (elapsed - FLY_SWOOP_MS - FLY_JUMP_MS) / FLY_DEPART_MS);
      birdOffX = -Math.round(u * 150);
      birdOffY = -Math.round(u * u * 110);
      birdOpacity = Math.max(0, 1 - u * 1.15);
    }

    const birdLeft = Math.round(landX + birdOffX + (T - bw) / 2);
    const birdTop = Math.round((ps.y + 1) * T - bh + birdOffY);
    const birdEl = bird ? div().id("hm-fly-bird").absolute().left(birdLeft).top(birdTop).opacity(birdOpacity)
      .child(image(`${X.dir}/${bird.file}`).w(bw).h(bh)) : null;
    const playerEl = div().id("hm-player").absolute().left(trLeft).top(trTop).cursor_pointer().on_click(focus)
      .child(walker(X, look.walkKey, trFace, false, "hm-player-w", D, { shoeKey: look.walkShoeKey }));

    return elapsed < FLY_SWOOP_MS
      ? [birdEl, playerEl].filter(Boolean)
      : [playerEl, birdEl].filter(Boolean);
  }

  person(p, s, anim, greeted = false, playerPos = null) {
    const X = this.X, id = `hm-${p.address}`;
    const focus = (_e, cx) => { cx.stop_propagation?.(); run(p.kind === "agent" ? "agent.focus" : "pane.focus", p.kind === "agent" ? { terminal: p.address } : { pane: p.pane }); };
    const working = p.status === "working";
    const out = [];
    const faceX = (ax, bx, fallbackX = ax) => (bx > ax ? "right" : bx < ax ? "left" : (fallbackX > ax ? "right" : "left"));

    if (p.kind === "shell") {
      const { w: sw, h: sh } = walkerSize(X, p.trainer);
      const left = s.x * T + (T - sw) / 2, top = (s.y + 1) * T - sh;
      const face = greeted && s.trainerSpot && (s.trainerSpot.x !== s.x || s.trainerSpot.y !== s.y)
        ? faceToward(s.x, s.y, s.trainerSpot.x, s.trainerSpot.y)
        : "down";
      out.push(div().id(`${id}-t`).absolute().left(left).top(top).cursor_pointer().on_click(focus)
        .child(walker(X, p.trainer, face, anim && working, `${id}-w`)));
      if (p.ko && s.koSpot) {
        const kx = s.koSpot.x * T + (T - 32 * D) / 2;
        const ky = (s.koSpot.y + 1) * T - 32 * D + 4 + 4 * D;
        const koFace = faceX(s.koSpot.x, s.x);
        const koEl = div().id(`${id}-ko`).absolute().left(kx).top(ky).cursor_pointer().on_click(focus)
          .child(partnerIcon(X, p.ko, false, `${id}-koi`, D, koFace));
        out.push(anim ? koEl.loop("opacity", { from: 0.45, to: 0.78, period: 1100 }) : koEl.opacity(0.65));
        out.push(div().id(`${id}-kost`).absolute().left(kx + 16 * D).top(ky - 2 * D).children(koStars(`${id}-kost-i`, anim, 1.3)));
        out.push(div().id(`${id}-kotag`).absolute().left(kx + 20 * D).top(ky + 20 * D).px(3).bg(P.blocked).border(1).border_color(P.line).rounded(2)
          .child(txt("KO", { size: 9, color: P.paper, shadow: null, scale: false })));
      }
      if (p.focused) out.push(div().absolute().left(left - 40).w(sw + 80).top(top + sh + 2).flex().justify_center()
        .child(div().px(4).bg("#000000a0").child(txt(clip(upper(p.tabName || p.name), 14), { size: 12, color: P.paper, shadow: "#000000" }))));
      return div().absolute().left(0).top(0).children(out);
    }

    // Agent Pokémon stands alone on its walkable tile (no random trainer), facing its opponent when
    // working, or else facing the player trainer.
    const spotTrainer = working ? (s.battleTrainerSpot ?? s.trainerSpot) : s.trainerSpot;
    const trainerX = playerPos ? playerPos.x : (spotTrainer?.x ?? s.x);
    const monFace = working && s.wildSpot
      ? faceX(s.x, s.wildSpot.x, s.x + 1)
      : faceX(s.x, trainerX, spotTrainer?.x ?? s.x);
    const px = s.x * T + (T - 32 * D) / 2;
    const py = (s.y + 1) * T - 32 * D + 4;
    out.push(div().id(`${id}-p`).absolute().left(px).top(py).cursor_pointer().on_click(focus)
      .child(partnerIcon(X, p, shouldHop(p, anim), `${id}-pi`, D, monFace)));
    if (p.shiny) {
      const sp = shinySparkle(X, `${id}-psp`, anim);
      if (sp) out.push(div().absolute().left(px - 2).top(py).child(sp));
    }
    if (working && s.wildSpot) {
      const wildKey = `${p.address}:${Math.floor(Date.now() / 60000)}`;
      const wild = pick(X.wild, wildKey);
      const wildShiny = !this.demo && isShiny(`wild:${wildKey}`, shinyOdds());
      const wx = s.wildSpot.x * T + (T - 32 * D) / 2;
      const wy = (s.wildSpot.y + 1) * T - 32 * D + 4;
      const wildFace = faceX(s.wildSpot.x, s.x, s.wildSpot.x - 1);
      out.push(div().id(`${id}-g`).absolute().left(s.wildSpot.x * T + (T - 16 * D) / 2).top(s.wildSpot.y * T + 4)
        .child(effect(X, "tall_grass", `${id}-ge`, 600, anim)));
      out.push(div().id(`${id}-wild`).absolute().left(wx).top(wy).child(icon(X, wild, anim ? "fast" : false, `${id}-wi`, D, wildShiny, wildFace)));
      if (wildShiny) {
        const wsp = shinySparkle(X, `${id}-wsp`, anim);
        if (wsp) out.push(div().absolute().left(wx - 2).top(wy).child(wsp));
      }
      const move = pickAttack(p.species, p.customFile, p.address);
      if (move) {
        const dx = s.wildSpot.x - s.x, dy = s.wildSpot.y - s.y;
        const distTiles = Math.hypot(dx, dy);
        const vert = Math.abs(dy) > Math.abs(dx) ? (dy > 0 ? 1 : -1) : 0;
        const atkScale = distTiles >= 1.8 ? 1.9 : 1.6;
        const boxW = Math.round(56 * atkScale), boxH = Math.round(46 * atkScale);
        const ax = s.x * T + T / 2, ay = s.y * T + T / 2;
        const bx = s.wildSpot.x * T + T / 2, by = s.wildSpot.y * T + T / 2;
        const midX = (ax + bx) / 2;
        const midY = (ay + by) / 2 - 4;
        out.push(div().id(`${id}-atk`).absolute()
          .left(Math.round(midX - boxW / 2)).top(Math.round(midY - boxH / 2))
          .w(boxW).h(boxH).overflow_hidden()
          .children(renderAttack(move, anim, `${id}-atki`, { scale: atkScale, mirrorX: !vert && dx < 0, vertical: vert, outline: P.line, minSize: 7, minOpacity: 0.4 })));
        const hitColor = move.layers?.[0]?.bg ?? P.gold;
        const hitEl = div().id(`${id}-hit`).absolute().left(Math.round(bx - 10)).top(Math.round(by - 12)).w(20).h(20)
          .child(div().absolute().left(1).top(8).w(18).h(4).rounded(2).bg(hitColor).border(1).border_color(P.line))
          .child(div().absolute().left(8).top(1).w(4).h(18).rounded(2).bg(hitColor).border(1).border_color(P.line))
          .child(div().absolute().left(7).top(7).w(6).h(6).rounded(3).bg(P.paper).border(1).border_color(P.line));
        out.push(anim ? hitEl.loop("opacity", { from: -0.2, to: 1.1, period: 420, easing: "linear" }) : hitEl.opacity(0.85));
      }
    }
    // Sub-agents: placed strictly on verified walkable neighbor tiles.
    (s.subSpots ?? []).forEach((sb, i) => {
      const sub = p.subs[i];
      if (!sub) return;
      const sx = sb.x * T + (T - 32 * D) / 2;
      const sy = (sb.y + 1) * T - 32 * D + 4;
      const subFace = working && s.wildSpot
        ? faceX(sb.x, s.wildSpot.x, s.x)
        : faceX(sb.x, trainerX, s.trainerSpot?.x ?? sb.x);
      out.push(div().id(`${id}-s${i}`).absolute().left(sx).top(sy).cursor_pointer().on_click(focus)
        .child(icon(X, sub.species, anim && sub.status === "working" ? "fast" : false, `${id}-si${i}`, D, !!sub.shiny, subFace)));
      if (sub.shiny) {
        const ssp = shinySparkle(X, `${id}-ssp${i}`, anim);
        if (ssp) out.push(div().absolute().left(sx - 2).top(sy).child(ssp));
      }
    });
    // Emotes: "!" and "♥" bob directly above the Pokémon's head; "zZz" floats over sleeping Pokémon.
    const bubbleLeft = px + (32 * D - 16 * D) / 2;
    const bubbleTop = py - (p.customFile ? 12 : 6) * D;
    if (p.status === "blocked") {
      const iconEl = div().id(`${id}-exb`).relative().child(effect(X, "exclamation", `${id}-ex`));
      out.push(div().absolute().left(bubbleLeft).top(bubbleTop).child(anim ? iconEl.loop("top", { from: 0, to: -6, period: 500 }) : iconEl));
    }
    if (p.status === "done") {
      const heartEl = div().id(`${id}-hxb`).relative().child(effect(X, "heart", `${id}-hx`));
      const sp = X.art.effects.sparkle;
      out.push(div().absolute().left(bubbleLeft).top(bubbleTop).child(anim ? heartEl.loop("top", { from: 0, to: -4, period: 700 }) : heartEl));
      out.push(div().absolute().left(px + 18 * D).top(py + 4).child(flick(X, sp.file, sp.fw, sp.fh, sp.frames, 2, anim ? 3 : null, 500, `${id}-sp`)));
    }
    if (p.status === "idle") {
      const zzzEl = div().id(`${id}-zb`).relative()
        .child(txt("zZz", { size: 14, color: P.paper, shadow: P.line }));
      out.push(div().absolute().left(px + 20 * D).top(py + 2 * D)
        .child(anim
          ? zzzEl.loop("top", { from: 0, to: -6 * D, period: 1400 }).loop("opacity", { from: 0.45, to: 1, period: 1400 })
          : zzzEl.opacity(0.85)));
    }
    // A nameplate under the focused Pokémon (shifted below wildSpot if the opponent is directly underneath).
    const nameY = working && s.wildSpot && s.wildSpot.y > s.y && Math.abs(s.wildSpot.x - s.x) <= 1 ? s.wildSpot.y : s.y;
    if (p.focused) out.push(div().absolute().left(px - 32).w(32 * D + 64).top((nameY + 1) * T + 2).flex().justify_center()
      .child(div().px(4).bg("#000000a0").child(txt(clip(upper(p.tabName || p.name), 14), { size: 12, color: P.paper, shadow: "#000000" }))));
    return div().absolute().left(0).top(0).children(out);
  }

  drought(vw, vh, anim) {
    const X = this.X;
    return [
      div().absolute().left(0).top(0).w(vw).h(vh).bg("#ffb02822"),
      div().absolute().right(24).top(12).child(this.big("groudon", 0, 1, 900, anim)).opacity(0.85),
    ];
  }

  rain(vw, vh, anim) {
    const drops = Array.from({ length: Math.ceil(vw / 40) }, (_, i) => i);
    return [
      div().absolute().left(0).top(0).w(vw).h(vh).bg("#1838781e"),
      ...drops.map((i) => {
        const d = div().absolute().left(i * 40 + (i % 3) * 11).w(2).h(18).bg("#c8e0ff90");
        return anim
          ? d.loop("top", { from: -20 - (i % 5) * 30, to: vh, period: 500 + (i % 4) * 90, easing: "linear" })
          : d.top(((i * 67) % Math.max(60, Math.round(vh) - 20)));
      }),
      div().absolute().right(24).bottom(12).child(this.big("kyogre", 0, 1, 900, anim)).opacity(0.85),
    ];
  }

  big(key, a, b, period, anim) {
    const X = this.X, w = X.art.walkers[key], n = w.frames >= 9 ? w.frames + 3 : w.frames, cw = w.fw * D, ch = w.fh * D;
    const one = (i, sid) => div().id(sid).relative().w(cw).h(ch).overflow_hidden()
      .child(image(`${X.dir}/${w.file}`).absolute().left(-i * cw).top(0).w(n * cw).h(ch));
    if (!anim) return one(a, `${key}-a`);
    return div().relative().w(cw).h(ch)
      .child(one(a, `${key}-a`).absolute().left(0).top(0).loop("opacity", { from: 7, to: -6, period, easing: "linear" }))
      .child(one(b, `${key}-b`).absolute().left(0).top(0).loop("opacity", { from: -6, to: 7, period, easing: "linear" }));
  }

  // Its overworld frames are the Sky Pillar awakening (coiled), so it flies as its battle sprite,
  // gliding right to left with a slow bob over a darkened sky.
  rayquaza(vw, vh, anim) {
    const left = this.ray.phase === 0 ? vw + 40 : -280;
    const bob = div().id("hm-ray-bob").relative().child(front(this.X, "rayquaza", 64 * D));
    const el = div().id("hm-ray").absolute().top(4).left(left).child(anim ? bob.loop("top", { from: 0, to: 18, period: 1400 }) : bob);
    return [
      div().absolute().left(0).top(0).w(vw).h(vh).bg("#06101c68"),
      anim ? el.transition("left", { duration: 6500, easing: "linear" }) : el,
    ];
  }
}
