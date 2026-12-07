import type { ColorScheme } from "./index.ts";

// Inspired by Sublime Text's default "Mariana" color scheme.
export const mariana: ColorScheme = {
  name: "Mariana",
  background: "#303841",
  foreground: "#d8dee9",
  rules: [
    // Comments
    { selector: "comment, punctuation.definition.comment", color: "#a6acb9", fontStyle: "italic" },

    // Strings & Templates
    { selector: "string", color: "#99c794" },
    { selector: "constant.character.escape, string.regexp", color: "#5fb4b4" },
    { selector: "punctuation.section.interpolation, punctuation.definition.template-expression", color: "#c695c6" },

    // Numbers, Booleans & Constants
    { selector: "constant.numeric", color: "#f9ae58" },
    { selector: "constant.language", color: "#ec5f66", fontStyle: "italic" },
    { selector: "constant.other, support.constant", color: "#f9ae58" },

    // Keywords & Storage
    { selector: "keyword", color: "#c695c6" },
    { selector: "keyword.operator", color: "#f97b58" },
    { selector: "keyword.declaration, storage.type, storage.modifier", color: "#c695c6", fontStyle: "italic" },
    { selector: "storage.type.function, storage.type.class", color: "#c695c6" },

    // Functions & Methods
    { selector: "entity.name.function, variable.function, support.function", color: "#6699cc" },
    { selector: "meta.function-call variable.function", color: "#6699cc" },

    // Classes, Types, Interfaces & Structs
    { selector: "entity.name.class, entity.name.struct, entity.name.type, entity.name.interface, entity.name.enum, entity.name.trait, entity.other.inherited-class", color: "#fac761" },
    { selector: "support.type, support.class", color: "#5fb4b4" },

    // Variables & Parameters
    { selector: "variable.parameter", color: "#f9ae58" },
    { selector: "variable.language", color: "#ec5f66", fontStyle: "italic" },
    { selector: "variable.other.member, variable.other.property, meta.mapping.key", color: "#d8dee9" },
    { selector: "meta.mapping.key string", color: "#5fb4b4" },

    // HTML / XML / JSX Tags & Attributes
    { selector: "entity.name.tag", color: "#ec5f66" },
    { selector: "entity.other.attribute-name", color: "#c695c6" },

    // CSS
    { selector: "support.type.property-name.css", color: "#5fb4b4" },
    { selector: "support.constant.property-value.css", color: "#f9ae58" },
    { selector: "entity.other.attribute-name.class.css, entity.other.attribute-name.id.css", color: "#fac761" },

    // Markdown & Markup
    { selector: "markup.heading, entity.name.section", color: "#ec5f66", fontStyle: "bold" },
    { selector: "markup.bold", color: "#f9ae58", fontStyle: "bold" },
    { selector: "markup.italic", color: "#c695c6", fontStyle: "italic" },
    { selector: "markup.raw, markup.inline.raw", color: "#99c794" },
    { selector: "markup.underline.link", color: "#6699cc", fontStyle: "underline" },

    // Diff
    { selector: "markup.inserted", color: "#99c794" },
    { selector: "markup.deleted", color: "#ec5f66" },
    { selector: "markup.changed", color: "#f9ae58" },

    // Punctuation & Invalid
    { selector: "punctuation.definition - punctuation.definition.numeric.base", color: "#5fb4b4" },
    { selector: "punctuation.section", color: "#ffffff" },
    { selector: "punctuation.separator, punctuation.terminator, punctuation.accessor", color: "#a6acb9" },
    { selector: "invalid", color: "#d8dee9", background: "#ec5f66" },
  ],
};
