// Tracks acknowledged "blocked" agent alerts (matching Herdr's "seen" behavior for "done"):
// focusing or refocusing a blocked agent clears its persistent alert for that status turn
// until the agent transitions to a new status or a new blocked sequence arrives.

const STATUS_RANK = { blocked: 3, done: 2, working: 1, idle: 0 };

export function blockedToken(agent) {
  return `${agent?.seq ?? ""}:${agent?.since ?? ""}`;
}

export function createBlockedSeenTracker() {
  const acked = new Map();

  const sync = (agentList = []) => {
    const live = new Set();
    for (const a of agentList) {
      if (!a?.address) continue;
      live.add(a.address);
      if (a.status !== "blocked") {
        acked.delete(a.address);
      } else if (a.focused) {
        acked.set(a.address, blockedToken(a));
      }
    }
    for (const addr of acked.keys()) {
      if (!live.has(addr)) acked.delete(addr);
    }
  };

  const ack = (agent) => {
    if (!agent?.address || agent.status !== "blocked") return;
    acked.set(agent.address, blockedToken(agent));
  };

  const effectiveAgentStatus = (agent) => {
    if (!agent) return "idle";
    if (agent.status !== "blocked") return agent.status;
    return acked.get(agent.address) === blockedToken(agent) ? "idle" : "blocked";
  };

  const effectiveSpaces = (spaceList = [], agentList = []) => {
    sync(agentList);
    const bySpace = new Map();
    for (const a of agentList) {
      if (!a?.space) continue;
      let arr = bySpace.get(a.space);
      if (!arr) { arr = []; bySpace.set(a.space, arr); }
      arr.push(a);
    }
    return spaceList.map((s) => {
      if (!s || s.status !== "blocked") return s;
      const here = bySpace.get(s.id);
      if (!here?.length) return s;
      let best = "idle";
      let rank = 0;
      for (const a of here) {
        const st = effectiveAgentStatus(a);
        const r = STATUS_RANK[st] ?? 0;
        if (r > rank) { best = st; rank = r; }
      }
      return best === s.status ? s : { ...s, status: best };
    });
  };

  return { sync, ack, effectiveAgentStatus, effectiveSpaces };
}
