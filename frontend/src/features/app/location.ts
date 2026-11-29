/*
 * The app's addresses (EX-16), in the URL hash so no server routing is
 * needed: `#/` Home, `#/design/<id>` the editor on that design, `#/new` a new
 * design. Navigation only changes the address; `route.ts` reacts to it.
 */

export type Route = { screen: "home" } | { screen: "editor"; id: string } | { screen: "new" };

export const HOME_HASH = "#/";
export const NEW_HASH = "#/new";
export const designHash = (id: string) => `#/design/${encodeURIComponent(id)}`;

export function parseRoute(hash: string): Route {
  if (hash === NEW_HASH) return { screen: "new" };
  const design = /^#\/design\/([^/]+)$/.exec(hash);
  if (design) {
    try {
      const id = decodeURIComponent(design[1]);
      if (id.trim() !== "") return { screen: "editor", id };
    } catch {
      // A malformed escape: treat it as an unknown address.
    }
  }
  return { screen: "home" };
}

/** Goes to an address (a new history entry, or `replace` the current one). No-op outside a browser. */
export function navigate(hash: string, { replace = false }: { replace?: boolean } = {}): void {
  if (typeof window === "undefined" || window.location.hash === hash) return;
  if (replace) {
    window.history.replaceState(window.history.state, "", hash);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  } else {
    window.location.hash = hash;
  }
}

export const goHome = () => navigate(HOME_HASH);
export const goToDesign = (id: string, options?: { replace?: boolean }) => navigate(designHash(id), options);
