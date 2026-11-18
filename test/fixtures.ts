// Port of app/src/test/java/com/wardrobematch/app/domain/Fixtures.kt
import {
  CATEGORY, itemColor, type Category, type ClothingItem, type Formality, type Pattern, type Season, type Undertone,
  type UserProfile, type WeatherCondition, type WeatherSnapshot, emptyProfile, isWet,
} from '../src/engine/model';

let nextId = 1;

export const c = (rgb: number) => (0xff000000 | rgb) >>> 0;

interface Opts {
  pattern?: Pattern;
  warmth?: number;
  formality?: Formality;
  waterResistant?: boolean;
  seasons?: Season[];
  id?: number;
}

export function item(name: string, category: Category, colors: [number, number][], o: Opts = {}): ClothingItem {
  const info = CATEGORY[category];
  const id = o.id ?? nextId++;
  return {
    id,
    imageId: `/img/${id}.jpg`,
    name,
    category,
    colors: colors.map(([rgb, p]) => itemColor(c(rgb), p)),
    warmth: o.warmth ?? info.defaultWarmth,
    formality: o.formality ?? info.defaultFormality,
    pattern: o.pattern ?? 'SOLID',
    waterResistant: o.waterResistant ?? info.defaultWaterResistant,
    seasons: o.seasons ?? [],
    favorite: false,
    createdAt: 0,
  };
}

export const NAVY = 0x1f2a44, WHITE = 0xf8f8f6, TAN = 0xd2b48c, CAMEL = 0xc19a6b, GREY = 0x8e8e8e, CHARCOAL = 0x3a3b3d,
  BLACK = 0x161616, DENIM = 0x4f6d8f, OLIVE = 0x6e6b33, RUST = 0xa4452a, MUSTARD = 0xd4a017, BURGUNDY = 0x6d1f2e,
  RED = 0xc8202f, ORANGE = 0xe8742a, PURPLE = 0x6a3d9a, GREEN = 0x3a9a4a, ICE_BLUE = 0xd8eaf6, LAVENDER = 0xc6b6e2,
  BROWN = 0x6f4a2f, LIGHT_BLUE = 0xb8d4ec, BLUSH = 0xeac4bc, COGNAC = 0x9a4e1f;

export const whiteTee = item('White tee', 'T_SHIRT', [[WHITE, 1]]);
export const navyTee = item('Navy tee', 'T_SHIRT', [[NAVY, 1]]);
export const greyTee = item('Grey tee', 'T_SHIRT', [[GREY, 1]]);
export const oliveTee = item('Olive tee', 'T_SHIRT', [[OLIVE, 1]]);
export const lightBlueShirt = item('Oxford shirt', 'SHIRT', [[LIGHT_BLUE, 1]]);
export const whiteShirt = item('White shirt', 'SHIRT', [[0xf4f4f1, 1]]);
export const breton = item('Breton top', 'LONG_SLEEVE_TOP', [[NAVY, 0.5], [WHITE, 0.5]], { pattern: 'STRIPED' });
export const rustShirt = item('Rust linen shirt', 'SHIRT', [[RUST, 1]], { warmth: 1 });
export const flannel = item('Check flannel', 'SHIRT', [[RED, 0.5], [NAVY, 0.3], [BLACK, 0.2]], { pattern: 'CHECKED', formality: 'CASUAL' });
export const orangeTank = item('Orange tank', 'TANK_TOP', [[ORANGE, 1]], { seasons: ['SUMMER'] });
export const purpleBlouse = item('Purple blouse', 'BLOUSE', [[PURPLE, 1]]);
export const iceBlouse = item('Ice blue blouse', 'BLOUSE', [[ICE_BLUE, 1]]);
export const lavenderTee = item('Lavender tee', 'T_SHIRT', [[LAVENDER, 1]]);

export const jeans = item('Mid-wash jeans', 'JEANS', [[DENIM, 1]]);
export const blackJeans = item('Black jeans', 'JEANS', [[BLACK, 1]]);
export const tanChinos = item('Tan chinos', 'CHINOS', [[TAN, 1]]);
export const navyTrousers = item('Navy suit trousers', 'TROUSERS', [[NAVY, 1]]);
export const charcoalTrousers = item('Charcoal trousers', 'TROUSERS', [[CHARCOAL, 1]]);
export const khakiShorts = item('Khaki shorts', 'SHORTS', [[0xc3b091, 1]]);
export const greenShorts = item('Green shorts', 'SHORTS', [[GREEN, 1]]);
export const floralSkirt = item('Floral skirt', 'SKIRT', [[BLUSH, 0.5], [GREEN, 0.3], [WHITE, 0.2]], { pattern: 'PRINTED' });

export const blackDress = item('Black dress', 'DRESS', [[BLACK, 1]]);

export const greyJumper = item('Grey jumper', 'SWEATER', [[GREY, 1]]);
export const mustardJumper = item('Mustard jumper', 'SWEATER', [[MUSTARD, 1]]);
export const burgundyJumper = item('Burgundy jumper', 'SWEATER', [[BURGUNDY, 1]]);
export const navyBlazer = item('Navy blazer', 'BLAZER', [[NAVY, 1]]);
export const greyHoodie = item('Grey hoodie', 'HOODIE', [[0x9a9a9a, 1]]);

export const camelCoat = item('Camel wool coat', 'COAT', [[CAMEL, 1]]);
export const blackPuffer = item('Black puffer', 'PUFFER', [[BLACK, 1]]);
export const oliveRaincoat = item('Olive raincoat', 'RAINCOAT', [[OLIVE, 1]]);
export const denimJacket = item('Denim jacket', 'LIGHT_JACKET', [[DENIM, 1]]);

export const whiteTrainers = item('White trainers', 'SNEAKERS', [[WHITE, 1]]);
export const brownBoots = item('Brown leather boots', 'BOOTS', [[BROWN, 1]]);
export const suedeBoots = item('Tan suede boots', 'BOOTS', [[TAN, 1]], { waterResistant: false });
export const sandals = item('Brown sandals', 'SANDALS', [[BROWN, 1]]);
export const dressShoes = item('Black oxfords', 'DRESS_SHOES', [[BLACK, 1]]);
export const loafers = item('Cognac loafers', 'LOAFERS', [[COGNAC, 1]]);

export const greyScarf = item('Grey scarf', 'SCARF', [[GREY, 1]]);
export const navyBeanie = item('Navy beanie', 'BEANIE', [[NAVY, 1]]);
export const brownBelt = item('Brown belt', 'BELT', [[BROWN, 1]]);

export const wardrobe: ClothingItem[] = [
  whiteTee, navyTee, greyTee, oliveTee, lightBlueShirt, whiteShirt, breton, rustShirt, flannel,
  orangeTank, purpleBlouse, iceBlouse, lavenderTee,
  jeans, blackJeans, tanChinos, navyTrousers, charcoalTrousers, khakiShorts, greenShorts, floralSkirt,
  blackDress,
  greyJumper, mustardJumper, burgundyJumper, navyBlazer, greyHoodie,
  camelCoat, blackPuffer, oliveRaincoat, denimJacket,
  whiteTrainers, brownBoots, suedeBoots, sandals, dressShoes, loafers,
  greyScarf, navyBeanie, brownBelt,
];

export const SKIN_TONES: [string, number, Undertone][] = [
  ['very fair warm', c(0xf3d9c4), 'WARM'],
  ['very fair cool', c(0xf1d3c8), 'COOL'],
  ['fair warm', c(0xe8c4a6), 'WARM'],
  ['fair cool', c(0xe0b9a8), 'COOL'],
  ['medium warm', c(0xd7a982), 'WARM'],
  ['medium cool', c(0xc89f8c), 'COOL'],
  ['tan warm', c(0xb9814f), 'WARM'],
  ['tan cool', c(0xa77b6a), 'COOL'],
  ['deep warm', c(0x8d5a3a), 'WARM'],
  ['deep cool', c(0x7e5648), 'COOL'],
  ['very deep warm', c(0x5c3a21), 'WARM'],
  ['very deep cool', c(0x3b2219), 'COOL'],
];

export const warmProfile: UserProfile = { ...emptyProfile(), skinTone: c(0xd7a982), undertone: 'WARM' };
export const coolProfile: UserProfile = { ...emptyProfile(), skinTone: c(0xc89f8c), undertone: 'COOL' };

export function weather(
  feelsLike: number,
  o: { condition?: WeatherCondition; precip?: number; wind?: number; raining?: boolean; min?: number; max?: number } = {},
): WeatherSnapshot {
  const condition = o.condition ?? 'CLEAR';
  return {
    temperatureC: feelsLike + 1,
    feelsLikeC: feelsLike,
    precipitationProbability: o.precip ?? 0,
    isRaining: o.raining ?? isWet(condition),
    windKph: o.wind ?? 8.0,
    condition,
    locationName: 'Testville',
    fetchedAt: 0,
    isManualOverride: false,
    dailyMinC: o.min ?? null,
    dailyMaxC: o.max ?? null,
  };
}
