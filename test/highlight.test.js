import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import Gomod from "@konomanoasa/tree-sitter-gomod";
import Parser from "tree-sitter";
import { createTreeSitter } from "../scripts/tree-sitter.js";

import { checkEdits, createParser } from "./support/parser.js";

function checkColors(segments, ...editedRoots) {
  const input = segments.map(([, text]) => text).join("");
  const query = new Parser.Query(Gomod, Gomod.HIGHLIGHTS_QUERY);
  const fresh = createParser().parse(input).rootNode;
  const expected = segments.flatMap(([name, text]) =>
    Array(text.length).fill(name),
  );
  for (const root of [fresh, ...editedRoots]) {
    assert.equal(root.text, input);
    assert.equal(root.hasError, false, input);
    const actual = Array(input.length).fill("");
    for (const { node, name } of query.captures(root)) {
      assert.equal(node.childCount, 0, node.toString());
      actual.fill(name, node.startIndex, node.endIndex);
    }
    assert.deepEqual(actual, expected, input);
  }
}

test("Comments, paths and escapes keep their captures next to a missing quote", () => {
  const segments = [
    ["comment", "// note"],
    ["", "\n"],
    ["keyword.directive", "module"],
    ["", " "],
    ["punctuation.delimiter", '"'],
    ["module", "abc"],
    ["string.escape", "\\x61"],
    ["", "\n"],
    ["keyword.directive", "module"],
    ["", " "],
    ["module", "module"],
  ];
  checkColors(segments);
});

test("The same spelling can be a keyword, package, directory, setting or version", () => {
  checkColors([
    ["keyword.directive", "go"],
    ["", " "],
    ["number", "1"],
    ["punctuation.delimiter", "."],
    ["number", "27"],
    ["string.special", "rc"],
    ["number", "2"],
    ["", "\n"],
    ["keyword.directive", "toolchain"],
    ["", " "],
    ["string.special", "go1.27.5"],
    ["", "\n"],
    ["keyword.directive", "godebug"],
    ["", " "],
    ["property", "tool"],
    ["operator", "="],
    ["string.special", "go=1"],
    ["", "\n"],
    ["keyword.directive", "tool"],
    ["", " "],
    ["module", "tool"],
    ["", "\n"],
    ["keyword.directive", "ignore"],
    ["", " "],
    ["string.special.path", "tool"],
    ["", "\n"],
    ["keyword.directive", "require"],
    ["", " "],
    ["punctuation.bracket", "("],
    ["", "\n "],
    ["module", "go"],
    ["", " "],
    ["string.special", "tool"],
    ["", "\n"],
    ["punctuation.bracket", ")"],
    ["", "\n"],
    ["keyword.directive", "exclude"],
    ["", " "],
    ["module", "module"],
    ["", " "],
    ["string.special", "v1"],
    ["", "\n"],
    ["keyword.directive", "replace"],
    ["", " "],
    ["module", "replace"],
    ["", " "],
    ["operator", "=>"],
    ["", " "],
    ["string.special.path", "../tool"],
    ["", "\n"],
    ["keyword.directive", "retract"],
    ["", " "],
    ["punctuation.bracket", "["],
    ["string.special", "v1"],
    ["punctuation.delimiter", ","],
    ["string.special", "v2"],
    ["punctuation.bracket", "]"],
  ]);
});

test("A quoted path or version has the color of a bare one", () => {
  const quoted = (name, text) => [
    ["punctuation.delimiter", '"'],
    [name, text],
    ["punctuation.delimiter", '"'],
  ];
  checkColors([
    ["keyword.directive", "tool"],
    ["", " "],
    ...quoted("module", "a"),
    ["", "\n"],
    ["keyword.directive", "ignore"],
    ["", " "],
    ...quoted("string.special.path", "b"),
    ["", "\n"],
    ["keyword.directive", "replace"],
    ["", " "],
    ...quoted("module", "c"),
    ...quoted("string.special", "v1"),
    ["operator", "=>"],
    ["", " "],
    ...quoted("string.special.path", "./d"),
    ["", "\n"],
    ["keyword.directive", "go"],
    ["", " "],
    ...quoted("string", "1.27"),
  ]);
});

test("An extra quoted argument retains its captures while repairing a missing version", () => {
  const initial = 'require x v1 // indirect\nmodule m "extra"\nunknown plain';
  const startIndex = initial.indexOf(" v1");
  checkEdits(
    initial,
    [
      { startIndex, deleteCount: 3 },
      { startIndex, insert: " v1" },
    ],
    (root, source) => {
      checkColors(
        [
          ["keyword.directive", "require"],
          ["", " "],
          ["module", "x"],
          ...(source === initial
            ? [
                ["", " "],
                ["string.special", "v1"],
              ]
            : []),
          ["", " "],
          ["comment", "// indirect"],
          ["", "\n"],
          ["keyword.directive", "module"],
          ["", " "],
          ["module", "m"],
          ["", " "],
          ["punctuation.delimiter", '"'],
          ["string", "extra"],
          ["punctuation.delimiter", '"'],
          ["", "\nunknown plain"],
        ],
        root,
      );
    },
  );
});

test("A slash after a completed directive gains comment color when the second slash arrives", () => {
  const initial = "module / /";
  checkEdits(
    initial,
    [{ startIndex: initial.length, insert: "/" }],
    (root, source) => {
      checkColors(
        [
          ["keyword.directive", "module"],
          ["", " "],
          ["module", "/"],
          ["", " "],
          source === initial ? ["", "/"] : ["comment", "//"],
        ],
        root,
      );
    },
  );
});

test("An invalid character in a setting key leaves the equals sign and value colored", () => {
  const initial = "godebug key=a=b";
  const startIndex = initial.indexOf("key") + 1;
  checkEdits(
    initial,
    [
      { startIndex, insert: "\0" },
      { startIndex, deleteCount: 1 },
    ],
    (root, source) => {
      checkColors(
        [
          ["keyword.directive", "godebug"],
          ["", " "],
          source === initial ? ["property", "key"] : ["", "k\0ey"],
          ["operator", "="],
          ["string.special", "a=b"],
        ],
        root,
      );
    },
  );
});

test("the CLI highlighter accepts the configured Tree-sitter and Neovim captures", () => {
  using runner = createTreeSitter();
  const names = JSON.parse(readFileSync(".tsqueryrc.json", "utf8"))
    .valid_captures.highlights;
  const captures = join(runner.directory, "captures.txt");
  writeFileSync(captures, Object.keys(names).join("\n"));
  const result = runner.run(
    [
      "highlight",
      "--check",
      "--captures-path",
      captures,
      "--config-path",
      runner.configPath,
      "--scope",
      "source.gomod",
      "--quiet",
    ],
    { input: "module example.com/m" },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.doesNotMatch(result.stderr, /non-standard highlight capture/i);
});
