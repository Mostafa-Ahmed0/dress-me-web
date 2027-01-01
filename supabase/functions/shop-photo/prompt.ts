// What the image model is told. Only a kind of garment and its colours come from outside, and only as plain words.
export const words = (s: unknown, most: number) => (typeof s === 'string' && s.length > 0 && s.length <= most && /^[a-z][a-z ,-]*$/.test(s) ? s : null);

export function prompt(kind: string, colour: string): string {
  return `Product photo for an online clothing shop of the ${colour} ${kind} in the image, laid flat and seen from straight above. `
    + `Keep the ${kind} exactly as it is: the same ${colour} colour and brightness, fabric, pattern, print, lettering and details. Do not add or remove anything. `
    + 'Only change this: it is freshly ironed without wrinkles, upright, symmetrical and centred, on a plain pure white background in soft even light.';
}
