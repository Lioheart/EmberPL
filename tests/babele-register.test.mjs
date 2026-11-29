import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

let converters;
let registration;
vm.runInNewContext(readFileSync(new URL("../babele-register.js", import.meta.url), "utf8"), {
  Hooks: {
    once(event, callback) {
      assert.equal(event, "babele.init");
      callback({
        register(value) { registration = structuredClone(value); },
        registerConverters(value) { converters = value; }
      });
    }
  }
});

test("Ember registers its own Polish translations and converters", () => {
  assert.deepEqual(registration, { module: "lang-pl-ember", lang: "pl", dir: "lang/pl/compendium" });
  assert.deepEqual(Object.keys(converters).sort(), [
    "emberActions", "emberActorDetail", "emberDescription", "emberEffectLabels"
  ]);
});

test("an action's region behavior and effects translate only display fields", () => {
  const source = [
    {
      id: "armTrap",
      name: "Trap",
      condition: "The trap is armed.",
      cost: { action: 2 },
      effects: [{ name: "Marked", scope: 1, duration: { value: 2 } }],
      regionBehavior: {
        name: "Trigger trap",
        system: {
          events: ["tokenEnter"],
          frequency: "once",
          action: {
            id: "triggerTrap",
            name: "Trigger trap",
            description: "A blade strikes.",
            target: { scope: 1 },
            effects: [{ name: "Wound", statuses: ["bleeding"] }]
          }
        }
      }
    },
    { id: "otherTrap", name: "Trap", regionBehavior: null }
  ];
  const snapshot = structuredClone(source);
  const localized = structuredClone(converters.emberActions(source, {
    armTrap: {
      id: "badId",
      name: "Pułapka",
      condition: "Pułapka jest uzbrojona.",
      cost: { action: 5 },
      effects: [{ name: "Oznaczony", scope: 3, duration: { value: 9 } }],
      regionBehavior: {
        name: "Uruchom pułapkę",
        system: {
          events: ["tokenExit"],
          frequency: "every",
          action: {
            id: "badNestedId",
            name: "Uruchom pułapkę",
            description: "Ostrze uderza.",
            target: { scope: 3 },
            effects: [{ name: "Rana", statuses: ["blinded"] }]
          }
        }
      }
    }
  }));

  const behavior = localized[0].regionBehavior;
  assert.equal(localized[0].name, "Pułapka");
  assert.equal(localized[0].condition, "Pułapka jest uzbrojona.");
  assert.equal(localized[0].id, "armTrap");
  assert.deepEqual(localized[0].cost, snapshot[0].cost);
  assert.deepEqual(localized[0].effects, [{ name: "Oznaczony", scope: 1, duration: { value: 2 } }]);
  assert.equal(behavior.name, "Uruchom pułapkę");
  assert.deepEqual(behavior.system.events, ["tokenEnter"]);
  assert.equal(behavior.system.frequency, "once");
  assert.equal(behavior.system.action.id, "triggerTrap");
  assert.equal(behavior.system.action.name, "Uruchom pułapkę");
  assert.equal(behavior.system.action.description, "Ostrze uderza.");
  assert.deepEqual(behavior.system.action.target, { scope: 1 });
  assert.deepEqual(behavior.system.action.effects, [{ name: "Rana", statuses: ["bleeding"] }]);
  assert.deepEqual(localized[1], snapshot[1]);
  assert.deepEqual(source, snapshot);
});

test("effect changes localize bonus labels while preserving formulas and selectors", () => {
  const label = "system.rollBonuses.banes.sunlightWeakness.label";
  const number = "system.rollBonuses.banes.sunlightWeakness.number";
  const resistance = "system.traits.dr.value";
  const source = [
    { key: label, value: "Sunlight Weakness", type: "override" },
    { key: number, value: "1d4", type: "override" },
    { key: resistance, value: "piercing", type: "add" }
  ];
  const localized = structuredClone(converters.emberEffectLabels(source, {
    [label]: "Wrażliwość na słońce",
    [number]: "10d8",
    [resistance]: "kłute"
  }));
  assert.deepEqual(localized, [{ ...source[0], value: "Wrażliwość na słońce" }, source[1], source[2]]);
  assert.equal(source[0].value, "Sunlight Weakness");
});

test("description translation preserves the shape of Crucible item descriptions", () => {
  const source = { public: "Shared text", private: "GM text", other: "" };
  const result = structuredClone(converters.emberDescription(source, { public: "Opis", other: "Nadpisane" }));
  assert.deepEqual(result, { public: "Opis", private: "GM text", other: "" });
  assert.equal(converters.emberDescription("Shared text", { public: "Opis" }), "Shared text");
  assert.equal(converters.emberDescription("Shared text", "Opis"), "Opis");
  assert.equal(source.public, "Shared text");
});
