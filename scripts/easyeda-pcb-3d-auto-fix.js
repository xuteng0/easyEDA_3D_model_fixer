(async function () {
  var TAG = "[PCB 3D MODEL AND FOOTPRINT FIX]";
  var RUN_ID =
    Date.now().toString(36) +
    "-" +
    Math.floor(Math.random() * 100000).toString(36);

  /*
   * Number of components concurrently inspected and queried from the
   * JLCEDA library.
   *
   * PCB writes are applied sequentially to reduce document conflicts.
   */
  var CONCURRENCY = 8;

  /*
   * true:
   *   Refresh every resolvable 3D-model binding.
   *
   * false:
   *   Refresh only missing or mismatched 3D-model bindings.
   */
  var FORCE_MODEL_UPDATE = false;

  /*
   * Number of sequential writes attempted before declaring failure.
   */
  var MODIFY_RETRY_COUNT = 2;

  /*
   * Delay between failed modify attempts.
   */
  var MODIFY_RETRY_DELAY_MS = 150;

  /*
   * Retry policy for enumerating PCB primitives. This API can be
   * transiently unstable in JLCEDA sessions.
   */
  var LIST_RETRY_COUNT = 8;
  var LIST_RETRY_DELAY_MS = 180;

  /*
   * Workaround for stubborn components: write a known-valid temporary
   * model first, then write the target model.
   */
  var ENABLE_TOGGLE_REBIND = true;
  var TOGGLE_TEMP_MODEL_UUID = "e8033a7cb35143ffb28e3b81b2577ea0";

  function log(message, type) {
    type = type === "error" ? "error" : "info";

    try {
      if (
        typeof eda !== "undefined" &&
        eda.sys_Log &&
        eda.sys_Log.add
      ) {
        eda.sys_Log.add(TAG + " " + message, type);
      }
    } catch (e) { }

    try {
      console.log(TAG + " " + message);
    } catch (e) { }
  }

  function ensureRequiredApis() {
    if (
      typeof eda === "undefined" ||
      !eda.pcb_PrimitiveComponent
    ) {
      throw new Error(
        "eda.pcb_PrimitiveComponent not found"
      );
    }

    if (
      !eda.pcb_PrimitiveComponent
        .getAllPrimitiveId
    ) {
      throw new Error(
        "eda.pcb_PrimitiveComponent.getAllPrimitiveId not found"
      );
    }

    if (
      !eda.pcb_PrimitiveComponent.get
    ) {
      throw new Error(
        "eda.pcb_PrimitiveComponent.get not found"
      );
    }

    if (
      !eda.pcb_PrimitiveComponent.modify
    ) {
      throw new Error(
        "eda.pcb_PrimitiveComponent.modify not found"
      );
    }

    if (
      !eda.lib_Device ||
      !eda.lib_Device.getByLcscIds
    ) {
      throw new Error(
        "eda.lib_Device.getByLcscIds not found"
      );
    }
  }

  function toast(message, type) {
    try {
      if (
        typeof eda !== "undefined" &&
        eda.sys_ToastMessage &&
        typeof ESYS_ToastMessageType !== "undefined"
      ) {
        eda.sys_ToastMessage.showMessage(
          message,
          type || ESYS_ToastMessageType.INFO
        );
      }
    } catch (e) { }
  }

  function sleep(milliseconds) {
    return new Promise(function (resolve) {
      setTimeout(resolve, milliseconds);
    });
  }

  function formatError(error) {
    if (!error) {
      return "unknown error";
    }

    var message =
      error && error.message
        ? error.message
        : String(error);

    var stack =
      error && error.stack
        ? String(error.stack)
          .split("\n")
          .slice(0, 2)
          .join(" | ")
        : "";

    return stack
      ? message + " stack=" + stack
      : message;
  }

  function safeStringify(value) {
    try {
      return JSON.stringify(value);
    } catch (error) {
      return "[unserializable: " + formatError(error) + "]";
    }
  }

  function cloneObject(source) {
    var result = {};

    if (!source) {
      return result;
    }

    for (var key in source) {
      if (Object.prototype.hasOwnProperty.call(source, key)) {
        result[key] = source[key];
      }
    }

    return result;
  }

  function getOther(pcb) {
    return pcb && pcb.otherProperty
      ? pcb.otherProperty
      : {};
  }

  function getSupplierId(pcb) {
    var other = getOther(pcb);

    return (
      pcb.supplierId ||
      other["Supplier Part"] ||
      other["Supplier Part Number"] ||
      other["supplierId"] ||
      other["SupplierId"] ||
      other["LCSC"] ||
      other["LCSC Part"] ||
      other["LCSC Part Number"] ||
      other["JLCPCB Part"] ||
      other["JLCPCB Part Number"] ||
      ""
    );
  }

  function normaliseSupplierId(value) {
    if (!value) {
      return "";
    }

    var text = String(value).trim();
    var match = text.toUpperCase().match(/C\d+/);

    return match ? match[0] : text;
  }

  function normaliseModelUuid(value) {
    if (!value) {
      return "";
    }

    return String(value).split("|")[0].trim();
  }

  function buildFullModelUuid(modelUuid, libraryUuid) {
    if (!modelUuid) {
      return "";
    }

    var text = String(modelUuid).trim();

    if (text.indexOf("|") >= 0) {
      return text;
    }

    return text + "|" + String(libraryUuid).trim();
  }

  /*
   * Examples treated as internal identifiers:
   *
   * 2925dc05a76e4f3c9daf5ef412e5265d
   *
   * 2925dc05-a76e-4f3c-9daf-5ef412e5265d
   *
   * Values containing "|libraryUuid" are also treated as internal
   * identifiers when the part before "|" is a UUID.
   */
  function isLikelyInternalUuid(value) {
    if (!value) {
      return false;
    }

    var text = String(value).trim();

    if (!text) {
      return false;
    }

    var base = text.split("|")[0].trim();

    if (/^[0-9a-fA-F]{32}$/.test(base)) {
      return true;
    }

    if (
      /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(
        base
      )
    ) {
      return true;
    }

    return false;
  }

  function getDeviceOther(device) {
    return device && device.otherProperty
      ? device.otherProperty
      : {};
  }

  function buildModelBindingFields(
    modelUuid,
    libraryUuid,
    modelName,
    transform
  ) {
    var uuidBase = normaliseModelUuid(modelUuid);
    var libUuid = libraryUuid
      ? String(libraryUuid).trim()
      : "";
    var title = modelName || "";

    return {
      model3D: {
        libraryUuid: libUuid,
        uuid: uuidBase,
        name: title
      },
      otherModelUuid: buildFullModelUuid(
        uuidBase,
        libUuid
      ),
      otherModelTitle: title,
      otherModelTransform:
        transform || "0,0,0,0,0,0,0,0,0"
    };
  }

  function componentLabel(designator, supplierId) {
    return (
      "designator=" +
      (designator || "") +
      " supplierId=" +
      (supplierId || "")
    );
  }

  function updateLabel(update) {
    return componentLabel(
      update && update.designator,
      update && update.supplierId
    );
  }

  function getReadableFootprintName(device) {
    var other = getDeviceOther(device);

    var candidates = [
      device ? device.footprintName : "",
      other["Footprint Name"],
      other["Supplier Footprint"],
      other["Package"],
      other["Package Name"],
      other["PCB Footprint"],
      other["Footprint Title"]
    ];

    for (var i = 0; i < candidates.length; i++) {
      var candidate = candidates[i];

      if (
        candidate &&
        !isLikelyInternalUuid(candidate)
      ) {
        return String(candidate).trim();
      }
    }

    return "";
  }

  function getTargetModelInfo(device) {
    var other = getDeviceOther(device);

    return {
      modelUuid:
        (device && device.model3DUuid) ||
        other["3D Model"] ||
        "",

      modelName:
        (device && device.model3DName) ||
        other["3D Model Title"] ||
        "",

      libraryUuid:
        (device && device.libraryUuid) ||
        other["Library UUID"] ||
        ""
    };
  }

  function getCurrentModelInfo(pcb) {
    var other = getOther(pcb);

    var topUuid = "";
    var topName = "";

    if (pcb.model3D) {
      topUuid = pcb.model3D.uuid || "";
      topName = pcb.model3D.name || "";
    }

    var propertyUuid = other["3D Model"] || "";
    var propertyName = other["3D Model Title"] || "";

    return {
      topUuid: topUuid,
      topName: topName,
      propertyUuid: propertyUuid,
      propertyName: propertyName,
      normalTopUuid: normaliseModelUuid(topUuid),
      normalPropertyUuid: normaliseModelUuid(propertyUuid)
    };
  }

  function modelNeedsUpdate(pcb, device) {
    if (FORCE_MODEL_UPDATE) {
      return {
        yes: true,
        reason: "FORCE_MODEL_UPDATE"
      };
    }

    var current = getCurrentModelInfo(pcb);
    var target = getTargetModelInfo(device);

    var targetUuid = normaliseModelUuid(target.modelUuid);
    var targetName = target.modelName || "";

    if (!targetUuid) {
      return {
        yes: false,
        reason: "library device has no target model UUID"
      };
    }

    if (!current.topUuid && !current.propertyUuid) {
      return {
        yes: true,
        reason: "current 3D model is missing"
      };
    }

    if (!current.topUuid) {
      return {
        yes: true,
        reason: "top-level model3D binding is missing"
      };
    }

    if (!current.propertyUuid) {
      return {
        yes: true,
        reason: "3D Model property is missing"
      };
    }

    if (current.normalTopUuid !== targetUuid) {
      return {
        yes: true,
        reason:
          "top-level model UUID differs: current=" +
          current.normalTopUuid +
          " target=" +
          targetUuid
      };
    }

    if (current.normalPropertyUuid !== targetUuid) {
      return {
        yes: true,
        reason:
          "3D Model property UUID differs: current=" +
          current.normalPropertyUuid +
          " target=" +
          targetUuid
      };
    }

    if (
      targetName &&
      current.topName !== targetName
    ) {
      return {
        yes: true,
        reason:
          "top-level model name differs: current=" +
          current.topName +
          " target=" +
          targetName
      };
    }

    if (
      targetName &&
      current.propertyName !== targetName
    ) {
      return {
        yes: true,
        reason:
          "3D Model Title differs: current=" +
          current.propertyName +
          " target=" +
          targetName
      };
    }

    return {
      yes: false,
      reason: "current 3D model matches library device"
    };
  }

  function getFootprintRepair(pcb, device) {
    var other = getOther(pcb);
    var current = other["Footprint"] || "";
    var target = getReadableFootprintName(device);
    var libraryFootprintUuid =
      device && device.footprintUuid
        ? String(device.footprintUuid).trim()
        : "";

    if (!target) {
      return {
        yes: false,
        reason: "no readable library footprint name available",
        current: current,
        target: ""
      };
    }

    if (!current) {
      return {
        yes: true,
        reason: "Footprint property is missing",
        current: "",
        target: target
      };
    }

    if (isLikelyInternalUuid(current)) {
      return {
        yes: true,
        reason: "Footprint property contains an internal UUID",
        current: current,
        target: target
      };
    }

    if (
      libraryFootprintUuid &&
      String(current).trim() === libraryFootprintUuid
    ) {
      return {
        yes: true,
        reason: "Footprint property equals device.footprintUuid",
        current: current,
        target: target
      };
    }

    return {
      yes: false,
      reason: "existing readable footprint preserved",
      current: current,
      target: target
    };
  }

  async function findLibraryDevice(supplierId) {
    var result = null;

    try {
      result =
        await eda.lib_Device.getByLcscIds(supplierId);
    } catch (error) {
      throw new Error(
        "getByLcscIds failed supplierId=" +
        supplierId +
        " error=" +
        formatError(error)
      );
    }

    if (Array.isArray(result)) {
      return result.length > 0
        ? result[0]
        : null;
    }

    return result || null;
  }

  async function runConcurrent(
    items,
    concurrency,
    handler
  ) {
    var nextIndex = 0;
    var workerCount = Math.min(
      Math.max(1, concurrency),
      items.length
    );

    async function worker(workerNumber) {
      while (true) {
        var index = nextIndex;
        nextIndex++;

        if (index >= items.length) {
          return;
        }

        await handler(
          items[index],
          index,
          workerNumber
        );
      }
    }

    var workers = [];

    for (var i = 0; i < workerCount; i++) {
      workers.push(worker(i + 1));
    }

    await Promise.all(workers);
  }

  async function retryAsync(options) {
    var attempts = options.attempts;
    var delayMs = options.delayMs || 0;
    var action = options.action;
    var onRetry = options.onRetry;
    var label = options.label || "operation";

    var lastError = null;

    for (var i = 0; i < attempts; i++) {
      try {
        return await action(i);
      } catch (error) {
        lastError = error;

        if (onRetry) {
          onRetry(error, i, attempts);
        }

        if (i < attempts - 1 && delayMs > 0) {
          await sleep(delayMs);
        }
      }
    }

    throw new Error(
      label + " failed after retries: " + formatError(lastError)
    );
  }

  async function modifyWithRetry(id, patch) {
    try {
      await retryAsync({
        attempts: MODIFY_RETRY_COUNT + 1,
        delayMs: MODIFY_RETRY_DELAY_MS,
        label: "modify",
        action: async function () {
          await eda.pcb_PrimitiveComponent.modify(id, patch);
        },
        onRetry: function (error, attemptIndex, attempts) {
          log(
            "MODIFY_RETRY id=" +
            id +
            " attempt=" +
            (attemptIndex + 1) +
            "/" +
            attempts +
            " error=" +
            formatError(error),
            "error"
          );
        }
      });
    } catch (error) {
      throw new Error(
        "modify failed id=" + id + " error=" + formatError(error)
      );
    }
  }

  async function getAllPrimitiveIdsWithRetry() {
    return await retryAsync({
      attempts: LIST_RETRY_COUNT,
      delayMs: LIST_RETRY_DELAY_MS,
      label: "getAllPrimitiveId",
      action: async function () {
        var ids =
          await eda.pcb_PrimitiveComponent
            .getAllPrimitiveId();

        if (Array.isArray(ids)) {
          return ids;
        }

        throw new Error(
          "getAllPrimitiveId did not return an array"
        );
      },
      onRetry: function (error, attemptIndex, attempts) {
        log(
          "LIST_RETRY attempt=" +
          (attemptIndex + 1) +
          "/" +
          attempts +
          " error=" +
          formatError(error),
          "error"
        );
      }
    });
  }

  function readModelUuidFromPcb(pcb) {
    var topUuid = "";
    var propUuid = "";

    if (pcb && pcb.model3D) {
      topUuid = normaliseModelUuid(
        pcb.model3D.uuid
      );
    }

    var other = getOther(pcb);
    propUuid = normaliseModelUuid(
      other["3D Model"] ||
      other.model3D ||
      ""
    );

    return {
      topUuid: topUuid,
      propUuid: propUuid
    };
  }

  function buildTogglePatch(update, modelInfo, modelTitle) {
    var patch = cloneObject(update.patch || {});
    var other = cloneObject(
      (update.patch && update.patch.otherProperty) ||
      {}
    );

    var fields = buildModelBindingFields(
      modelInfo.uuid,
      modelInfo.libraryUuid,
      modelTitle || modelInfo.name || "",
      other["3D Model Transform"]
    );

    patch.model3D = fields.model3D;
    other["3D Model"] = fields.otherModelUuid;
    other["3D Model Title"] =
      fields.otherModelTitle;
    other["3D Model Transform"] =
      fields.otherModelTransform;

    patch.otherProperty = other;

    return patch;
  }

  async function applyWithOptionalToggle(update) {
    var targetPatch = update.patch;

    if (
      ENABLE_TOGGLE_REBIND &&
      update.updateModel
    ) {
      var targetModel =
        targetPatch && targetPatch.model3D
          ? targetPatch.model3D
          : null;

      if (
        targetModel &&
        targetModel.libraryUuid &&
        normaliseModelUuid(targetModel.uuid)
      ) {
        var tempRaw = null;

        try {
          tempRaw = await eda.lib_3DModel.get(
            TOGGLE_TEMP_MODEL_UUID
          );
        } catch (error) {
          log(
            "TOGGLE_SKIP designator=" +
            update.designator +
            " tempModel lookup failed: " +
            formatError(error),
            "error"
          );
        }

        if (
          tempRaw &&
          tempRaw.libraryUuid &&
          normaliseModelUuid(tempRaw.uuid)
        ) {
          var tempPatch = buildTogglePatch(
            update,
            {
              uuid: normaliseModelUuid(
                tempRaw.uuid
              ),
              libraryUuid:
                tempRaw.libraryUuid,
              name:
                tempRaw.name ||
                "TEMP_FORCE_REBIND"
            },
            "TEMP_FORCE_REBIND"
          );

          await modifyWithRetry(
            update.id,
            tempPatch
          );

          log(
            "TOGGLE_PHASE1 designator=" +
            update.designator
          );
        }
      }
    }

    await modifyWithRetry(update.id, targetPatch);

    if (update.updateModel) {
      var reread =
        await eda.pcb_PrimitiveComponent.get(
          update.id
        );
      var readback = readModelUuidFromPcb(reread);
      var targetUuid = normaliseModelUuid(
        targetPatch.model3D &&
        targetPatch.model3D.uuid
      );

      if (
        readback.topUuid !== targetUuid ||
        readback.propUuid !== targetUuid
      ) {
        throw new Error(
          "model readback mismatch target=" +
          targetUuid +
          " top=" +
          readback.topUuid +
          " prop=" +
          readback.propUuid
        );
      }
    }
  }

  function prepareComponentUpdate(id, pcb, device) {
    try {
      var designator = pcb.designator || "";
      var supplierId =
        normaliseSupplierId(getSupplierId(pcb));

      var modelDecision =
        modelNeedsUpdate(pcb, device);

      var footprintDecision =
        getFootprintRepair(pcb, device);

      var targetModel =
        getTargetModelInfo(device);

      var modelUuidBase =
        normaliseModelUuid(targetModel.modelUuid);

      var usableModel = Boolean(
        modelUuidBase &&
        isLikelyInternalUuid(modelUuidBase) &&
        targetModel.modelName &&
        targetModel.libraryUuid
      );

      var updateModel =
        modelDecision.yes &&
        usableModel;

      var updateFootprint =
        footprintDecision.yes;

      if (
        modelDecision.yes &&
        !usableModel
      ) {
        log(
          "MODEL_DATA_INVALID designator=" +
          designator +
          " supplierId=" +
          supplierId +
          " targetModel=" +
          safeStringify(targetModel)
        );
      }

      if (!updateModel && !updateFootprint) {
        return {
          id: id,
          designator: designator,
          supplierId: supplierId,
          changed: false,
          updateModel: false,
          updateFootprint: false,
          reason:
            "model=" +
            modelDecision.reason +
            "; footprint=" +
            footprintDecision.reason
        };
      }

      var originalOther = getOther(pcb);
      var other = cloneObject(originalOther);
      var patch = {};
      var reasons = [];

      /*
       * Remove metadata created by earlier broken versions.
       *
       * These fields are not needed for the model update and may expose
       * internal library UUIDs.
       */
      delete other["Supplier Footprint UUID"];
      delete other["Footprint UUID"];

      if (updateModel) {
        var deviceOther =
          getDeviceOther(device);

        var transform =
          deviceOther["3D Model Transform"] ||
          originalOther["3D Model Transform"] ||
          "0,0,0,0,0,0,0,0,0";

        var fields = buildModelBindingFields(
          targetModel.modelUuid,
          targetModel.libraryUuid,
          targetModel.modelName,
          transform
        );

        other["3D Model"] =
          fields.otherModelUuid;
        other["3D Model Title"] =
          fields.otherModelTitle;
        other["3D Model Transform"] =
          fields.otherModelTransform;

        patch.model3D = fields.model3D;

        reasons.push(
          "model: " + modelDecision.reason
        );
      }

      if (updateFootprint) {
        other["Footprint"] =
          footprintDecision.target;

        /*
         * Store only a readable footprint name.
         * Never store device.footprintUuid.
         */
        other["Supplier Footprint"] =
          footprintDecision.target;

        reasons.push(
          "footprint: " +
          footprintDecision.reason +
          " current=" +
          footprintDecision.current +
          " target=" +
          footprintDecision.target
        );
      }

      /*
       * Intentionally do not set:
       *
       * patch.supplier
       * patch.supplierId
       * patch.manufacturer
       * patch.manufacturerId
       * patch.footprintUuid
       *
       * Rewriting library-binding fields can cause JLCEDA to resolve the
       * footprint property back to an internal UUID.
       */
      patch.otherProperty = other;

      return {
        id: id,
        designator: designator,
        supplierId: supplierId,
        changed: true,
        updateModel: updateModel,
        updateFootprint: updateFootprint,
        patch: patch,
        reason: reasons.join("; ")
      };
    } catch (error) {
      throw new Error(
        "prepareComponentUpdate failed id=" +
        id +
        " designator=" +
        (pcb && pcb.designator
          ? pcb.designator
          : "") +
        " error=" +
        formatError(error)
      );
    }
  }

  try {
    // Main flow: validate APIs, prepare updates concurrently, then
    // apply PCB writes sequentially with readback verification.
    log("Script started runId=" + RUN_ID);
    log("Scope: current PCB only");
    log("CONCURRENCY=" + CONCURRENCY);
    log(
      "FORCE_MODEL_UPDATE=" +
      FORCE_MODEL_UPDATE
    );
    ensureRequiredApis();

    var ids =
      await getAllPrimitiveIdsWithRetry();

    log(
      "PCB components found: " +
      ids.length
    );

    var inspected = 0;
    var noSupplierId = 0;
    var noDevice = 0;
    var preparationFailed = 0;
    var alreadyOk = 0;

    var preparedUpdates = [];

    /*
     * Stage 1:
     *
     * Read components and query LCSC library records concurrently.
     * No PCB modifications occur in this stage.
     */
    await runConcurrent(
      ids,
      CONCURRENCY,
      async function (
        id,
        workerNumber
      ) {
        try {
          var pcb =
            await eda.pcb_PrimitiveComponent.get(
              id
            );

          inspected++;

          if (!pcb) {
            preparationFailed++;

            log(
              "PREPARE_FAILED id=" +
              id +
              " component not found",
              "error"
            );

            return;
          }

          var designator =
            pcb.designator || "";

          var supplierId =
            normaliseSupplierId(
              getSupplierId(pcb)
            );

          if (!supplierId) {
            noSupplierId++;

            log(
              "SKIP no supplierId designator=" +
              designator
            );

            return;
          }

          var device =
            await findLibraryDevice(
              supplierId
            );

          if (!device) {
            noDevice++;

            log(
              "SKIP no library device designator=" +
              designator +
              " supplierId=" +
              supplierId
            );

            return;
          }

          var prepared =
            prepareComponentUpdate(
              id,
              pcb,
              device
            );

          if (!prepared.changed) {
            alreadyOk++;

            log(
              "OK " +
              updateLabel(prepared) +
              " " +
              prepared.reason
            );

            return;
          }

          preparedUpdates.push(prepared);

          log(
            "PREPARED worker=" +
            workerNumber +
            " " +
            updateLabel(prepared) +
            " " +
            prepared.reason
          );
        } catch (error) {
          preparationFailed++;

          log(
            "PREPARE_FAILED id=" +
            id +
            " error=" +
            (
              error && error.message
                ? error.message
                : String(error)
            ),
            "error"
          );
        }
      }
    );

    log(
      "Prepared updates: " +
      preparedUpdates.length
    );

    var modified = 0;
    var modelUpdated = 0;
    var footprintFixed = 0;
    var modifyFailed = 0;

    /*
     * Stage 2:
     *
     * Apply updates sequentially. Concurrent document writes may
     * conflict inside JLCEDA.
     */
    for (
      var updateIndex = 0;
      updateIndex <
      preparedUpdates.length;
      updateIndex++
    ) {
      var update =
        preparedUpdates[updateIndex];

      try {
        await applyWithOptionalToggle(update);

        modified++;

        if (update.updateModel) {
          modelUpdated++;
        }

        if (update.updateFootprint) {
          footprintFixed++;
        }

        log(
          "MODIFIED " +
          updateLabel(update) +
          " " +
          update.reason
        );
      } catch (error) {
        modifyFailed++;

        log(
          "MODIFY_FAILED " +
          updateLabel(update) +
          " error=" +
          (
            error && error.message
              ? error.message
              : String(error)
          ),
          "error"
        );
      }
    }

    log("Inspected: " + inspected);
    log(
      "Prepared updates: " +
      preparedUpdates.length
    );
    log("Modified: " + modified);
    log(
      "3D models updated: " +
      modelUpdated
    );
    log(
      "Footprints repaired: " +
      footprintFixed
    );
    log("Already OK: " + alreadyOk);
    log(
      "No supplierId: " +
      noSupplierId
    );
    log(
      "No library device: " +
      noDevice
    );
    log(
      "Preparation failures: " +
      preparationFailed
    );
    log(
      "Modification failures: " +
      modifyFailed
    );
    log("Script completed runId=" + RUN_ID);

    toast(
      "Fix complete: " +
      modelUpdated +
      " models updated, " +
      footprintFixed +
      " footprints repaired."
    );
  } catch (error) {
    var errorMessage = formatError(error);

    log(
      "ERROR: " +
      errorMessage,
      "error"
    );

    try {
      toast(
        "PCB fix failed. Check logs.",
        ESYS_ToastMessageType.ERROR
      );
    } catch (toastError) { }
  }
})();