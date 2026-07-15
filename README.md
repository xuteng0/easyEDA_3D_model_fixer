# EasyEDA 3D Model Fixer

Standalone EasyEDA Pro / JLCEDA script for repairing stale or missing PCB 3D model bindings after importing or migrating projects.

The script works on the currently open PCB only. It scans placed PCB components, reads each component's LCSC supplier ID, resolves the matching EasyEDA library device, then updates the placed PCB component's 3D-model and readable footprint metadata when needed.

## Problem

After moving projects between JLCEDA and EasyEDA Pro, components may retain stale 3D model IDs. EasyEDA 3D View can show warnings that components did not generate 3D because the bound 3D model ID was not found.

Manual replacement by LCSC ID works because it rebinds the full library device. This script automates the PCB-side 3D-model binding repair.

## What it updates

For each affected PCB component, the script may update:

- `model3D`
- `otherProperty["3D Model"]`
- `otherProperty["3D Model Title"]`
- `otherProperty["3D Model Transform"]`

The script intentionally avoids writing supplier/manufacturer/library UUID metadata fields that can destabilize footprint readability.

## Demo

Before/after snapshots (JLCEDA session):

1. Before fix: broken 3D warning

![Before fix](images/before.jpg)

1. After fix: 3D preview opens correctly

![After fix](images/after.jpg)

## Quick start

1. Open the target PCB in EasyEDA Pro or JLCEDA.
2. Go to Advanced -> Run Script.
3. Paste the contents of `scripts/easyeda-pcb-3d-auto-fix.js`.
4. Run script.
5. Save the PCB.
6. Reopen 3D View.

## Configuration

Inside `scripts/easyeda-pcb-3d-auto-fix.js`:

```js
var FORCE_MODEL_UPDATE = false;
var CONCURRENCY = 8;
var MODIFY_RETRY_COUNT = 2;
var ENABLE_TOGGLE_REBIND = true;
```

- `FORCE_MODEL_UPDATE = false`: updates only missing, stale, or different model bindings.
- `FORCE_MODEL_UPDATE = true`: refreshes every component with a resolvable LCSC 3D model.
- `CONCURRENCY`: preparation-stage parallelism for read/library lookups.
- `MODIFY_RETRY_COUNT`: sequential write retry attempts per component.
- `ENABLE_TOGGLE_REBIND`: applies a temp-model phase before final model write for stubborn bindings.

## Safety

Use on a copied project first. The EasyEDA scripting APIs used here are beta-level APIs. The script is intentionally scoped to the current PCB.

## Limitations

- Components need a usable LCSC/supplier ID.
- Custom modules, reuse blocks, and non-LCSC parts may need manual model binding.
- The script does not replace schematic symbols or PCB footprints.
- It repairs PCB-side 3D model binding only.

## License

MIT
