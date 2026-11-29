const descriptionFields = ["public", "private"];
const rollBonusLabel = /^system\.rollBonuses\.[^.]+\.[^.]+\.label$/;

function translateText(source, translation, fields) {
  const result = { ...source };
  for (const field of fields) {
    if (typeof source[field] === "string" && typeof translation?.[field] === "string") {
      result[field] = translation[field];
    }
  }
  return result;
}

function translateDescription(source, translation) {
  if (typeof source === "string") {
    return typeof translation === "string" ? translation : source;
  }
  if (!source || typeof source !== "object" || Array.isArray(source)) return source;
  return translateText(source, translation, descriptionFields);
}

function translateEffectLabels(changes, translations) {
  if (!Array.isArray(changes) || !translations) return changes;
  return changes.map(change => {
    if (!rollBonusLabel.test(change?.key)) return change;
    const label = translations[change.key];
    return typeof change.value === "string" && typeof label === "string"
      ? { ...change, value: label }
      : change;
  });
}

function translateAction(source, translation) {
  if (!source || !translation || typeof translation !== "object") return source;
  const result = translateText(source, translation, ["name", "description", "condition"]);

  if (Array.isArray(source.effects) && Array.isArray(translation.effects)) {
    result.effects = source.effects.map((effect, index) => {
      const text = translation.effects[index];
      if (!effect || !text) return effect;
      const localized = translateText(effect, text, ["name"]);
      if (effect.system && text.changes) {
        localized.system = {
          ...effect.system,
          changes: translateEffectLabels(effect.system.changes, text.changes)
        };
      }
      return localized;
    });
  }

  if (source.regionBehavior && translation.regionBehavior) {
    const behavior = source.regionBehavior;
    const localized = translateText(behavior, translation.regionBehavior, ["name"]);
    const action = translation.regionBehavior.system?.action;
    if (behavior.system?.action && action) {
      localized.system = {
        ...behavior.system,
        action: translateAction(behavior.system.action, action)
      };
    }
    result.regionBehavior = localized;
  }

  return result;
}

function translateActions(actions, translations) {
  if (!Array.isArray(actions) || !translations) return actions;
  return actions.map(action => {
    if (!action || !Object.hasOwn(translations, action.id)) return action;
    return translateAction(action, translations[action.id]);
  });
}

function translateActorDetail(source, translation) {
  if (!source || typeof source !== "object" || !translation) return source;
  const result = translateText(source, translation, ["name"]);
  if (source.system) {
    result.system = { ...source.system };
    if (translation.description !== undefined) {
      result.system.description = translateDescription(source.system.description, translation.description);
    }
    if (translation.actions) {
      result.system.actions = translateActions(source.system.actions, translation.actions);
    }
  }
  return result;
}

Hooks.once("babele.init", babele => {
  babele.register({
    module: "lang-pl-ember",
    lang: "pl",
    dir: "lang/pl/compendium"
  });
  babele.registerConverters({
    emberActions: translateActions,
    emberActorDetail: translateActorDetail,
    emberDescription: translateDescription,
    emberEffectLabels: translateEffectLabels
  });
});
