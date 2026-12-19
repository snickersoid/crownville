// ─────────────────────────────────────────────────────────────────────────────
// Hero artifacts (HoMM3-style). Each hero owns a set of equipment slots that
// unlock with hero level. Every artifact grants one or more stat bonuses that
// stack on top of the hero's base effects.
//
// Data shape:
//
//   player.heroes[heroId].artifacts = {
//     weapon:  'inst_uuid_1',
//     shield:  'inst_uuid_5',
//     helmet:  null,
//     ...
//   }
//
//   player.artifactInventory = [
//     { instanceId: 'inst_uuid_1', kind: 'sword_of_valor', acquiredAt: 123, source: 'drop|shop|admin|forge' },
//     ...
//   ]
//
// All runtime calculations rely on `getArtifactBonuses(hero, playerInventory,
// researchBonuses)` which returns the same shape as `getHeroBonuses` output
// so that the two can be summed trivially.
// ─────────────────────────────────────────────────────────────────────────────

// ── Slot definitions ──────────────────────────────────────────────────────────
// Order matters — this drives both the UI layout (left/right of portrait) and
// the unlock progression (minHeroLevel). 12 slots total, one slot unlocks per
// hero level, modelling HoMM3 progression but tied to our economy.
export const SLOT_DEFS = [
  { id: 'weapon',     name: 'Weapon',    icon: '⚔️', side: 'right', row: 0, minHeroLevel: 1 },
  { id: 'shield',     name: 'Shield',    icon: '🛡', side: 'left',  row: 0, minHeroLevel: 1 },
  { id: 'helmet',     name: 'Helmet',    icon: '⛑', side: 'right', row: 1, minHeroLevel: 2 },
  { id: 'chest',      name: 'Armor',     icon: '🥋', side: 'left',  row: 1, minHeroLevel: 3 },
  { id: 'cloak',      name: 'Cloak',     icon: '🧥', side: 'right', row: 2, minHeroLevel: 4 },
  { id: 'boots',      name: 'Boots',     icon: '🥾', side: 'left',  row: 2, minHeroLevel: 5 },
  { id: 'amulet',     name: 'Amulet',    icon: '📿', side: 'right', row: 3, minHeroLevel: 6 },
  { id: 'ring_left',  name: 'Ring (L)',  icon: '💍', side: 'left',  row: 3, minHeroLevel: 7 },
  { id: 'ring_right', name: 'Ring (R)',  icon: '💍', side: 'right', row: 4, minHeroLevel: 8 },
  { id: 'misc',       name: 'Trinket',   icon: '✨', side: 'left',  row: 4, minHeroLevel: 9 },
  { id: 'tome',       name: 'Tome',      icon: '📖', side: 'right', row: 5, minHeroLevel: 10 },
  { id: 'aura',       name: 'Aura',      icon: '🌟', side: 'left',  row: 5, minHeroLevel: 10 },
];

// Empty-slot emblem art (carved golden socket icons). Falls back to the emoji
// above if the image is missing. ring_left/ring_right share one emblem.
const SLOT_EMBLEM_IMG = {
  weapon: 'weapon', shield: 'shield', helmet: 'helmet', chest: 'chest',
  cloak: 'cloak', boots: 'boots', amulet: 'amulet',
  ring_left: 'ring', ring_right: 'ring', misc: 'misc', tome: 'tome', aura: 'aura',
};
for (const s of SLOT_DEFS) {
  const key = SLOT_EMBLEM_IMG[s.id];
  if (key) s.icon = `/uploads/slot_${key}.png`;
}

// ── Dedicated HydraNFT slots ─────────────────────────────────────────────────
// (Oleg 2026-08-30, REVERTED same day) — hero_wood briefly had its Shield +
// Armor(chest) slots replaced by two dedicated HydraNFT slots. Oleg disliked the
// custom HydraNFT slot art and asked to restore the standard Shield + Armor slots
// "как у всех". The set is now empty, so ALL heroes use the standard SLOT_DEFS.
// HydraNFT still equip into their natural slots on any hero (see /equip).
export const HYDRA_SLOT_HEROES = new Set([]);

// Oleg 2026-08-30: the two left slots must read as HydraNFT Shield / HydraNFT
// Armor (distinct labels, not a generic "HydraNFT" ×2). They still accept ONLY
// minted HydraNFT (any gradation); regular gear can't go in.
const HYDRA_SLOT_DEFS = [
  { id: 'hydra_a', name: 'HydraNFT Shield', icon: '/assets/hydranft.jpg', side: 'left', row: 0, minHeroLevel: 1, hydra: true, replaces: 'shield' },
  { id: 'hydra_b', name: 'HydraNFT Armor',  icon: '/assets/hydranft.jpg', side: 'left', row: 1, minHeroLevel: 3, hydra: true, replaces: 'chest' },
];

// Slot layout for a specific hero. Heroes in HYDRA_SLOT_HEROES get their
// shield/chest slots swapped for the HydraNFT slots (order/side/row preserved).
export function getSlotsForHero(heroId) {
  if (!HYDRA_SLOT_HEROES.has(heroId)) return SLOT_DEFS;
  return SLOT_DEFS.map((s) => HYDRA_SLOT_DEFS.find((h) => h.replaces === s.id) || s);
}

export const SLOT_BY_ID = Object.fromEntries([...SLOT_DEFS, ...HYDRA_SLOT_DEFS].map((s) => [s.id, s]));

// Returns the set of slot ids unlocked for a given hero instance (by level).
export function getUnlockedSlots(heroLevel = 1, heroId = null) {
  const lvl = Math.max(0, heroLevel);
  return getSlotsForHero(heroId).filter((s) => lvl >= s.minHeroLevel).map((s) => s.id);
}

// ── Rarity ────────────────────────────────────────────────────────────────────
// Forge input count lowered from 5 → 3 per beta roadmap Q3.2 to make
// crafting progression visible earlier; legendary still uses 0 (dropped
// only from high-end content).
export const RARITY = {
  common:    { order: 1, color: '#b0b6bd', name: 'Common',    mult: 1.0, forgeInputCount: 3 },
  uncommon:  { order: 2, color: '#5ad663', name: 'Uncommon',  mult: 1.5, forgeInputCount: 3 },
  rare:      { order: 3, color: '#5aa8ff', name: 'Rare',      mult: 2.0, forgeInputCount: 3 },
  epic:      { order: 4, color: '#c07cff', name: 'Epic',      mult: 3.0, forgeInputCount: 3 },
  legendary: { order: 5, color: '#ffa83a', name: 'Legendary', mult: 5.0, forgeInputCount: 0 },
};

// ── Artifact catalog ─────────────────────────────────────────────────────────
// Every artifact lives by "kind" (type id). Players own instances, each
// referring to a kind. Bonus types match the same keys used by
// `server/heroes.js` (atk_pct / def_pct / production_pct / market_commission_reduce
// / construction_speed_pct / train_speed_pct / building_hp_pct / building_def_pct).
//
// heroTypes: which kind of hero may equip this artifact.
//   ['combat']   — combat heroes only
//   ['resource'] — resource heroes only
//   ['any']      — any hero
//
// setId: optional — artifacts sharing setId grant an extra bonus when several
// are equipped simultaneously across the player's heroes (see SET_BONUSES).

export const ARTIFACT_CONFIG = {
  // ── WEAPON ────────────────────────────────────────────────────────────────
  rusty_sword: {
    kind: 'rusty_sword', name: 'Rusty Sword', slot: 'weapon', rarity: 'common',
    heroTypes: ['combat'], icon: '🗡',
    bonuses: [{ type: 'infantry_atk_pct', value: 3 }],
    setId: 'iron_legion',
  },
  steel_blade: {
    kind: 'steel_blade', name: 'Steel Blade', slot: 'weapon', rarity: 'uncommon',
    heroTypes: ['combat'], icon: '⚔️',
    bonuses: [{ type: 'infantry_atk_pct', value: 7 }, { type: 'archers_atk_pct', value: 3 }],
  },
  sword_of_valor: {
    kind: 'sword_of_valor', name: 'Sword of Valor', slot: 'weapon', rarity: 'rare',
    heroTypes: ['combat'], icon: '🗡️',
    bonuses: [{ type: 'all_troops_atk_pct', value: 10 }, { type: 'infantry_atk_pct', value: 5 }],
  },
  dragon_axe: {
    kind: 'dragon_axe', name: 'Dragonscale Axe', slot: 'weapon', rarity: 'epic',
    heroTypes: ['combat'], icon: '🪓',
    bonuses: [{ type: 'cavalry_atk_pct', value: 20 }, { type: 'catapults_atk_pct', value: 10 }],
    setId: 'dragon_set',
  },
  crown_scepter: {
    kind: 'crown_scepter', name: "King's Scepter", slot: 'weapon', rarity: 'legendary',
    heroTypes: ['combat'], icon: '👑',
    bonuses: [{ type: 'all_troops_atk_pct', value: 25 }, { type: 'building_def_pct', value: 15 }],
    setId: 'crown_set',
  },
  // Fair season grand prize — real Telegram Gift for the winner. Not equippable,
  // not tradable, not forgeable. At most one drops per fair season (~1/100k spins).
  telegram_gift_blades: {
    kind: 'telegram_gift_blades',
    name: 'Chill Flame',
    slot: 'misc',
    rarity: 'legendary',
    heroTypes: [],
    icon: '/uploads/artifact_gift_chillflame_212707.png',
    bonuses: [],
    giftPrize: true,
    giftUrl: 'https://t.me/nft/ChillFlame-212707',
    nonTradable: true,
    nonEquipable: true,
  },

  farmers_scythe: {
    kind: 'farmers_scythe', name: "Farmer's Scythe", slot: 'weapon', rarity: 'common',
    heroTypes: ['resource'], icon: '🌾',
    bonuses: [{ type: 'food_production_pct', value: 5 }],
  },
  miners_pickaxe: {
    kind: 'miners_pickaxe', name: "Miner's Pickaxe", slot: 'weapon', rarity: 'uncommon',
    heroTypes: ['resource'], icon: '⛏',
    bonuses: [{ type: 'ore_production_pct', value: 12 }, { type: 'ore_per_worker_pct', value: 5 }],
  },
  woodcutters_axe: {
    kind: 'woodcutters_axe', name: "Woodcutter's Axe", slot: 'weapon', rarity: 'rare',
    heroTypes: ['resource'], icon: '🪓',
    bonuses: [{ type: 'wood_production_pct', value: 18 }, { type: 'wood_per_worker_pct', value: 8 }],
  },
  merchants_scales: {
    kind: 'merchants_scales', name: "Merchant's Scales", slot: 'weapon', rarity: 'epic',
    heroTypes: ['resource'], icon: '⚖️',
    bonuses: [{ type: 'gold_production_pct', value: 22 }, { type: 'market_commission_reduce', value: 1.5 }],
    setId: 'merchant_set',
  },
  stewards_staff: {
    kind: 'stewards_staff', name: "Steward's Staff", slot: 'weapon', rarity: 'legendary',
    heroTypes: ['resource'], icon: '🪄',
    bonuses: [{ type: 'all_production_pct', value: 15 }, { type: 'construction_speed_pct', value: 10 }],
    setId: 'crown_set',
  },

  // ── SHIELD ────────────────────────────────────────────────────────────────
  // 2026-05-07 Lulu — common/uncommon shields opened to `any` heroes so
  // resource heroes can fill the slot too. Bonuses are global troop stats,
  // not hero-personal, so equipping on a resource hero is balance-neutral.
  // Rare+ shields stay combat-only as specialized late-game gear.
  wooden_shield: {
    kind: 'wooden_shield', name: 'Wooden Shield', slot: 'shield', rarity: 'common',
    heroTypes: ['any'], icon: '🛡',
    bonuses: [{ type: 'infantry_def_pct', value: 3 }],
    setId: 'iron_legion',
  },
  iron_shield: {
    kind: 'iron_shield', name: 'Iron Shield', slot: 'shield', rarity: 'uncommon',
    heroTypes: ['any'], icon: '🛡',
    bonuses: [{ type: 'all_troops_def_pct', value: 6 }],
  },
  tower_shield: {
    kind: 'tower_shield', name: 'Tower Shield', slot: 'shield', rarity: 'rare',
    heroTypes: ['combat'], icon: '🛡',
    bonuses: [{ type: 'all_troops_def_pct', value: 12 }, { type: 'building_def_pct', value: 5 }],
  },
  dragonscale_aegis: {
    kind: 'dragonscale_aegis', name: 'Dragonscale Aegis', slot: 'shield', rarity: 'epic',
    heroTypes: ['combat'], icon: '🛡',
    bonuses: [{ type: 'all_troops_def_pct', value: 20 }, { type: 'building_hp_pct', value: 10 }],
    setId: 'dragon_set',
  },
  crown_shield: {
    kind: 'crown_shield', name: 'Shield of the Crown', slot: 'shield', rarity: 'legendary',
    heroTypes: ['combat'], icon: '🛡',
    bonuses: [{ type: 'all_troops_def_pct', value: 28 }, { type: 'building_hp_pct', value: 18 }],
    setId: 'crown_set',
  },

  // ── HELMET ────────────────────────────────────────────────────────────────
  leather_cap: {
    kind: 'leather_cap', name: 'Leather Cap', slot: 'helmet', rarity: 'common',
    heroTypes: ['any'], icon: '⛑',
    bonuses: [{ type: 'all_troops_def_pct', value: 2 }],
  },
  knight_helm: {
    kind: 'knight_helm', name: 'Knight Helm', slot: 'helmet', rarity: 'uncommon',
    heroTypes: ['combat'], icon: '⛑',
    bonuses: [{ type: 'all_troops_def_pct', value: 5 }, { type: 'building_def_pct', value: 3 }],
    setId: 'iron_legion',
  },
  visor_of_kings: {
    kind: 'visor_of_kings', name: 'Visor of Kings', slot: 'helmet', rarity: 'rare',
    heroTypes: ['combat'], icon: '⛑',
    bonuses: [{ type: 'all_troops_def_pct', value: 10 }, { type: 'building_def_pct', value: 7 }],
  },
  dragon_crown: {
    kind: 'dragon_crown', name: 'Dragon Crown', slot: 'helmet', rarity: 'epic',
    heroTypes: ['combat'], icon: '👑',
    bonuses: [{ type: 'all_troops_atk_pct', value: 12 }, { type: 'all_troops_def_pct', value: 12 }],
    setId: 'dragon_set',
  },
  crown_of_valor: {
    kind: 'crown_of_valor', name: 'Crown of Valor', slot: 'helmet', rarity: 'legendary',
    heroTypes: ['any'], icon: '👑',
    bonuses: [{ type: 'all_troops_atk_pct', value: 10 }, { type: 'all_troops_def_pct', value: 10 }, { type: 'all_production_pct', value: 5 }],
    setId: 'crown_set',
  },

  // ── CHEST ─────────────────────────────────────────────────────────────────
  leather_vest: {
    kind: 'leather_vest', name: 'Leather Vest', slot: 'chest', rarity: 'common',
    heroTypes: ['any'], icon: '🥋',
    bonuses: [{ type: 'all_troops_def_pct', value: 2 }],
  },
  // 2026-05-07 Lulu — uncommon chest opened to `any` heroes; same logic as
  // shields above. Resource heroes were stuck with only the common
  // `leather_vest` previously. Rare+ stays combat-only.
  chainmail: {
    kind: 'chainmail', name: 'Chainmail', slot: 'chest', rarity: 'uncommon',
    heroTypes: ['any'], icon: '🥋',
    bonuses: [{ type: 'all_troops_def_pct', value: 5 }],
    setId: 'iron_legion',
  },
  plate_armor: {
    kind: 'plate_armor', name: 'Plate Armor', slot: 'chest', rarity: 'rare',
    heroTypes: ['combat'], icon: '🥋',
    bonuses: [{ type: 'all_troops_def_pct', value: 10 }, { type: 'building_def_pct', value: 5 }],
  },
  dragonscale_cuirass: {
    kind: 'dragonscale_cuirass', name: 'Dragonscale Cuirass', slot: 'chest', rarity: 'epic',
    heroTypes: ['combat'], icon: '🥋',
    bonuses: [{ type: 'all_troops_def_pct', value: 15 }, { type: 'building_hp_pct', value: 12 }],
    setId: 'dragon_set',
  },
  royal_breastplate: {
    kind: 'royal_breastplate', name: 'Royal Breastplate', slot: 'chest', rarity: 'legendary',
    heroTypes: ['combat'], icon: '🥋',
    bonuses: [{ type: 'all_troops_def_pct', value: 20 }, { type: 'building_hp_pct', value: 15 }, { type: 'all_troops_atk_pct', value: 8 }],
    setId: 'crown_set',
  },

  // ── CLOAK ─────────────────────────────────────────────────────────────────
  travelers_cloak: {
    kind: 'travelers_cloak', name: "Traveler's Cloak", slot: 'cloak', rarity: 'common',
    heroTypes: ['any'], icon: '🧥',
    bonuses: [{ type: 'construction_speed_pct', value: 3 }],
  },
  mages_cloak: {
    kind: 'mages_cloak', name: "Mage's Cloak", slot: 'cloak', rarity: 'uncommon',
    heroTypes: ['any'], icon: '🧥',
    bonuses: [{ type: 'construction_speed_pct', value: 5 }, { type: 'train_speed_pct', value: 5 }],
  },
  cloak_of_shadows: {
    kind: 'cloak_of_shadows', name: 'Cloak of Shadows', slot: 'cloak', rarity: 'rare',
    heroTypes: ['combat'], icon: '🧥',
    bonuses: [{ type: 'cavalry_atk_pct', value: 12 }, { type: 'catapults_atk_pct', value: 6 }],
  },
  wyvern_cloak: {
    kind: 'wyvern_cloak', name: 'Wyvern Cloak', slot: 'cloak', rarity: 'epic',
    heroTypes: ['any'], icon: '🧥',
    bonuses: [{ type: 'all_production_pct', value: 12 }, { type: 'construction_speed_pct', value: 8 }],
  },
  crown_cloak: {
    kind: 'crown_cloak', name: 'Cloak of the Crown', slot: 'cloak', rarity: 'legendary',
    heroTypes: ['any'], icon: '🧥',
    bonuses: [{ type: 'all_troops_atk_pct', value: 12 }, { type: 'all_production_pct', value: 12 }],
    setId: 'crown_set',
  },

  // ── AMULET ────────────────────────────────────────────────────────────────
  copper_charm: {
    kind: 'copper_charm', name: 'Copper Charm', slot: 'amulet', rarity: 'common',
    heroTypes: ['any'], icon: '📿',
    bonuses: [{ type: 'all_production_pct', value: 2 }],
  },
  silver_amulet: {
    kind: 'silver_amulet', name: 'Silver Amulet', slot: 'amulet', rarity: 'uncommon',
    heroTypes: ['any'], icon: '📿',
    bonuses: [{ type: 'all_production_pct', value: 5 }],
  },
  runic_pendant: {
    kind: 'runic_pendant', name: 'Runic Pendant', slot: 'amulet', rarity: 'rare',
    heroTypes: ['any'], icon: '📿',
    bonuses: [{ type: 'all_production_pct', value: 10 }],
  },
  dragon_eye: {
    kind: 'dragon_eye', name: 'Eye of the Dragon', slot: 'amulet', rarity: 'epic',
    heroTypes: ['any'], icon: '👁',
    bonuses: [{ type: 'all_production_pct', value: 12 }, { type: 'all_troops_atk_pct', value: 8 }],
    setId: 'dragon_set',
  },
  amulet_of_kings: {
    kind: 'amulet_of_kings', name: 'Amulet of Kings', slot: 'amulet', rarity: 'legendary',
    heroTypes: ['any'], icon: '📿',
    bonuses: [{ type: 'all_production_pct', value: 18 }, { type: 'all_troops_atk_pct', value: 10 }],
    setId: 'royal_set',
  },

  // ── BOOTS ─────────────────────────────────────────────────────────────────
  travelers_boots: {
    kind: 'travelers_boots', name: "Traveler's Boots", slot: 'boots', rarity: 'common',
    heroTypes: ['any'], icon: '🥾',
    bonuses: [{ type: 'construction_speed_pct', value: 3 }],
    setId: 'iron_legion',
  },
  swift_boots: {
    kind: 'swift_boots', name: 'Swift Boots', slot: 'boots', rarity: 'uncommon',
    heroTypes: ['any'], icon: '🥾',
    bonuses: [{ type: 'construction_speed_pct', value: 6 }, { type: 'train_speed_pct', value: 4 }],
  },
  boots_of_haste: {
    kind: 'boots_of_haste', name: 'Boots of Haste', slot: 'boots', rarity: 'rare',
    heroTypes: ['any'], icon: '🥾',
    bonuses: [{ type: 'train_speed_pct', value: 12 }],
  },
  wyvernwalker: {
    kind: 'wyvernwalker', name: 'Wyvernwalker', slot: 'boots', rarity: 'epic',
    heroTypes: ['any'], icon: '🥾',
    bonuses: [{ type: 'train_speed_pct', value: 15 }, { type: 'construction_speed_pct', value: 10 }],
  },
  crown_boots: {
    kind: 'crown_boots', name: 'Boots of the Crown', slot: 'boots', rarity: 'legendary',
    heroTypes: ['any'], icon: '🥾',
    bonuses: [{ type: 'train_speed_pct', value: 18 }, { type: 'construction_speed_pct', value: 15 }],
  },

  // ── RING (fits both ring_left and ring_right) ─────────────────────────────
  copper_ring: {
    kind: 'copper_ring', name: 'Copper Ring', slot: ['ring_left', 'ring_right'], rarity: 'common',
    heroTypes: ['any'], icon: '💍',
    bonuses: [{ type: 'gold_production_pct', value: 2 }],
  },
  silver_ring: {
    kind: 'silver_ring', name: 'Silver Ring', slot: ['ring_left', 'ring_right'], rarity: 'uncommon',
    heroTypes: ['any'], icon: '💍',
    bonuses: [{ type: 'gold_production_pct', value: 5 }],
  },
  goldband: {
    kind: 'goldband', name: 'Goldband', slot: ['ring_left', 'ring_right'], rarity: 'rare',
    heroTypes: ['any'], icon: '💍',
    bonuses: [{ type: 'gold_production_pct', value: 10 }, { type: 'market_commission_reduce', value: 0.7 }],
    setId: 'merchant_set',
  },
  royal_signet: {
    kind: 'royal_signet', name: 'Royal Signet', slot: ['ring_left', 'ring_right'], rarity: 'epic',
    heroTypes: ['any'], icon: '💍',
    bonuses: [{ type: 'gold_production_pct', value: 15 }, { type: 'market_commission_reduce', value: 1.2 }],
    setId: 'merchant_set',
  },
  ring_of_kings: {
    kind: 'ring_of_kings', name: 'Ring of Kings', slot: ['ring_left', 'ring_right'], rarity: 'legendary',
    heroTypes: ['any'], icon: '💍',
    bonuses: [{ type: 'all_production_pct', value: 15 }, { type: 'market_commission_reduce', value: 1.5 }],
    setId: 'royal_set',
  },

  // ── MISC ──────────────────────────────────────────────────────────────────
  lucky_coin: {
    kind: 'lucky_coin', name: 'Lucky Coin', slot: 'misc', rarity: 'common',
    heroTypes: ['any'], icon: '🪙',
    bonuses: [{ type: 'gold_production_pct', value: 3 }],
  },
  trade_seal: {
    kind: 'trade_seal', name: 'Trade Seal', slot: 'misc', rarity: 'rare',
    heroTypes: ['any'], icon: '📜',
    bonuses: [{ type: 'all_production_pct', value: 7 }, { type: 'market_commission_reduce', value: 1 }],
    setId: 'merchant_set',
  },
  crown_seal: {
    kind: 'crown_seal', name: 'Seal of the Crown', slot: 'misc', rarity: 'legendary',
    heroTypes: ['any'], icon: '📜',
    bonuses: [{ type: 'all_production_pct', value: 12 }, { type: 'all_troops_atk_pct', value: 8 }],
  },

  // ── TOME ──────────────────────────────────────────────────────────────────
  basic_tome: {
    kind: 'basic_tome', name: 'Apprentice Tome', slot: 'tome', rarity: 'common',
    heroTypes: ['any'], icon: '📕',
    bonuses: [{ type: 'construction_speed_pct', value: 3 }, { type: 'train_speed_pct', value: 3 }],
  },
  arcane_tome: {
    kind: 'arcane_tome', name: 'Arcane Tome', slot: 'tome', rarity: 'rare',
    heroTypes: ['any'], icon: '📘',
    bonuses: [{ type: 'construction_speed_pct', value: 10 }, { type: 'train_speed_pct', value: 10 }],
  },
  tome_of_kings: {
    kind: 'tome_of_kings', name: 'Tome of Kings', slot: 'tome', rarity: 'legendary',
    heroTypes: ['any'], icon: '📔',
    bonuses: [{ type: 'construction_speed_pct', value: 18 }, { type: 'train_speed_pct', value: 18 }, { type: 'all_production_pct', value: 8 }],
    setId: 'royal_set',
  },

  // ── AURA ──────────────────────────────────────────────────────────────────
  calm_aura: {
    kind: 'calm_aura', name: 'Aura of Calm', slot: 'aura', rarity: 'rare',
    heroTypes: ['any'], icon: '🌀',
    bonuses: [{ type: 'all_production_pct', value: 5 }, { type: 'all_troops_atk_pct', value: 5 }, { type: 'all_troops_def_pct', value: 5 }],
  },
  warlord_aura: {
    kind: 'warlord_aura', name: 'Warlord Aura', slot: 'aura', rarity: 'epic',
    heroTypes: ['combat'], icon: '🔥',
    bonuses: [{ type: 'all_troops_atk_pct', value: 10 }, { type: 'all_troops_def_pct', value: 10 }],
  },
  crown_aura: {
    kind: 'crown_aura', name: 'Aura of the Crown', slot: 'aura', rarity: 'legendary',
    heroTypes: ['any'], icon: '🌟',
    bonuses: [
      { type: 'all_production_pct', value: 12 },
      { type: 'all_troops_atk_pct', value: 12 },
      { type: 'all_troops_def_pct', value: 12 },
      { type: 'building_hp_pct', value: 10 },
    ],
    setId: 'royal_set',
  },
};

// Attach generated artwork: every artifact kind has a rendered icon at
// /uploads/artifact_<kind>.png (background removed, optimized). Kinds that
// already point at an image (e.g. the Telegram-gift prize) keep their path.
// Falls back to the emoji set above only if the file is missing on disk.
for (const [kind, art] of Object.entries(ARTIFACT_CONFIG)) {
  if (art.icon && (art.icon.startsWith('/uploads/') || art.icon.startsWith('http'))) continue;
  art.icon = `/uploads/artifact_${kind}.png`;
}

// ── Sets ─────────────────────────────────────────────────────────────────────
// Whenever the player has N pieces of a set equipped across any of their
// heroes, the listed bonuses are applied globally (they add to the player's
// hero bonuses bag).
export const SET_BONUSES = {
  iron_legion: {
    name: 'Iron Legion',
    description: 'Battle-worn gear of the old guard.',
    stages: [
      { pieces: 3, bonuses: [{ type: 'all_troops_atk_pct', value: 3 }, { type: 'all_troops_def_pct', value: 3 }] },
      { pieces: 5, bonuses: [{ type: 'all_troops_atk_pct', value: 5 }, { type: 'all_troops_def_pct', value: 5 }, { type: 'building_hp_pct', value: 3 }] },
    ],
  },
  dragon_set: {
    name: 'Dragonscale Regalia',
    description: 'Relics of the last dragon.',
    stages: [
      { pieces: 2, bonuses: [{ type: 'all_troops_atk_pct', value: 5 }] },
      { pieces: 4, bonuses: [{ type: 'all_troops_atk_pct', value: 10 }, { type: 'all_troops_def_pct', value: 5 }, { type: 'building_hp_pct', value: 5 }] },
    ],
  },
  merchant_set: {
    name: 'Merchant Guild',
    description: 'Tokens of mercantile power.',
    stages: [
      { pieces: 2, bonuses: [{ type: 'gold_production_pct', value: 5 }, { type: 'market_commission_reduce', value: 0.5 }] },
      { pieces: 4, bonuses: [{ type: 'gold_production_pct', value: 10 }, { type: 'market_commission_reduce', value: 1 }] },
    ],
  },
  royal_set: {
    name: 'Royal Regalia',
    description: 'Insignia of sovereign power.',
    stages: [
      { pieces: 2, bonuses: [{ type: 'all_production_pct', value: 5 }] },
      { pieces: 3, bonuses: [{ type: 'all_production_pct', value: 10 }, { type: 'all_troops_atk_pct', value: 5 }, { type: 'market_commission_reduce', value: 1 }] },
    ],
  },
  crown_set: {
    name: 'Crown of Crownville',
    description: 'The ultimate set — assembled only once.',
    stages: [
      { pieces: 3, bonuses: [{ type: 'all_production_pct', value: 10 }, { type: 'all_troops_atk_pct', value: 10 }, { type: 'all_troops_def_pct', value: 10 }] },
      { pieces: 5, bonuses: [{ type: 'all_production_pct', value: 20 }, { type: 'all_troops_atk_pct', value: 20 }, { type: 'all_troops_def_pct', value: 20 }, { type: 'building_hp_pct', value: 15 }] },
    ],
  },
};

// ── Shop prices ──────────────────────────────────────────────────────────────
// Players can buy baseline artifacts for resources/TON. Higher rarities cost
// exponentially more; legendary tier is NOT sold (drop/forge/NFT only).
export const SHOP_PRICES = {
  // Resource prices x100 vs the initial test tuning — testers (Філіппос
  // 2026-04-23 "ну он и там забыл пару 00 приписать) а так да очень
  // дешево а бустят очень сильно") reported the shop undercut the forge
  // by orders of magnitude.
  common:    { resources: { gold: 100000,  food: 50000,   wood: 20000,  ore: 20000 },  ton: 0 },
  uncommon:  { resources: { gold: 500000,  food: 250000,  wood: 150000, ore: 150000 }, ton: 0 },
  rare:      { resources: { gold: 2500000, food: 1500000, wood: 800000, ore: 800000 }, ton: 0.5 },
  // Epic price tripled (3 → 9 TON) on 2026-05-05 — current shop bonuses
  // are at 25% scale (NFT module not shipped yet) but epics still trade
  // at the same TON cost as a forge attempt; we want shop epics to feel
  // like a deliberate purchase, not a casual click.
  epic:      { resources: { gold: 0,       food: 0,       wood: 0,      ore: 0 },      ton: 9 },
  legendary: null, // not sold
};

// ── Helpers ──────────────────────────────────────────────────────────────────
export function getArtifactByKind(kind) {
  return ARTIFACT_CONFIG[kind] || null;
}

/** Season / promo prizes — cannot trade, equip, forge or burn. */
export function isProtectedPrizeArtifact(kind) {
  const art = ARTIFACT_CONFIG[kind];
  return !!(art?.giftPrize || art?.nonTradable || art?.nonEquipable);
}

export function isSlotCompatible(artifactKind, slotId) {
  const art = ARTIFACT_CONFIG[artifactKind];
  if (!art) return false;
  if (Array.isArray(art.slot)) return art.slot.includes(slotId);
  return art.slot === slotId;
}

export function isHeroCompatible(artifactKind, heroType /* 'combat'|'resource' */) {
  const art = ARTIFACT_CONFIG[artifactKind];
  if (!art) return false;
  if (art.heroTypes.includes('any')) return true;
  return art.heroTypes.includes(heroType);
}

// ── Bonus aggregation ────────────────────────────────────────────────────────
// Returns a bonuses bag shaped exactly like `getHeroBonuses` output.
// `rumesmithingPct` is the extra % mult applied to artifact bonuses from the
// `runesmithing` research node (0-15).
export function sumBonuses(bonusesBag, list, mult = 1) {
  if (!list) return;
  for (const { type, value } of list) {
    bonusesBag[type] = (bonusesBag[type] || 0) + value * mult;
  }
}

// Global multiplier applied to ALL artifact and set bonuses. Configured via
// `ARTIFACT_POWER_MULT` env (default 1.0). During the transition-week rollout
// before the NFT module ships we run at 0.25 so artifacts feel present but
// don't overshadow base gameplay; after NFT launch we flip this to 1.0 and
// existing equipped items automatically return to full strength.
export function getArtifactPowerMult() {
  const raw = Number(process.env.ARTIFACT_POWER_MULT);
  if (!Number.isFinite(raw) || raw < 0) return 1;
  return raw;
}

// HydraNFT «аура» (Oleg 2026-08-10): апекс-артефакт. Сверх бонусов градации даёт
// огромный БОЕВОЙ бонус ко всем войскам и укреплениям, масштабируемый уровнем
// героя (полная сила на лвл 10) — чтобы герой 10 уровня с HydraNFT был
// практически неуязвим. Значения в процентах, складываются в те же множители
// atk/def/hp войск и hp/def зданий, что и остальные бонусы.
// HydraNFT per-type (Oleg 2026-08-29): each gradation adds EXACTLY the stats
// recorded in its NFT metadata (hydra-types.json), not one flat identical aura.
// Base = the legendary at 100%; the "aura" scales that same per-type profile up
// to full strength on a level-10 hero (x HYDRA_AURA_FACTOR). So types really differ.
const HYDRA_AURA_FACTOR = 10;
export const HYDRA_TYPE_META = {
  crown_scepter:     [{ type: 'all_troops_atk_pct', value: 25 }, { type: 'building_def_pct', value: 15 }],
  stewards_staff:    [{ type: 'all_production_pct', value: 15 }, { type: 'construction_speed_pct', value: 10 }],
  tome_of_kings:     [{ type: 'construction_speed_pct', value: 18 }, { type: 'train_speed_pct', value: 18 }, { type: 'all_production_pct', value: 8 }],
  crown_boots:       [{ type: 'train_speed_pct', value: 18 }, { type: 'construction_speed_pct', value: 15 }],
  crown_cloak:       [{ type: 'all_troops_atk_pct', value: 12 }, { type: 'all_production_pct', value: 12 }],
  royal_breastplate: [{ type: 'all_troops_def_pct', value: 20 }, { type: 'building_hp_pct', value: 15 }, { type: 'all_troops_atk_pct', value: 8 }],
  crown_shield:      [{ type: 'all_troops_def_pct', value: 26 }, { type: 'building_hp_pct', value: 18 }],
  crown_of_valor:    [{ type: 'all_troops_atk_pct', value: 18 }, { type: 'all_troops_def_pct', value: 16 }, { type: 'all_production_pct', value: 5 }],
  amulet_of_kings:   [{ type: 'all_production_pct', value: 18 }, { type: 'all_troops_atk_pct', value: 10 }],
  crown_seal:        [{ type: 'all_production_pct', value: 12 }, { type: 'all_troops_atk_pct', value: 8 }],
  ring_of_kings:     [{ type: 'all_production_pct', value: 15 }, { type: 'market_commission_reduce', value: 1.5 }],
  crown_aura:        [{ type: 'all_production_pct', value: 12 }, { type: 'all_troops_def_pct', value: 12 }, { type: 'building_hp_pct', value: 10 }],
};
export const HYDRA_NFT_AURA = []; // deprecated, kept so importers do not break

// Надет ли на любом герое игрока HydraNFT-артефакт (аура). Олег 11.09.2026 («пусть строится за
// секунды»): владельцам HydraNFT НЕ применяется нижний предел времени найма (troops.js, 12%) и
// стройки (routes/game.js, 10%) — иначе аура +150…180% к скорости упиралась в предел и давала 0.
export function hasHydraNftEquipped(player) {
  const inv = new Map((player?.artifactInventory || []).map((i) => [i.instanceId, i]));
  for (const h of Object.values(player?.heroes || {})) {
    for (const id of Object.values(h?.artifacts || {})) {
      const it = id && inv.get(id);
      if (it && it.hydraNft) return true;
    }
  }
  return false;
}

export function getArtifactBonusesForHero(heroInstance, playerInventory, runesmithingPct = 0) {
  const out = {};
  const artifacts = heroInstance?.artifacts || {};
  const invByInst = new Map((playerInventory || []).map((i) => [i.instanceId, i]));
  const runes = 1 + Math.max(0, runesmithingPct) / 100;
  const globalMult = getArtifactPowerMult();
  for (const [slotId, instanceId] of Object.entries(artifacts)) {
    if (!instanceId) continue;
    const inst = invByInst.get(instanceId);
    if (!inst) continue;
    // HydraNFT: per-type effect from NFT metadata (works even for gradations not in
    // ARTIFACT_CONFIG). Base = legendary at 100%; the aura scales that same per-type
    // profile up to full strength on a lvl-10 hero. market_commission_reduce is flat.
    if (inst.hydraNft) {
      const grad = inst.gradation || inst.kind;
      const meta = HYDRA_TYPE_META[grad];
      if (meta) {
        const lvl = Math.min(Math.max(0, Number(heroInstance?.level) || 0), 10);
        const auraMult = 1 + HYDRA_AURA_FACTOR * (lvl / 10); // 1 at lvl0 .. 11 at lvl10
        for (const b of meta) {
          const m = (b.type === 'market_commission_reduce') ? runes : runes * auraMult;
          out[b.type] = (out[b.type] || 0) + b.value * m;
        }
      }
      continue;
    }
    const art = ARTIFACT_CONFIG[inst.kind];
    if (!art) continue;
    // Per-instance power override (e.g. Basilisk-minted NFT-backed items run at
    // power: 1.0 / full strength); otherwise fall back to the global multiplier.
    const base = (inst.power != null && Number.isFinite(Number(inst.power))) ? Number(inst.power) : globalMult;
    sumBonuses(out, art.bonuses, runes * base);
  }
  return out;
}

export function countEquippedBySetId(playerHeroes, playerInventory) {
  const counts = {};
  const invByInst = new Map((playerInventory || []).map((i) => [i.instanceId, i]));
  // Universal NFT pieces (Oleg 2026-09-02): each equipped HydraNFT counts as a
  // WILDCARD piece toward EVERY set. Crafted NFTs are "universal" — putting one
  // into any slot never drops a set stage, so a player can freely equip the
  // NFTs he crafted without his sets falling off ("одевать и ничего не терять").
  let wildcards = 0;
  for (const hero of Object.values(playerHeroes || {})) {
    for (const instanceId of Object.values(hero?.artifacts || {})) {
      if (!instanceId) continue;
      const inst = invByInst.get(instanceId);
      if (!inst) continue;
      if (inst.hydraNft) { wildcards++; continue; }
      const art = ARTIFACT_CONFIG[inst.kind];
      if (!art?.setId) continue;
      counts[art.setId] = (counts[art.setId] || 0) + 1;
    }
  }
  if (wildcards > 0) {
    for (const setId of Object.keys(SET_BONUSES)) {
      counts[setId] = (counts[setId] || 0) + wildcards;
    }
  }
  return counts;
}

// Beta roadmap Q3.3 lets us disable global set bonuses without ripping
// out the catalog. Default: enabled (matches prod), flip
// ARTIFACT_SETS_ENABLED=false on beta to test the "no sets" flow.
export function areArtifactSetsEnabled() {
  const v = String(process.env.ARTIFACT_SETS_ENABLED ?? 'true').toLowerCase();
  return v !== 'false' && v !== '0';
}

export function getSetBonuses(playerHeroes, playerInventory) {
  const out = {};
  if (!areArtifactSetsEnabled()) return out;
  const counts = countEquippedBySetId(playerHeroes, playerInventory);
  const mult = getArtifactPowerMult();
  for (const [setId, pieces] of Object.entries(counts)) {
    const def = SET_BONUSES[setId];
    if (!def) continue;
    let activeStage = null;
    for (const stage of def.stages) {
      if (pieces >= stage.pieces) activeStage = stage;
    }
    if (activeStage) sumBonuses(out, activeStage.bonuses, mult);
  }
  return out;
}

// ── Full Kit bonus — «Полный доспех» ──────────────────────────────────────────
// (Oleg 2026-09-02) Problem: half the gear is weak, so the optimal play is to
// craft the same 3 top NFTs (weapon / armor / aura) across several different
// heroes — there is no reason to FULLY equip one hero. This bonus fixes that:
// filling ALL slots on a SINGLE hero (including the "boring" low pieces) grants
// a big standalone reward. Only the BEST-equipped hero's tier applies — the
// reward is for CONCENTRATING a full kit on one hero, not scattering gear.
//
// Tiers key on the number of filled slots on one hero. All 12 slots only unlock
// at hero level 10, so the top tier naturally requires a maxed hero. Unlike the
// cross-hero set bonuses above, Full Kit runs at FULL strength (NOT scaled by
// ARTIFACT_POWER_MULT) — it is the deliberate payoff for the largest possible
// gear investment, so completing a hero always feels worth it.
export const FULL_KIT_TIERS = [
  {
    pieces: 6,
    name: 'Equipped Hero',
    bonuses: [
      { type: 'all_troops_atk_pct', value: 6 },
      { type: 'all_troops_def_pct', value: 6 },
      { type: 'all_production_pct', value: 6 },
    ],
  },
  {
    pieces: 9,
    name: 'Battle-Ready Hero',
    bonuses: [
      { type: 'all_troops_atk_pct', value: 12 },
      { type: 'all_troops_def_pct', value: 12 },
      { type: 'all_production_pct', value: 12 },
      { type: 'building_hp_pct', value: 8 },
    ],
  },
  {
    pieces: 12,
    name: 'Full Arsenal',
    bonuses: [
      { type: 'all_troops_atk_pct', value: 25 },
      { type: 'all_troops_def_pct', value: 25 },
      { type: 'all_production_pct', value: 25 },
      { type: 'building_hp_pct', value: 20 },
      { type: 'construction_speed_pct', value: 15 },
      { type: 'train_speed_pct', value: 15 },
    ],
  },
];

// Best-hero full-kit status: how many slots the most-equipped hero has filled,
// plus the currently-active tier. Any equipped item (including NFTs) counts as
// one filled slot, so the boring low-tier pieces finally have a purpose.
export function getFullKitStatus(playerHeroes, playerInventory) {
  const invByInst = new Map((playerInventory || []).map((i) => [i.instanceId, i]));
  let bestHeroId = null;
  let bestFilled = 0;
  for (const [heroId, hero] of Object.entries(playerHeroes || {})) {
    let filled = 0;
    for (const instanceId of Object.values(hero?.artifacts || {})) {
      if (!instanceId) continue;
      if (!invByInst.has(instanceId)) continue;
      filled++;
    }
    if (filled > bestFilled) { bestFilled = filled; bestHeroId = heroId; }
  }
  let activeTier = null;
  for (const tier of FULL_KIT_TIERS) {
    if (bestFilled >= tier.pieces) activeTier = tier;
  }
  return { heroId: bestHeroId, filled: bestFilled, activeTier, tiers: FULL_KIT_TIERS };
}

// Full-strength bonus bag from the best-equipped hero's active tier. Shares the
// ARTIFACT_SETS_ENABLED kill-switch with the cross-hero set bonuses.
export function getFullKitBonuses(playerHeroes, playerInventory) {
  const out = {};
  if (!areArtifactSetsEnabled()) return out;
  const { activeTier } = getFullKitStatus(playerHeroes, playerInventory);
  if (activeTier) sumBonuses(out, activeTier.bonuses, 1);
  return out;
}

// ── Effective-gain stacking helper ───────────────────────────────────────────
// Production / atk / def bonuses stack ADDITIVELY in the per-resource /
// per-troop multiplier formula:
//   mult_for_X = 1 + (sum_of_relevant_pct_bonuses) / 100
// At late game, players accumulate huge sums (1000%+) so a fresh +22%
// artifact only delivers ~1.5% of relative production gain. The card UI
// labels it "+22%" though, which feels like the artifact is broken.
//
// To fix the perception (Zarya 2026-05-13), we expose the player's current
// additive sum bucketed by what the bonus actually applies to. The client
// then renders a transparent tooltip:
//   "+22% к голде (≈ +1.5% к твоей текущей добыче)"
//
// "Bucket" here is the set of bonus types that share a multiplier scope:
//   - gold_production: all_production_pct + gold_production_pct + gold_per_worker_pct + gold_speed_pct
//   - infantry_atk:    all_troops_atk_pct + infantry_atk_pct
//   - building_hp:     building_hp_pct
//   - …
//
// Bonuses that are NOT additive multipliers (market_commission_reduce,
// drop_chance_bonus) are intentionally omitted — for those the raw value
// is the actual delta and showing an "effective gain" would just confuse.
const PRODUCTION_BUCKETS = {
  gold_production: ['all_production_pct', 'gold_production_pct', 'gold_per_worker_pct', 'gold_speed_pct'],
  food_production: ['all_production_pct', 'food_production_pct', 'food_per_worker_pct', 'food_speed_pct'],
  wood_production: ['all_production_pct', 'wood_production_pct', 'wood_per_worker_pct', 'wood_speed_pct'],
  ore_production:  ['all_production_pct', 'ore_production_pct',  'ore_per_worker_pct',  'ore_speed_pct'],
};
const COMBAT_BUCKETS = {
  infantry_atk:    ['all_troops_atk_pct', 'infantry_atk_pct'],
  archers_atk:     ['all_troops_atk_pct', 'archers_atk_pct'],
  cavalry_atk:     ['all_troops_atk_pct', 'cavalry_atk_pct'],
  catapults_atk:   ['all_troops_atk_pct', 'catapults_atk_pct'],
  all_troops_atk:  ['all_troops_atk_pct'],
  infantry_def:    ['all_troops_def_pct', 'infantry_def_pct'],
  archers_def:     ['all_troops_def_pct', 'archers_def_pct'],
  cavalry_def:     ['all_troops_def_pct', 'cavalry_def_pct'],
  catapults_def:   ['all_troops_def_pct', 'catapults_def_pct'],
  all_troops_def:  ['all_troops_def_pct'],
  building_def:    ['building_def_pct'],
  building_hp:     ['building_hp_pct'],
};
const MISC_BUCKETS = {
  construction_speed: ['construction_speed_pct'],
  train_speed:        ['train_speed_pct'],
};
const ALL_BUCKETS = { ...PRODUCTION_BUCKETS, ...COMBAT_BUCKETS, ...MISC_BUCKETS };

// Maps a single bonus.type → list of bucket keys whose stack the bonus
// participates in. `all_production_pct` lands in all four resource buckets;
// `all_troops_atk_pct` in five attack buckets (4 unit types + the umbrella).
const BONUS_TYPE_TO_BUCKETS = (() => {
  const m = {};
  for (const [bucket, types] of Object.entries(ALL_BUCKETS)) {
    for (const t of types) {
      if (!m[t]) m[t] = [];
      m[t].push(bucket);
    }
  }
  return m;
})();

export function getBucketsForBonusType(bonusType) {
  return BONUS_TYPE_TO_BUCKETS[bonusType] || null;
}

// Given a merged additive bonus map (research + heroes-with-equipped-artifacts
// + clan + sets), reduce it into the bucketed stacks the client needs to
// render effective-gain tooltips.
export function buildBonusStackBuckets(mergedBonuses = {}) {
  const stacks = {};
  for (const [bucket, types] of Object.entries(ALL_BUCKETS)) {
    let sum = 0;
    for (const t of types) sum += (mergedBonuses[t] || 0);
    stacks[bucket] = +sum.toFixed(2);
  }
  return stacks;
}

// ── Instance utilities ───────────────────────────────────────────────────────
export function newArtifactInstance(kind, source = 'admin') {
  const art = ARTIFACT_CONFIG[kind];
  if (!art) return null;
  const rand = Math.random().toString(36).slice(2, 10);
  return {
    instanceId: `art_${Date.now()}_${rand}`,
    kind,
    acquiredAt: Math.floor(Date.now() / 1000),
    source,
  };
}

/** Pick a random artifact kind of given rarity (for forge / fair rolls). */
export function pickRandomArtifactKind(rarity = 'common') {
  const pool = Object.values(ARTIFACT_CONFIG)
    .filter((a) => a?.kind && a.rarity === rarity && !a.giftPrize && !a.nonTradable)
    .map((a) => a.kind);
  if (!pool.length) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}

export function getAllKinds() {
  return Object.keys(ARTIFACT_CONFIG);
}

export function listArtifactsForShop() {
  const out = [];
  for (const art of Object.values(ARTIFACT_CONFIG)) {
    const price = SHOP_PRICES[art.rarity];
    if (!price) continue; // legendary not sold
    out.push({ kind: art.kind, name: art.name, rarity: art.rarity, slot: art.slot, price });
  }
  return out;
}
