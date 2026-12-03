// Shared toggle controller for Herdrmon overlays (popups and dialogs).
// Handles both dialogs (still open on mouse_down) and popups (whose mouse_down_out listener
// may close the popup milliseconds before the trigger button's mouse_down / click handlers run).

export function createOverlayTracker({
  now = () => Date.now(),
  openOverlay,
  closeOverlay,
  recentCloseMs = 100,
  suppressTtlMs = 5000,
} = {}) {
  const openByRole = new Map();
  const closedAt = new Map();
  const suppressed = new Map();
  const selfClosedIds = new Set();

  const pruneClosed = (role, ts) => {
    const at = closedAt.get(role);
    if (at != null && (ts - at) > recentCloseMs) closedAt.delete(role);
  };

  const closeRole = (role) => {
    const ids = openByRole.get(role);
    if (!ids || ids.size === 0) return false;
    for (const id of [...ids]) {
      selfClosedIds.add(id);
      ids.delete(id);
      try { closeOverlay?.(id); } catch {}
    }
    openByRole.delete(role);
    closedAt.delete(role);
    return true;
  };

  return {
    register(role, id) {
      if (!role || !id) return;
      let ids = openByRole.get(role);
      if (!ids) { ids = new Set(); openByRole.set(role, ids); }
      ids.add(id);
      selfClosedIds.delete(id);
      closedAt.delete(role);
      suppressed.delete(role);
    },

    unregister(role, id) {
      if (!role || !id) return;
      const ids = openByRole.get(role);
      if (ids) {
        ids.delete(id);
        if (ids.size === 0) openByRole.delete(role);
      }
      if (!selfClosedIds.delete(id)) {
        closedAt.set(role, now());
      }
    },

    isOpen(role) {
      const ids = openByRole.get(role);
      return Boolean(ids && ids.size > 0);
    },

    arm(role) {
      if (!role) return false;
      const ts = now();
      pruneClosed(role, ts);
      const closedNow = closeRole(role);
      const justClosed = closedAt.has(role);
      if (closedNow || justClosed) {
        closedAt.delete(role);
        suppressed.set(role, ts);
        return true;
      }
      return false;
    },

    toggle(role, buildSpec) {
      if (!role) return false;
      const ts = now();
      const supAt = suppressed.get(role);
      if (supAt != null) {
        suppressed.delete(role);
        if ((ts - supAt) <= suppressTtlMs) {
          closedAt.delete(role);
          return false;
        }
      }
      if (closeRole(role)) return false;
      pruneClosed(role, ts);
      if (closedAt.has(role)) {
        closedAt.delete(role);
        return false;
      }
      const spec = typeof buildSpec === "function" ? buildSpec() : buildSpec;
      if (!spec) return false;
      const id = openOverlay?.(spec);
      if (id) {
        let ids = openByRole.get(role);
        if (!ids) { ids = new Set(); openByRole.set(role, ids); }
        ids.add(id);
      }
      return true;
    },
  };
}
