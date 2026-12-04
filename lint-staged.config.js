/** @type {import('lint-staged').Configuration} */
export default {
  "*.{js,jsx,ts,tsx,mjs}": (files) => {
    const quoted = files.map((f) => JSON.stringify(f)).join(" ");
    return [
      `eslint --fix ${quoted}`,
      `prettier --write ${quoted}`,
      `vitest related --run ${quoted}`,
    ];
  },
  "*.{json,md,yaml,yml,css}": "prettier --write",
  "*.{ts,tsx}": () => "tsc -p tsconfig.json --noEmit",
};
