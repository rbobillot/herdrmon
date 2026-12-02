// Pure context, parsing, and lane layout for the read-only Git journal role.

export function repositoryContext(spaceList, paneList, focus) {
  const spaces = Array.isArray(spaceList) ? spaceList : [];
  const panes = Array.isArray(paneList) ? paneList : [];
  const space = spaces.find((item) => item.id === focus?.space) ?? spaces.find((item) => item.active);
  if (!space) return null;
  const activeTab = space.tabs?.find((tab) => tab.active)?.id;
  const pane = panes.find((item) => item.tab === activeTab && item.focused && item.cwd)
    ?? panes.find((item) => item.tab === activeTab && item.cwd);
  const cwd = focus?.space === space.id && focus?.cwd ? focus.cwd : (pane?.cwd ?? space.folder);
  if (!cwd) return null;
  return { spaceId: space.id, cwd, on: space.machine || null };
}

export function parseGitLog(text) {
  const commits = [];
  for (const record of String(text ?? "").split("\x1e")) {
    if (!record) continue;
    const fields = record.replace(/^\r?\n/, "").split("\0");
    if (fields.length < 5 || !fields[0]) continue;
    const [hash, parents, author, date, ...subject] = fields;
    commits.push({
      hash,
      parents: parents ? parents.split(" ").filter(Boolean) : [],
      author,
      date,
      subject: subject.join("\0").replace(/\r?\n$/, ""),
    });
  }
  return commits;
}

export function layoutCommitLanes(commits, maxLanes = 8) {
  const limit = Math.max(1, Math.floor(maxLanes) || 1);
  const lanes = [];
  return (Array.isArray(commits) ? commits : []).map((commit) => {
    let lane = lanes.indexOf(commit.hash);
    if (lane < 0) {
      lane = Math.min(lanes.length, limit - 1);
      if (lanes.length < limit) lanes.push(commit.hash);
      else lanes[lane] = commit.hash;
    }
    const before = lanes.slice(0, limit);
    lanes.splice(lane, 1);
    const parents = commit.parents ?? [];
    for (let i = parents.length - 1; i >= 0; i--) {
      if (!lanes.includes(parents[i])) lanes.splice(Math.min(lane, lanes.length), 0, parents[i]);
    }
    if (lanes.length > limit) lanes.length = limit;
    return { ...commit, lane, lanes: before };
  });
}
