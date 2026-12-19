const ITEM_TYPE_MAP = { construction: 'construction', research: 'research', training: 'training', production: 'production', all: 'all' };
const DOME_RE = /^dome_(\w+)$/;
const BOOST_RE = /^boost_(\w+?)_(\w+)$/;
// 2026-05-19: dome packs (dome_pack_2 / 6 / 14) — shop-only bundles that
// grant N × dome_12h on purchase. Match early so they don't fall through
// to the generic "Dome 12h" mapping.
const DOME_PACK_RE = /^dome_pack_(\d+)$/;

export function tBuildingName(type, config, t) {
  const key = 'bld.' + type;
  const val = t(key);
  return val !== key ? val : (config?.name || type);
}

export function tBuildingDesc(type, config, t) {
  const key = 'bld.desc_' + type;
  const val = t(key);
  return val !== key ? val : (config?.description || '');
}

export function tHeroName(hero, t) {
  const key = 'hero.names.' + hero.id;
  const val = t(key);
  return val !== key ? val : hero.name;
}

export function tHeroDesc(hero, t) {
  const key = 'hero.desc.' + hero.id;
  const val = t(key);
  return val !== key ? val : hero.description;
}

export function tTechName(tech, t) {
  const key = 'tech.' + tech.id;
  const val = t(key);
  return val !== key ? val : tech.name;
}

export function tTechDesc(tech, t) {
  const key = 'tech.desc_' + tech.id;
  const val = t(key);
  return val !== key ? val : tech.description;
}

export function tItemName(itemId, cfg, t) {
  if (itemId === 'attack_ticket') {
    const val = t('item.attack_ticket');
    return val !== 'item.attack_ticket' ? val : 'Battle Permit';
  }
  // Спец-купол (dome_hard_*) — проверяем ДО DOME_RE, чтобы не свалиться в
  // generic «Купол». В магазине cfg={} → нужен i18n-ключ item.dome_hard_*.
  if (/^dome_hard_/.test(itemId)) {
    const key = 'item.' + itemId;
    const val = t(key);
    return val !== key ? val : (cfg?.name || itemId);
  }
  const pm = DOME_PACK_RE.exec(itemId);
  if (pm) {
    const key = 'item.' + itemId;
    const val = t(key);
    return val !== key ? val : (cfg?.name || itemId);
  }
  const dm = DOME_RE.exec(itemId);
  if (dm) {
    const key = 'item.dome_' + dm[1];
    const val = t(key);
    return val !== key ? val : cfg.name;
  }
  const bm = BOOST_RE.exec(itemId);
  if (bm) {
    const typeKey = 'item.type_' + bm[1];
    const tierKey = 'item.tier_' + bm[2];
    const typeName = t(typeKey);
    const tierName = t(tierKey);
    if (typeName !== typeKey && tierName !== tierKey) return typeName + ' ' + tierName;
  }
  const genKey = 'item.' + itemId;
  const genVal = t(genKey);
  if (genVal !== genKey) return genVal;
  return cfg?.name || itemId;
}

export function tTroopName(troopType, t) {
  const key = 'troops.' + troopType;
  const val = t(key);
  return val !== key ? val : troopType;
}

export function tFortressSub(subId, cfg, t) {
  const key = 'fortress.sub_' + subId;
  const val = t(key);
  return val !== key ? val : (cfg?.name || subId);
}

export function tFortressSubDesc(subId, cfg, t) {
  const key = 'fortress.sub_desc_' + subId;
  const val = t(key);
  return val !== key ? val : (cfg?.description || '');
}

export function tItemDesc(itemId, cfg, t) {
  if (itemId === 'attack_ticket') {
    const val = t('item.attack_ticket_desc');
    return val !== 'item.attack_ticket_desc' ? val : '+1 extra attack attempt for the day';
  }
  if (/^dome_hard_/.test(itemId)) {
    const key = 'item.' + itemId + '_desc';
    const val = t(key);
    return val !== key ? val : (cfg?.description || '');
  }
  const pm = DOME_PACK_RE.exec(itemId);
  if (pm) {
    const key = 'item.' + itemId + '_desc';
    const val = t(key);
    return val !== key ? val : (cfg?.description || '');
  }
  const dm = DOME_RE.exec(itemId);
  if (dm) {
    const tierKey = 'item.dome_' + dm[1];
    const tierName = t(tierKey);
    const time = tierName !== tierKey ? tierName.replace(/^(Dome|Купол|Kubbe|Cúpula|Domo)\s*/i, '') : dm[1];
    return t('item.dome_desc', { time });
  }
  const bm = BOOST_RE.exec(itemId);
  if (bm) {
    const typeKey = 'item.type_' + bm[1];
    const tierKey = 'item.tier_' + bm[2];
    const typeName = t(typeKey);
    const tierName = t(tierKey);
    if (typeName !== typeKey && tierName !== tierKey) {
      if (bm[1] === 'production') return t('item.prod_desc', { time: tierName });
      return t('item.speedup_desc', { type: typeName.toLowerCase(), time: tierName });
    }
  }
  const genDescKey = 'item.' + itemId + '_desc';
  const genDescVal = t(genDescKey);
  if (genDescVal !== genDescKey) return genDescVal;
  return cfg?.description || '';
}
