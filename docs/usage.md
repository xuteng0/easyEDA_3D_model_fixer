# Usage

This script is intended for EasyEDA Pro / JLCEDA standalone script execution.

## When to use it

Use this script when 3D View reports that components did not generate 3D because the bound 3D model ID was not found.

Typical cause: a project was imported or migrated between JLCEDA and EasyEDA Pro, leaving stale 3D model UUIDs on PCB components.

## Required conditions

Each component must have a usable supplier ID, usually an LCSC ID such as `C488349`.

The script resolves the library device with:

```js
eda.lib_Device.getByLcscIds(supplierId)
```

Then it applies the device 3D model to the placed PCB component with:

```js
eda.pcb_PrimitiveComponent.modify(primitiveId, patch)
```

## Recommended workflow

1. Duplicate or back up the project.
2. Open the PCB document, not the schematic.
3. Run the script with `DRY_RUN = true`.
4. Review log lines beginning with `WOULD_UPDATE`.
5. If the changes look correct, set `DRY_RUN = false`.
6. Run the script again.
7. Save the PCB.
8. Reopen 3D View.

## Interpreting logs

- `OK`: current PCB model binding already matches the library device.
- `WOULD_UPDATE`: dry-run mode found a missing or stale 3D model binding.
- `UPDATED`: the component was modified.
- `SKIP no supplierId`: the component has no supplier/LCSC ID.
- `SKIP no library device`: EasyEDA could not resolve the supplier ID.
- `SKIP no usable model`: the resolved library device has no 3D model data.
- `FAILED`: the API call failed for that component.

## Force refresh

Set this when you want to refresh all resolvable 3D model bindings, even if they appear valid:

```js
var FORCE_UPDATE = true;
```

For normal use, keep:

```js
var FORCE_UPDATE = false;
```

## Notes

The script updates PCB-side 3D model binding only. It does not replace symbols, footprints, schematic devices, or nets.
