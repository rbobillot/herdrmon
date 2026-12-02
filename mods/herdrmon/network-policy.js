// Pure release-policy helpers kept independent of Herdr so Node tests can verify them.

export const GIT_CACHE_LIMIT = 200;

export const networkEnabled = (value) => value === true;

export const gitFetchArgs = () => [
  "--no-optional-locks",
  "-c", "credential.interactive=never",
  "-c", "core.askPass=herdrmon-no-interactive-askpass",
  "-c", "core.sshCommand=ssh -o BatchMode=yes",
  "fetch",
  "--quiet",
];

// Keep every currently referenced checkout. Fill the remaining bounded cache with the newest
// stale keys (object insertion order); exceptionally, >limit simultaneously live keys all survive.
export function retainedCacheKeys(cacheKeys, liveKeys, limit = GIT_CACHE_LIMIT) {
  const live = new Set(liveKeys);
  const active = cacheKeys.filter((key) => live.has(key));
  const stale = cacheKeys.filter((key) => !live.has(key));
  const room = Math.max(0, limit - active.length);
  return new Set([...active, ...(room > 0 ? stale.slice(-room) : [])]);
}
