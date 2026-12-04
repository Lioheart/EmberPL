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

function translateEncounterTokens(groups, names) {
  if (!Array.isArray(groups) || !names) return groups;

  return groups.map(group => {
    if (!Array.isArray(group?.actors)) return group;

    const actors = group.actors.map(spawn => {
      const name = spawn?.tokenData?.name;
      if (typeof name !== "string" || !Object.hasOwn(names, name)) return spawn;
      const translated = names[name];
      if (typeof translated !== "string" || !translated) return spawn;
      return { ...spawn, tokenData: { ...spawn.tokenData, name: translated } };
    });
    return { ...group, actors };
  });
}

function translateActorEmbed(_actor, content, config) {
  if (!content?.matches?.(".block.actor")) return content;

  if (typeof config.label === "string" && config.label) {
    const name = content.querySelector("header h4 a.content-link")?.lastChild;
    const portrait = content.querySelector("img.portrait");
    if (name?.nodeType === Node.TEXT_NODE) name.textContent = config.label;
    if (portrait) portrait.alt = config.label;
  }

  const category = content.querySelector("header .category");
  if (category?.textContent === "Unknown Unknown") category.textContent = "Nieznany typ i archetyp";
  return content;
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
    emberEffectLabels: translateEffectLabels,
    emberEncounterTokens: translateEncounterTokens
  });
});

function localizeEnricher(id, localize) {
  const entry = CONFIG.TextEditor.enrichers.find(enricher => enricher.id === id);
  if (!entry) return;

  const original = entry.enricher;
  entry.enricher = async function (match, options) {
    const result = await original.call(this, match, options);
    localize(result, match);
    return result;
  };
}

Hooks.once("ready", () => {
  if (game.system.id !== "crucible" || game.i18n.lang !== "pl" || !game.modules.get("ember")?.active) return;

  CONFIG.Actor.embedHandlers ??= [];
  CONFIG.Actor.embedHandlers.push(translateActorEmbed);

  const reference = CONFIG.TextEditor.enrichers.find(enricher => enricher.id === "reference");
  if (reference) {
    CONFIG.TextEditor.enrichers.push({
      id: "emberNameLookup",
      pattern: /\[\[lookup @?name(?: (lowercase))?\]\](?:\{([^}]+)\})?/g,
      enricher: ([match, lowercase, fallback], options) => {
        const document = options.relativeTo;
        const owner = document?.documentName === "ActiveEffect" ? document.parent : document;
        const actor = owner?.parent?.documentName === "Actor" ? owner.parent : owner;
        const result = reference.enricher([match, "name", fallback], { ...options, relativeTo: actor });
        if (lowercase) result.textContent = result.textContent.toLocaleLowerCase("pl");
        return result;
      }
    });
  }

  const plural = new Intl.PluralRules("pl");
  localizeEnricher("emberAdvantage", (result, match) => {
    const amount = Number(match[1]);
    const count = Math.abs(amount);
    const rule = amount > 0 ? "boon" : "bane";
    if (!count || result?.dataset?.ruleId !== `dice.${rule}`) return;

    const group = amount > 0 ? "Boons" : "Banes";
    const english = count === 1 ? group.slice(0, -1) : group;
    if (result.textContent !== `+${count} ${english}`) return;

    const key = `DICE.${group}.${plural.select(count)}`;
    const label = game.i18n.localize(key);
    if (label !== key) result.textContent = `+${count} ${label.toLocaleLowerCase("pl")}`;
  });

  const eventTooltips = new Map([
    ["Event Completed", "Ukończono wydarzenie"],
    ["Event Not Completed", "Wydarzenie nieukończone"],
    ["Event Outcome Completed", "Osiągnięto wynik wydarzenia"],
    ["Event Outcome Not Completed", "Wynik wydarzenia nieosiągnięty"]
  ]);
  localizeEnricher("emberEventState", result => {
    const link = result?.querySelector?.("a.content-link[data-tooltip-text]");
    const translation = eventTooltips.get(link?.dataset.tooltipText);
    if (translation) link.dataset.tooltipText = translation;
  });

  const knowledgeLabels = new Map([
    ["abyssals", ["Abyssals", "Istoty Otchłani"]],
    ["leviathans", ["Leviathans", "Lewiatany"]]
  ]);
  localizeEnricher("crucibleKnowledge", result => {
    const labels = knowledgeLabels.get(result?.dataset?.knowledgeId);
    if (!labels) return;

    const [original, polish] = labels;
    const key = "ACTOR.KnowledgeSpecific";
    if (result.textContent === game.i18n.format(key, { knowledge: original })) {
      result.textContent = game.i18n.format(key, { knowledge: polish });
    }
  });

  // Ember 0.6.4 inserts these English prefixes independently of the translated compendium names.
  for (const [id, prefix, label] of [
    ["emberAncestry", "Ancestry: ", "Pochodzenie · "],
    ["emberCulture", "Culture: ", "Kultura · "],
    ["emberPath", "Path: ", "Ścieżka · "],
    ["emberAttunement", "Attunement: ", "Dostrojenie · "]
  ]) {
    localizeEnricher(id, result => {
      const text = result?.firstChild;
      if (text?.nodeType === Node.TEXT_NODE && text.textContent.startsWith(prefix)) {
        text.textContent = label + text.textContent.slice(prefix.length);
      }
    });
  }
});
