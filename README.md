# EasyEDA 3D Model Fixer

Standalone EasyEDA Pro / JLCEDA script for repairing stale or missing PCB 3D model bindings after importing or migrating projects.

The script works on the currently open PCB only. It scans placed PCB components, reads each component's LCSC supplier ID, resolves the matching EasyEDA library device, then updates the placed PCB component's 3D model binding.

## Problem

After moving projects between JLCEDA and EasyEDA Pro, components may retain stale 3D model IDs. EasyEDA 3D View can show warnings that components did not generate 3D because the bound 3D model ID was not found.

Manual replacement by LCSC ID works because it rebinds the full library device. This script automates the PCB-side 3D-model binding repair.

## What it updates

For each affected PCB component, the script updates:

- `model3D`
- `otherProperty["3D Model"]`
- `otherProperty["3D Model Title"]`
- `otherProperty["3D Model Transform"]`

It also refreshes useful supplier and manufacturer metadata where available.

## Quick start

1. Open the target PCB in EasyEDA Pro or JLCEDA.
2. Go to Advanced -> Run Script.
3. Paste the contents of `scripts/easyeda-pcb-3d-auto-fix.js`.
4. First run with `DRY_RUN = true`.
5. Check the log for `WOULD_UPDATE` entries.
6. Set `DRY_RUN = false`.
7. Run again.
8. Save the PCB.
9. Close and reopen 3D View.

## Configuration

Inside the script:

```js
var FORCE_UPDATE = false;
var DRY_RUN = true;
```

- `DRY_RUN = true`: logs what would change without modifying the PCB.
- `DRY_RUN = false`: applies the fixes.
- `FORCE_UPDATE = false`: updates only missing, stale, or different model bindings.
- `FORCE_UPDATE = true`: refreshes every component with a resolvable LCSC 3D model.

## Safety

Use on a copied project first. The EasyEDA scripting APIs used here are beta-level APIs. The script is intentionally scoped to the current PCB.

## Limitations

- Components need a usable LCSC or supplier ID.
- Custom modules, reuse blocks, and non-LCSC parts may need manual model binding.
- The script does not replace schematic symbols or PCB footprints.
- It repairs PCB-side 3D model binding only.

## License

MIT
