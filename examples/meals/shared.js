// What the Meals space and its settings share: the daily goals and how a stored value is read.

/** The goals a new person starts with. */
export const GOALS = { kcal: 2000, protein: 100, carbs: 250, fat: 70 };

/** The goals in `meals/settings`, every field defaulted. @param {any} value @returns {typeof GOALS} */
export const goals = (value) => ({
  kcal: Number(value?.kcal) > 0 ? Number(value.kcal) : GOALS.kcal,
  protein: Number(value?.protein) > 0 ? Number(value.protein) : GOALS.protein,
  carbs: Number(value?.carbs) > 0 ? Number(value.carbs) : GOALS.carbs,
  fat: Number(value?.fat) > 0 ? Number(value.fat) : GOALS.fat,
});
