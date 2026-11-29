import { buildCatalog, type CatalogIcon, type LucideIconData } from "./iconCatalog";

/*
 * The Lucide icon set, read from the installed lucide-react package (no new
 * dependency). Only ever loaded with `import()` (see `loadIconCatalog`), so
 * Vite puts all icon data in one lazy chunk, fetched the first time the
 * Icons tab opens; the main bundle doesn't grow.
 */

// Alias modules (e.g. "alarm-check") only re-export another icon and carry no
// `__iconData`; the icons they point to list them in `aliases`.
const modules = import.meta.glob<{ __iconData?: LucideIconData }>("../../../node_modules/lucide-react/dist/esm/icons/*.mjs", { eager: true });

export const LUCIDE_CATALOG: CatalogIcon[] = buildCatalog(
  Object.values(modules)
    .map((module) => module.__iconData)
    .filter((data): data is LucideIconData => data !== undefined),
);
