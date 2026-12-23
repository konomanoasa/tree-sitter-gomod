import assert from "node:assert/strict";
import { test } from "node:test";
import { checkEdits, parseUtf8 } from "./support/parser.js";

test("Removing and restoring a low surrogate updates the preceding word or escape", () => {
  for (const { initial, complete, broken } of [
    {
      initial: "module a😀b\n",
      complete: [["identifier_text", "a😀b"]],
      broken: [
        ["identifier_text", "a"],
        ["invalid_encoding", "\ud83d"],
        ["identifier_text", "b"],
      ],
    },
    {
      initial: 'module "\\u0😀"',
      complete: [
        ["invalid_escape", "\\u0"],
        ["string_text", "😀"],
      ],
      broken: [
        ["escape_prefix", "\\u0"],
        ["invalid_encoding", "\ud83d"],
      ],
    },
  ]) {
    const startIndex = initial.indexOf("😀") + 1;
    checkEdits(
      initial,
      [
        { startIndex, deleteCount: 1 },
        { startIndex, insert: initial[startIndex] },
      ],
      (root, source) => {
        assert.equal(root.hasError, false, source);
        const parts = root.descendantsOfType([
          "identifier_text",
          "invalid_encoding",
          "invalid_escape",
          "escape_prefix",
          "string_text",
        ]);
        assert.deepEqual(
          parts.map((node) => [node.type, node.text]),
          source === initial ? complete : broken,
          source,
        );
      },
    );
  }
});

test("Deleting and restoring a module path, quotes and the final newline updates issues", () => {
  checkEdits('module "a"\n', [
    { startIndex: 9, deleteCount: 1 },
    { startIndex: 9, deleteCount: 1 },
    { startIndex: 9, insert: '"' },
    { startIndex: 7, deleteCount: 3 },
    { startIndex: 7, insert: "\n" },
    { startIndex: 7, insert: "a" },
  ]);
});

test("A missing version changes outcome at LF, moves before a comment and disappears after repair", () => {
  const prefix = "module example.com/m\n";
  const line = "require example.com/b";
  const end = prefix.length + line.length;
  const expected = [
    ["incomplete_syntax", 21],
    ["invalid_syntax", 21],
    ["invalid_syntax", 22],
    [],
  ];
  checkEdits(
    prefix + line,
    [
      { startIndex: end, insert: "\n" },
      { startIndex: end, insert: " // indirect" },
      { startIndex: end + 1, deleteCount: 11, insert: "v1.0.0" },
    ],
    (root, source) => {
      assert.equal(root.hasError, false, source);
      const spec = root.namedChild(1).childForFieldName("spec");
      assert.equal(spec.childForFieldName("path").text, "example.com/b");
      const issue = spec.childForFieldName("issue");
      const step = expected.shift();
      assert.ok(step);
      const [kind, offset] = step;
      if (!kind) {
        assert.equal(issue, null);
        assert.equal(spec.childForFieldName("version").text, "v1.0.0");
        return;
      }
      assert.equal(issue.type, "syntax_issue");
      const outcome = issue.firstNamedChild;
      assert.equal(outcome.type, kind);
      const reason = outcome.firstNamedChild;
      assert.equal(reason.type, "missing_version");
      for (const node of [issue, outcome, reason]) {
        assert.deepEqual(
          [node.startIndex - prefix.length, node.endIndex - prefix.length],
          [offset, offset],
        );
      }
    },
  );
});

test("Deleting a version preserves both neighboring requirements and the closing parenthesis", () => {
  const initial = "require (\n a v1\n b v1\n c v1\n)";
  const startIndex = initial.indexOf("b v1") + 1;
  checkEdits(
    initial,
    [
      { startIndex, deleteCount: 3 },
      { startIndex, insert: " v1" },
    ],
    (root, source) => {
      const block = root.firstNamedChild;
      assert.equal(block.lastChild.type, ")");
      assert.deepEqual(
        block
          .childrenForFieldName("spec")
          .map((spec) => spec.childForFieldName("path").text),
        ["a", "b", "c"],
      );
      assert.equal(
        root.descendantsOfType("missing_version").length,
        source === initial ? 0 : 1,
      );
    },
  );
});

test("A replacement switches between local and versioned module paths", () => {
  const initial = "replace a => ./dir";
  const startIndex = initial.indexOf("./");
  checkEdits(
    initial,
    [
      { startIndex, deleteCount: 2 },
      { startIndex: startIndex + 3, insert: " v1" },
      { startIndex: initial.indexOf("=>"), deleteCount: 2 },
      { startIndex: initial.indexOf("=>"), insert: "=>" },
      { startIndex, deleteCount: 6, insert: "./dir" },
    ],
    (root, source) => {
      const spec = root.firstNamedChild.childForFieldName("spec");
      assert.equal(root.hasError, false, source);
      if (!source.includes("=>"))
        assert.equal(spec.descendantsOfType("missing_arrow").length, 1);
      else
        assert.equal(
          spec.childForFieldName("new_path").type,
          source === initial ? "file_path" : "module_path",
        );
    },
  );
});

test("An interval keeps its block boundary when an endpoint or delimiter is removed", () => {
  const initial = "retract (\n[v1, v2]\nv3\n)";
  for (const part of ["v1", ",", "v2", "]"]) {
    const startIndex = initial.indexOf(part);
    checkEdits(
      initial,
      [
        { startIndex, deleteCount: part.length },
        { startIndex, insert: part },
      ],
      (root, source) => {
        const block = root.firstNamedChild;
        assert.equal(block.childrenForFieldName("spec")[1].text, "v3");
        assert.equal(block.lastChild.type, ")");
        assert.equal(
          root.descendantsOfType("syntax_issue").length,
          source === initial ? 0 : 1,
        );
      },
    );
  }
});

test("Go and toolchain edits preserve settings and the following requirement", () => {
  const initial =
    "go 1.27.0\ntoolchain go1.27.5\ngodebug default=go1.27\nrequire m v1";
  const equals = initial.indexOf("=");
  checkEdits(
    initial,
    [
      { startIndex: 3, deleteCount: 6, insert: "1.26rc" },
      { startIndex: 9, insert: "2" },
      { startIndex: 9, deleteCount: 1 },
      { startIndex: 3, deleteCount: 6, insert: "1.27.0" },
      { startIndex: initial.indexOf("go1"), deleteCount: 8, insert: "default" },
      { startIndex: equals - 1, deleteCount: 1 },
      { startIndex: equals - 1, insert: "=" },
    ],
    (root, source) => {
      assert.equal(root.hasError, false, source);
      assert.equal(root.lastNamedChild.type, "require_directive");
      assert.equal(root.lastNamedChild.text, "require m v1");
      assert.equal(
        root.descendantsOfType("missing_equals").length,
        source.includes("=") ? 0 : 1,
      );
      assert.equal(
        root.descendantsOfType("missing_release_number").length,
        source.includes("rc\n") ? 1 : 0,
      );
    },
  );
});

test("Adding and removing a path keeps comments on the correct side of the closing parenthesis", () => {
  for (const name of ["tool", "ignore"]) {
    const initial = `${name} (\n// inside\n) // outside`;
    const startIndex = initial.indexOf(")");
    const insert = `"${name}"\n`;
    checkEdits(
      initial,
      [
        { startIndex, insert },
        { startIndex, deleteCount: insert.length },
      ],
      (root, source) => {
        const directive = root.firstNamedChild;
        assert.equal(root.hasError, false, source);
        assert.equal(directive.type, `${name}_directive`);
        assert.equal(directive.firstNamedChild.text, "// inside");
        assert.equal(directive.lastChild.type, ")");
        assert.equal(root.lastNamedChild.text, "// outside");
        assert.equal(
          directive.childrenForFieldName("spec").length,
          source === initial ? 0 : 1,
        );
      },
    );
  }
});

test("Both editing orders yield the same tree after changing a quote and a block boundary", () => {
  const initial = 'module "日本/😀"\nrequire (\n a v1 // old\n b v2\n)\n';
  const quote = initial.indexOf('"\n');
  const boundary = initial.indexOf(")\n");
  const expected = initial.replace('"\n', "\n").replace(")\n", "// open\n");
  for (const edits of [
    [
      { startIndex: quote, deleteCount: 1 },
      { startIndex: boundary - 1, deleteCount: 1, insert: "// open" },
    ],
    [
      { startIndex: boundary, deleteCount: 1, insert: "// open" },
      { startIndex: quote, deleteCount: 1 },
    ],
  ]) {
    let final;
    checkEdits(initial, edits, (root, source) => {
      final = source;
      if (source === expected) {
        assert.deepEqual(
          root
            .descendantsOfType("syntax_issue")
            .map((issue) => issue.firstNamedChild.firstNamedChild.type),
          ["missing_quote", "missing_block_close"],
        );
      }
    });
    assert.equal(final, expected);
  }
});

test("Seeded edits and their inverse preserve every field, range and issue across directives", () => {
  const seed = 0x6d6f64;
  const steps = 48;
  const initial =
    'module "m\\x61"\r\ngo 1.27.0\ntoolchain go1.27.5\ngodebug a=b\nrequire (\n a v1 // indirect\n b "v2"\n)\nreplace a => ../a\nretract [v1,v2]\ntool x\nignore ./tmp\nexclude a v1\n';
  const fragments = [
    "\n",
    "\r\n",
    '"',
    "//",
    "(",
    ")",
    " ",
    "\\",
    "v1",
    "=>",
    "日",
    "",
    "=",
  ];
  let state = seed;
  function pick(size) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state * size) / 2 ** 32);
  }
  let source = initial;
  const edits = [];
  const inverse = [];
  for (let i = 0; i < steps; i++) {
    const startIndex = pick(source.length);
    const insert = fragments[pick(fragments.length)];
    const deleteCount = Math.min(
      insert ? pick(3) : 1,
      source.length - startIndex,
    );
    const end = startIndex + deleteCount;
    edits.push({ startIndex, deleteCount, insert });
    inverse.push({
      startIndex,
      deleteCount: insert.length,
      insert: source.slice(startIndex, end),
    });
    source = source.slice(0, startIndex) + insert + source.slice(end);
  }
  let restored;
  checkEdits(initial, edits.concat(inverse.reverse()), (root, input) => {
    assert.equal(root.hasError, false, JSON.stringify({ seed, input }));
    restored = input;
  });
  assert.equal(restored, initial);
});

test("Repairing a malformed byte after a multibyte path agrees with a fresh UTF-8 parse", () => {
  const before = Buffer.from("module 日本");
  const after = Buffer.from("m\nrequire a v1\n");
  const initial = Buffer.concat([before, Buffer.from([255]), after]);
  const fixed = Buffer.concat([before, Buffer.from("/"), after]);
  const repaired = parseUtf8(initial, `0,${before.length} 1 /`);
  assert.doesNotMatch(repaired, /syntax_issue/);
  assert.equal(repaired, parseUtf8(fixed));
});

test("Removing and restoring the space after an arrow keeps the target and the comment", () => {
  for (const target of ['"../a b"', "/a", "m v1"]) {
    const initial = `replace a => ${target}//note`;
    const startIndex = initial.indexOf(">") + 1;
    checkEdits(
      initial,
      [
        { startIndex, deleteCount: 1 },
        { startIndex, insert: " " },
      ],
      (root, source) => {
        const spec = root.firstNamedChild.childForFieldName("spec");
        assert.equal(
          spec.childForFieldName("new_path").text,
          target === "m v1" ? "m" : target,
        );
        assert.equal(root.lastNamedChild.text, "//note");
        const issues = root.descendantsOfType("syntax_issue");
        assert.deepEqual(
          issues.map((n) => [
            n.firstNamedChild.firstNamedChild.type,
            n.startIndex,
            n.endIndex,
          ]),
          source === initial ? [] : [["missing_space", startIndex, startIndex]],
        );
      },
    );
  }
});

test("Only a separator outside quotes and comments restores the source path", () => {
  const target = '"./x \\" => y"';
  const prefix = "replace => ";
  const initial = `${prefix}${target} // =>\nmodule m`;
  const startIndex = prefix.length;
  const insert = "=> ";
  checkEdits(
    initial,
    [
      { startIndex, insert },
      { startIndex, deleteCount: insert.length },
    ],
    (root, source) => {
      assert.equal(root.hasError, false, source);
      const spec = root.firstNamedChild.childForFieldName("spec");
      assert.equal(
        spec.childForFieldName("old_path")?.text,
        source === initial ? undefined : "=>",
      );
      assert.equal(spec.childForFieldName("new_path").text, target);
      assert.equal(root.lastNamedChild.text, "module m");
      assert.deepEqual(
        root
          .descendantsOfType("syntax_issue")
          .map((node) => node.firstNamedChild.firstNamedChild.type),
        source === initial ? ["missing_module_path"] : [],
        source,
      );
    },
  );
});

test("A second arrow can complete the source path until the line ends", () => {
  for (const version of [undefined, "branch", '"\\x76\\x31.0.0"']) {
    const initial = version ? `replace => ${version}` : "replace =>";
    const startIndex = initial.length;
    checkEdits(
      initial,
      [
        { startIndex, insert: "\n" },
        { startIndex, deleteCount: 1, insert: " =" },
        { startIndex: startIndex + 2, insert: "> ./local" },
      ],
      (root, source) => {
        assert.equal(root.hasError, false, source);
        const spec = root.firstNamedChild.childForFieldName("spec");
        if (source.endsWith("./local")) {
          assert.equal(spec.childForFieldName("old_path").text, "=>");
          assert.equal(spec.childForFieldName("old_version")?.text, version);
          assert.equal(spec.childForFieldName("new_path").text, "./local");
          assert.equal(
            root.descendantsOfType("syntax_issue").length,
            0,
            source,
          );
          return;
        }
        assert.equal(spec.childForFieldName("old_path"), null, source);
        const outcome = source.endsWith("\n")
          ? "invalid_syntax"
          : "incomplete_syntax";
        assert.deepEqual(
          spec
            .descendantsOfType("missing_module_path")
            .map((node) => [node.parent.type, node.startIndex, node.endIndex]),
          [[outcome, 8, 8]],
          source,
        );
      },
    );
  }
});

test("A directory can become the source version until an extra word rules out the arrow", () => {
  for (const path of ["./loca", '"./a b"']) {
    const initial = `replace => ${path}`;
    const startIndex = initial.length;
    const expected = [
      [["incomplete_syntax", "missing_module_path", ""]],
      [["invalid_syntax", "missing_module_path", ""]],
      [
        ["invalid_syntax", "missing_module_path", ""],
        ["invalid_syntax", "unexpected_argument", "x"],
      ],
      [
        ["incomplete_syntax", "missing_module_path", ""],
        ["incomplete_syntax", "unexpected_argument", "="],
      ],
      [],
    ];
    checkEdits(
      initial,
      [
        { startIndex, insert: "\n" },
        { startIndex, deleteCount: 1, insert: " x" },
        { startIndex: startIndex + 1, deleteCount: 1, insert: "=" },
        { startIndex: startIndex + 2, insert: "> ./b" },
      ],
      (root, source) => {
        assert.equal(root.hasError, false, source);
        const spec = root.firstNamedChild.childForFieldName("spec");
        const completed = source.endsWith("./b");
        assert.equal(
          spec.childForFieldName("old_path")?.text,
          completed ? "=>" : undefined,
          source,
        );
        assert.equal(
          spec.childForFieldName("old_version")?.text,
          completed ? path : undefined,
          source,
        );
        assert.equal(
          spec.childForFieldName("new_path").text,
          completed ? "./b" : path,
          source,
        );
        assert.deepEqual(
          root
            .descendantsOfType("syntax_issue")
            .map((node) => [
              node.firstNamedChild.type,
              node.firstNamedChild.firstNamedChild.type,
              node.text,
            ]),
          expected.shift(),
          source,
        );
      },
    );
    assert.equal(expected.length, 0);
  }
});

test("A second delimiter reclassifies the first without swallowing the next line", () => {
  for (const [initial, insert, field] of [
    ["retract [,v1]", ",", "low"],
    ["retract [,v1]", "]", "low"],
    ["retract [v1,]", "]", "high"],
  ]) {
    const startIndex = initial.indexOf(field === "low" ? "," : "]");
    const source = `${initial}\nmodule m`;
    checkEdits(
      source,
      [
        { startIndex, insert },
        { startIndex, deleteCount: 1 },
      ],
      (root, s) => {
        const interval = root.descendantsOfType("version_interval")[0];
        assert.equal(root.lastNamedChild.type, "module_directive");
        assert.equal(
          interval.childForFieldName(field)?.text,
          s === source ? undefined : insert,
        );
        assert.deepEqual(
          root
            .descendantsOfType("syntax_issue")
            .map((n) => n.firstNamedChild.firstNamedChild.type),
          s === source ? [`missing_${field}`] : [],
        );
      },
    );
  }
});

test("Finishing a line comment preserves the completed argument before the first slash", () => {
  for (const before of [
    "",
    "module m ",
    "go 1.27.0",
    "go 1.26rc1",
    "toolchain default",
    "toolchain go1",
    'require (\n m "v1" ',
    "godebug (",
    "tool ()",
  ]) {
    const startIndex = before.length + 1;
    checkEdits(
      `${before}/`,
      [
        { startIndex, insert: "/" },
        { startIndex, deleteCount: 1 },
      ],
      (root, source) => {
        assert.equal(root.hasError, false, source);
        assert.equal(
          root.descendantsOfType("invalid_syntax").length,
          0,
          source,
        );
        const complete = source.endsWith("//");
        const marker = root.descendantsOfType(
          complete ? "comment" : "comment_prefix",
        );
        assert.deepEqual(
          marker.map((n) => [n.startIndex, n.text]),
          [[before.length, complete ? "//" : "/"]],
          source,
        );
        if (!complete) assert.equal(marker[0].parent.type, "incomplete_syntax");
      },
    );
  }
});

test("A final slash joins the word before it only when a letter follows", () => {
  for (const [before, word] of [
    ["module", "module/x"],
    ["x y", "y/x"],
    ["module m x", "x/x"],
    ["go 1.27rc", "/x"],
    ["go x", "x/x"],
    ["toolchain go", "go/x"],
    ["replace a v =", "=/x"],
  ]) {
    const startIndex = before.length + 1;
    checkEdits(
      `${before}/`,
      [
        { startIndex, insert: "x" },
        { startIndex, deleteCount: 1, insert: "/" },
        { startIndex, deleteCount: 1 },
      ],
      (root, source) => {
        assert.equal(root.hasError, false, source);
        const node = root.namedDescendantForIndex(before.length);
        if (source.endsWith("x")) {
          assert.equal(node.text, word, source);
          return;
        }
        assert.deepEqual(
          [node.type, node.text],
          source.endsWith("//") ? ["comment", "//"] : ["comment_prefix", "/"],
          source,
        );
      },
    );
  }
});

test("Adding and removing a block changes whether a final parenthesis is a version", () => {
  for (const [keyword, item, field] of [
    ["require ", "a (", "version"],
    ["exclude ", "a (", "version"],
    ["replace ", "a => b (", "new_version"],
  ]) {
    const startIndex = keyword.length;
    const initial = keyword + item;
    checkEdits(
      initial,
      [
        { startIndex, insert: "(\n" },
        { startIndex: initial.length + 2, insert: "\n)" },
        { startIndex: initial.length + 2, deleteCount: 2 },
        { startIndex, deleteCount: 2 },
      ],
      (root, source) => {
        const spec = root.firstNamedChild.childForFieldName("spec");
        assert.equal(root.hasError, false, source);
        assert.equal(
          spec.childForFieldName(field)?.text,
          source === initial ? undefined : "(",
          source,
        );
        assert.deepEqual(
          spec
            .descendantsOfType("unexpected_argument")
            .map((node) => node.text),
          source === initial ? ["("] : [],
          source,
        );
      },
    );
  }
});

test("A line break disambiguates a parenthesis that can still take a suffix at EOF", () => {
  for (const [initial, suffix, reason] of [
    ["replace a (", " => ./b", "missing_arrow"],
    ["replace a => (", " v1.0.0", "missing_version"],
    ["retract [v1,(", "]", "missing_bracket"],
  ]) {
    const startIndex = initial.length;
    checkEdits(
      initial,
      [
        { startIndex, insert: "\n" },
        { startIndex, deleteCount: 1, insert: suffix },
        { startIndex, deleteCount: suffix.length },
      ],
      (root, source) => {
        assert.equal(root.hasError, false, source);
        const issues = root
          .descendantsOfType("syntax_issue")
          .map((node) => [
            node.firstNamedChild.type,
            node.firstNamedChild.firstNamedChild.type,
            node.text,
          ]);
        if (source === initial)
          assert.deepEqual(issues, [["incomplete_syntax", reason, ""]], source);
        else if (source.endsWith("\n"))
          assert.deepEqual(
            issues,
            [["invalid_syntax", "unexpected_argument", "("]],
            source,
          );
        else assert.deepEqual(issues, [], source);
      },
    );
  }
});
