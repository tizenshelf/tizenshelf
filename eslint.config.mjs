import js from "@eslint/js";
import compat from "eslint-plugin-compat";
import prettier from "eslint-config-prettier";
import globals from "globals";
import sonarjs from "eslint-plugin-sonarjs";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/build/**",
      "**/test/fixtures/**",
      "coverage/**",
      "node_modules/**",
      "packages/installer-android/{android,www,out}/**",
      "packages/installer-desktop/{www,out,src-tauri}/**"
    ]
  },
  {
    files: ["packages/*/src/**/*.{ts,tsx}"],
    extends: [...tseslint.configs.strictTypeChecked, ...tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname }
    }
  },
  {
    // Rules that contradict the Node 4.4.3 floor or the ported behaviour:
    // - no-deprecated: Buffer#slice (Node 4 has no reliable Buffer#subarray) and
    //   ClientRequest#abort (destroy needs Node 14) are the portable calls.
    // - prefer-nullish-coalescing: the ported defaults treat 0 and "" as absent
    //   on purpose (a port of 0 or an empty host means "use the default").
    // - prefer-for-of: for-of over a Buffer needs downlevelIteration at ES5, and
    //   an index loop is what Node 4 runs fast.
    files: ["packages/*/src/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-deprecated": "off",
      "@typescript-eslint/prefer-nullish-coalescing": "off",
      "@typescript-eslint/prefer-for-of": "off"
    }
  },
  {
    // Size and branching limits, so each function reads top to bottom. A limit only goes down.
    files: ["packages/*/src/**/*.{ts,tsx}"],
    plugins: { sonarjs },
    rules: {
      complexity: ["error", 25],
      "sonarjs/cognitive-complexity": ["error", 37],
      "max-depth": ["error", 5],
      "max-lines-per-function": ["error", { max: 385, skipBlankLines: true, skipComments: true }],
      "max-lines": ["error", { max: 1347, skipBlankLines: true, skipComments: true }]
    }
  },
  {
    // Read best whole, each with a comment that says why: the QR symbol's drawing, the tar and XML
    // state machines, and the CLDR plural switch. Their own limits, which only go down.
    files: [
      "packages/store/src/service/qr.ts",
      "packages/core/src/tar.ts",
      "packages/core/src/xml.ts",
      "packages/store/src/page/i18n.ts"
    ],
    rules: {
      complexity: ["error", 45],
      "sonarjs/cognitive-complexity": ["error", 91],
      "max-depth": ["error", 5]
    }
  },
  {
    // The page keeps id-keyed maps (focus items, memory, jobs): deleting a computed key is the intent.
    files: ["packages/store/src/page/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-dynamic-delete": "off",
      "@typescript-eslint/unbound-method": "off"
    }
  },
  {
    // The page and the updater run in the TV's browser, Chromium 47 on the oldest TV: an API it
    // lacks (Web or ES, such as Object.values) fails here, not on the TV.
    files: ["packages/store/src/page/**/*.{ts,tsx}", "packages/store/src/updater/**/*.{ts,tsx}"],
    plugins: { compat },
    settings: { browsers: ["chrome >= 47"], lintAllEsApis: true },
    rules: { "compat/compat": "error" }
  },
  {
    files: [
      "packages/*/test/**/*.mjs",
      "packages/store/scripts/*.mjs",
      "packages/runtime/scripts/*.mjs",
      "packages/installer-android/scripts/*.mjs",
      "packages/installer-desktop/scripts/*.mjs",
      "scripts/*.mjs",
      "eslint.config.mjs"
    ],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node }
  },
  {
    // verify-layout.mjs holds the functions verify-screens.mjs runs in the browser under test.
    files: ["packages/store/scripts/verify-layout.mjs"],
    languageOptions: { globals: globals.browser }
  },
  {
    // The website's one script, run by browsers that open the Apps page.
    files: ["site/*.js"],
    extends: [js.configs.recommended],
    languageOptions: { sourceType: "script", globals: globals.browser }
  },
  {
    files: ["scripts/**/*.cjs", "fuzz/**/*.js"],
    extends: [js.configs.recommended],
    languageOptions: { sourceType: "commonjs", globals: globals.node }
  },
  prettier
);
