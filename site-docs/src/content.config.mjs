// SPDX-License-Identifier: GPL-3.0-only
// The documents stay in docs/ as plain GitHub Markdown: the title is the first "# " line and the
// description is the first paragraph, so no file needs front matter.
import { readFileSync } from "node:fs";
import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { docsSchema } from "@astrojs/starlight/schema";

/** At most 155 characters, cut at a word: longer descriptions are cut by search engines. */
const clip = (text) =>
  text.length <= 155
    ? text
    : text
        .slice(0, 154)
        .replace(/\s+\S*$/, "")
        .replace(/[,;:]$/, "") + "…";
const plain = (md) =>
  md
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_]/g, "")
    .trim();

const files = glob({
  base: "../docs",
  pattern: "**/*.md",
  generateId: ({ entry }) =>
    entry === "index.md" ? "docs" : `docs/${entry.replace(/\.md$/, "").toLowerCase()}`
});

// The list has "Which TVs work" after it; a person who has just installed goes on here.
const NEXT = {
  "docs/getting-started": {
    link: "/tizenshelf/docs/using-the-store.html",
    label: "Using the store"
  }
};

export const collections = {
  docs: defineCollection({
    loader: {
      name: "docs-markdown",
      load: (context) =>
        files.load({
          ...context,
          parseData({ data, filePath, ...rest }) {
            const source = readFileSync(filePath, "utf8");
            const title = /^# (.+)$/m.exec(source)?.[1];
            const lead = source.split(/\n\s*\n/).find((block) => /^[A-Za-z*`[]/.test(block));
            return context.parseData({
              ...rest,
              filePath,
              data: {
                title: title && plain(title),
                description: lead && clip(plain(lead.replace(/\s+/g, " "))),
                next: NEXT[rest.id],
                ...data
              }
            });
          }
        })
    },
    schema: docsSchema()
  })
};
