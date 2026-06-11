(async function () {
  var TAG = "[PCB 3D AUTO FIX STALE MODELS]";

  // Set true to update every component with a resolvable LCSC 3D model.
  // Set false to update only missing, stale, or different model bindings.
  var FORCE_UPDATE = false;

  // Set true to avoid modifying anything; logs what would be updated.
  var DRY_RUN = true;

  function log(message, type) {
    type = type === "error" ? "error" : "info";

    try {
      if (eda && eda.sys_Log && eda.sys_Log.add) {
        eda.sys_Log.add(TAG + " " + message, type);
      }
    } catch (e) {}

    try {
      console.log(TAG + " " + message);
    } catch (e) {}
  }

  function toast(message, type) {
    try {
      if (eda && eda.sys_ToastMessage && typeof ESYS_ToastMessageType !== "undefined") {
        eda.sys_ToastMessage.showMessage(message, type || ESYS_ToastMessageType.INFO);
      }
    } catch (e) {}
  }

  function getOther(pcb) {
    return pcb.otherProperty || {};
  }

  function getSupplierId(pcb) {
    var other = getOther(pcb);

    return (
      pcb.supplierId ||
      other["Supplier Part"] ||
      other["supplierId"] ||
      other["SupplierId"] ||
      other["LCSC"] ||
      other["LCSC Part"] ||
      other["JLCPCB Part"] ||
      ""
    );
  }

  function normaliseModelUuid(uuid) {
    if (!uuid) return "";
    return String(uuid).split("|")[0];
  }

  function buildFullModelUuid(modelUuid, libraryUuid) {
    if (!modelUuid) return "";
    if (String(modelUuid).indexOf("|") >= 0) return modelUuid;
    return modelUuid + "|" + libraryUuid;
  }

  function getCurrentModelInfo(pcb) {
    var other = getOther(pcb);

    var topUuid = "";
    var topName = "";
    var propUuid = "";
    var propName = "";

    if (pcb.model3D) {
      topUuid = pcb.model3D.uuid || "";
      topName = pcb.model3D.name || "";
    }

    propUuid = other["3D Model"] || "";
    propName = other["3D Model Title"] || "";

    return {
      topUuid: topUuid,
      topName: topName,
      propUuid: propUuid,
      propName: propName,
      normalTopUuid: normaliseModelUuid(topUuid),
      normalPropUuid: normaliseModelUuid(propUuid)
    };
  }

  function needsUpdate(pcb, device) {
    if (FORCE_UPDATE) {
      return { yes: true, reason: "FORCE_UPDATE" };
    }

    var current = getCurrentModelInfo(pcb);
    var targetUuid = normaliseModelUuid(
      device.model3DUuid || (device.otherProperty && device.otherProperty["3D Model"])
    );
    var targetName = device.model3DName || (device.otherProperty && device.otherProperty["3D Model Title"]) || "";

    if (!current.topUuid && !current.propUuid) {
      return { yes: true, reason: "missing current 3D model" };
    }

    if (!current.topUuid) {
      return { yes: true, reason: "missing top-level model3D" };
    }

    if (!current.propUuid) {
      return { yes: true, reason: "missing otherProperty 3D Model" };
    }

    if (current.normalTopUuid !== targetUuid) {
      return {
        yes: true,
        reason: "top-level model UUID differs: current=" + current.normalTopUuid + " target=" + targetUuid
      };
    }

    if (current.normalPropUuid !== targetUuid) {
      return {
        yes: true,
        reason: "property model UUID differs: current=" + current.normalPropUuid + " target=" + targetUuid
      };
    }

    if (targetName && current.topName !== targetName) {
      return {
        yes: true,
        reason: "top-level model name differs: current=" + current.topName + " target=" + targetName
      };
    }

    if (targetName && current.propName !== targetName) {
      return {
        yes: true,
        reason: "property model title differs: current=" + current.propName + " target=" + targetName
      };
    }

    return { yes: false, reason: "current model matches library device" };
  }

  function copyUsefulDeviceProperties(other, device, supplierId) {
    other["Supplier"] = device.supplier || "LCSC";
    other["Supplier Part"] = supplierId;

    if (device.manufacturer) {
      other["Manufacturer"] = device.manufacturer;
    }

    if (device.manufacturerId) {
      other["Manufacturer Part"] = device.manufacturerId;
      other["Device"] = device.manufacturerId;
    }

    if (device.footprintUuid) {
      other["Footprint"] = device.footprintUuid;
    }

    if (device.footprintName) {
      other["Supplier Footprint"] = device.footprintName;
    }

    if (device.otherProperty) {
      var keys = [
        "LCSC Part Name",
        "JLCPCB Part Class",
        "Datasheet",
        "Description",
        "Value",
        "Tolerance",
        "Voltage Rating",
        "Temperature Coefficient",
        "Current Rating",
        "Operating Temperature",
        "Features",
        "Output Voltage",
        "Output Current",
        "Number of Pins",
        "Pitch",
        "Mounting Style"
      ];

      for (var i = 0; i < keys.length; i++) {
        var key = keys[i];
        if (
          device.otherProperty[key] !== undefined &&
          device.otherProperty[key] !== null &&
          device.otherProperty[key] !== ""
        ) {
          other[key] = device.otherProperty[key];
        }
      }
    }

    return other;
  }

  try {
    log("Script started");
    log("Scope: current PCB only");
    log("FORCE_UPDATE=" + FORCE_UPDATE);
    log("DRY_RUN=" + DRY_RUN);

    if (!eda.pcb_PrimitiveComponent) {
      throw new Error("eda.pcb_PrimitiveComponent not found");
    }

    if (!eda.pcb_PrimitiveComponent.getAllPrimitiveId) {
      throw new Error("eda.pcb_PrimitiveComponent.getAllPrimitiveId not found");
    }

    if (!eda.pcb_PrimitiveComponent.get) {
      throw new Error("eda.pcb_PrimitiveComponent.get not found");
    }

    if (!eda.pcb_PrimitiveComponent.modify) {
      throw new Error("eda.pcb_PrimitiveComponent.modify not found");
    }

    if (!eda.lib_Device || !eda.lib_Device.getByLcscIds) {
      throw new Error("eda.lib_Device.getByLcscIds not found");
    }

    var ids = await eda.pcb_PrimitiveComponent.getAllPrimitiveId();

    log("PCB components found: " + ids.length);

    var inspected = 0;
    var withSupplierId = 0;
    var alreadyOk = 0;
    var updated = 0;
    var wouldUpdate = 0;
    var noSupplierId = 0;
    var noDevice = 0;
    var noModel = 0;
    var failed = 0;

    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];

      try {
        inspected++;

        var pcb = await eda.pcb_PrimitiveComponent.get(id);
        var designator = pcb.designator || "";
        var supplierId = getSupplierId(pcb);

        if (!supplierId) {
          noSupplierId++;
          log("SKIP no supplierId designator=" + designator);
          continue;
        }

        withSupplierId++;

        var result = await eda.lib_Device.getByLcscIds(supplierId);
        var device = Array.isArray(result) ? result[0] : result;

        if (!device) {
          noDevice++;
          log("SKIP no library device designator=" + designator + " supplierId=" + supplierId);
          continue;
        }

        var modelUuid = device.model3DUuid || (device.otherProperty && device.otherProperty["3D Model"]) || "";
        var modelName = device.model3DName || (device.otherProperty && device.otherProperty["3D Model Title"]) || "";
        var libraryUuid = device.libraryUuid || "";

        if (!modelUuid || !modelName || !libraryUuid) {
          noModel++;
          log(
            "SKIP no usable model designator=" +
              designator +
              " supplierId=" +
              supplierId +
              " modelUuid=" +
              modelUuid +
              " modelName=" +
              modelName +
              " libraryUuid=" +
              libraryUuid
          );
          continue;
        }

        var decision = needsUpdate(pcb, device);

        if (!decision.yes) {
          alreadyOk++;
          log("OK designator=" + designator + " supplierId=" + supplierId + " model=" + modelName);
          continue;
        }

        var fullModelUuid = buildFullModelUuid(modelUuid, libraryUuid);
        var transform =
          (device.otherProperty && device.otherProperty["3D Model Transform"]) ||
          (pcb.otherProperty && pcb.otherProperty["3D Model Transform"]) ||
          "0,0,0,0,0,0,0,0,0";

        var other = pcb.otherProperty || {};

        other["3D Model"] = fullModelUuid;
        other["3D Model Title"] = modelName;
        other["3D Model Transform"] = transform;

        other = copyUsefulDeviceProperties(other, device, supplierId);

        var patch = {
          model3D: {
            libraryUuid: libraryUuid,
            uuid: fullModelUuid,
            name: modelName
          },
          supplier: device.supplier || "LCSC",
          supplierId: supplierId,
          manufacturer: device.manufacturer || pcb.manufacturer || "",
          manufacturerId: device.manufacturerId || pcb.manufacturerId || "",
          otherProperty: other
        };

        if (DRY_RUN) {
          wouldUpdate++;
          log(
            "WOULD_UPDATE designator=" +
              designator +
              " supplierId=" +
              supplierId +
              " reason=" +
              decision.reason +
              " targetModel=" +
              modelName +
              " targetUuid=" +
              fullModelUuid
          );
          continue;
        }

        await eda.pcb_PrimitiveComponent.modify(id, patch);

        updated++;

        log(
          "UPDATED designator=" +
            designator +
            " supplierId=" +
            supplierId +
            " reason=" +
            decision.reason +
            " model=" +
            modelName +
            " fullModelUuid=" +
            fullModelUuid
        );
      } catch (errOne) {
        failed++;
        log("FAILED id=" + id + " error=" + errOne.message, "error");
      }
    }

    log("Inspected: " + inspected);
    log("With supplierId: " + withSupplierId);
    log("Already OK: " + alreadyOk);
    log("Updated: " + updated);
    log("Would update: " + wouldUpdate);
    log("No supplierId: " + noSupplierId);
    log("No library device: " + noDevice);
    log("No usable model: " + noModel);
    log("Failed: " + failed);
    log("Script completed");

    toast("PCB 3D auto fix complete: " + updated + " updated, " + alreadyOk + " already OK.");
  } catch (err) {
    log("ERROR: " + err.message, "error");
    toast("PCB 3D auto fix failed. Check logs.", ESYS_ToastMessageType.ERROR);
  }
})();
