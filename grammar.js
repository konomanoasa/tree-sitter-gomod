const directives = [
  "module",
  "go",
  "toolchain",
  "godebug",
  "require",
  "tool",
  "ignore",
  "exclude",
  "replace",
  "retract",
];
const faults = [
  "invalid_encoding",
  "invalid_character",
  "invalid_quote",
  "invalid_go_version",
  "invalid_setting",
];
const variableFaults = [
  "unknown_directive",
  "invalid_arrow",
  "invalid_escape",
  "invalid_toolchain_name",
];
const missing = [
  "module_path",
  "package_path",
  "relative_file_path",
  "go_version",
  "minor",
  "patch",
  "release_number",
  "toolchain_name",
  "setting",
  "equals",
  "quote",
  "version",
  "arrow",
  "replacement",
  "low",
  "comma",
  "high",
  "bracket",
];
const problems = [
  ["comment_prefix", "incomplete_syntax", "comment_prefix"],
  ["omitted_space", "invalid_syntax", "missing_space"],
  ["omitted_path", "invalid_syntax", "missing_module_path"],
  ["unfinished_omitted_path", "incomplete_syntax", "missing_module_path"],
  [
    "unfinished_missing_block_close",
    "incomplete_syntax",
    "missing_block_close",
  ],
  ...faults.map((name) => [name, "invalid_syntax", name]),
  ...[...variableFaults, ...missing.map((name) => `missing_${name}`)].flatMap(
    (name) => [
      [name, "invalid_syntax", name],
      [`unfinished_${name}`, "incomplete_syntax", name],
    ],
  ),
];

function issue($, name) {
  return field("issue", alias($[`_${name}_issue`], $.syntax_issue));
}

function problem($, name) {
  return choice(issue($, name), issue($, `unfinished_${name}`));
}

function keyword($, name) {
  return alias($[`_kw_${name}`], name);
}

function extra($) {
  return repeat(issue($, "extra"));
}

function block($, item) {
  const line = choice($.comment, seq(item, optional($._comment)));
  const close = alias($._block_close, ")");
  const missing = issue($, "unfinished_missing_block_close");
  return seq(
    alias($._block_open, "("),
    choice(
      close,
      seq(
        optional($._comment),
        choice(
          missing,
          seq(
            $._newline,
            repeat(seq(optional(line), $._newline)),
            choice(close, seq(optional(line), missing)),
          ),
        ),
      ),
    ),
  );
}

function directive($, name, item, missing, blockItem = item) {
  return seq(
    keyword($, name),
    choice(seq(block($, blockItem), extra($)), item, problem($, missing)),
  );
}

function unquoted($, name, arg, missing) {
  return seq(
    keyword($, name),
    choice(arg, $._damaged_word, issue($, "quoted"), problem($, missing)),
    extra($),
  );
}

function versionPart($, name, part) {
  return choice(
    part,
    $._damaged_word,
    problem($, `missing_${name}`),
    issue($, "invalid_go_version"),
  );
}

function versionedDirective(
  $,
  name,
  blockSpec,
  missing = "missing_module_path",
) {
  const spec = $[`${name}_spec`];
  return directive(
    $,
    name,
    field("spec", spec),
    missing,
    field("spec", alias(blockSpec, spec)),
  );
}

function finalVersion($, name, inBlock) {
  return choice(
    field(name, $.version),
    problem($, "missing_version"),
    ...(inBlock ? [] : [$._unexpected_open]),
  );
}

function versionedModule($, inBlock) {
  return seq(
    field("path", $.module_path),
    finalVersion($, "version", inBlock),
    extra($),
  );
}

function replaceSpec($, inBlock) {
  const misplaced = inBlock ? [] : [$._unexpected_open];
  const separator = alias($._arrow, "=>");
  const arrow = choice(
    separator,
    seq(alias($._joined_arrow, "=>"), issue($, "omitted_space")),
  );
  const target = choice(
    seq($._local, field("new_path", $.file_path)),
    seq(
      $._remote,
      field("new_path", $.module_path),
      finalVersion($, "new_version", inBlock),
    ),
    problem($, "missing_replacement"),
    ...misplaced,
  );
  const source = seq(
    optional($._literal_path),
    field("old_path", $.module_path),
    optional(field("old_version", $.version)),
  );
  return choice(
    seq(
      choice(source, issue($, "omitted_path")),
      choice(
        seq(arrow, target),
        problem($, "missing_arrow"),
        problem($, "invalid_arrow"),
        ...misplaced,
      ),
      extra($),
    ),
    seq(
      issue($, "unfinished_omitted_path"),
      separator,
      target,
      optional(issue($, "unfinished_extra")),
    ),
  );
}

function retractSpec($, interval) {
  return seq(
    choice(field("version", $.version), field("interval", interval)),
    extra($),
  );
}

function versionInterval($, inBlock) {
  const comma = alias($._comma, ",");
  const misplaced = inBlock ? [] : [$._unexpected_open];
  const lower = choice(
    seq(
      choice(field("low", $.version), issue($, "missing_low")),
      choice(comma, problem($, "missing_comma")),
    ),
    seq(
      issue($, "unfinished_missing_low"),
      choice(comma, issue($, "unfinished_missing_comma")),
    ),
  );
  const upper = seq(
    choice(field("high", $.version), problem($, "missing_high")),
    choice(alias($._interval_close, "]"), problem($, "missing_bracket")),
  );
  return seq(
    alias($._interval_open, "["),
    choice(...misplaced, seq(lower, choice(...misplaced, upper))),
  );
}

export default grammar({
  name: "gomod",
  extras: ($) => [$._space],
  externals: ($) => [
    ...directives.map((name) => $[`_kw_${name}`]),
    $._space,
    $._go_major,
    $._go_component,
    $._go_dot,
    $.release_kind,
    $._release_number,
    $._go_end,
    $.toolchain_name,
    $.godebug_key,
    $._equals,
    $.godebug_value,
    $._empty_value,
    $._block_open,
    $._block_close,
    $._arrow,
    $._joined_arrow,
    $._misplaced_open,
    $._literal_path,
    $._literal_version,
    $._local,
    $._remote,
    $._interval_open,
    $._comma,
    $._interval_close,
    $.comment_text,
    $.identifier_text,
    $._punctuation_word,
    $._damaged_prefix,
    $._word_end,
    $.string_text,
    $.simple_escape,
    $.escape_prefix,
    $._octal,
    $._hex,
    $._short_unicode,
    $._long_unicode,
    ...problems.map(([name]) => $[`_${name}`]),
    $._error_sentinel,
  ],
  rules: {
    go_mod: ($) =>
      seq(repeat(seq(optional($._line), $._newline)), optional($._line)),
    _newline: () => /\n/,
    _line: ($) =>
      choice(
        $._comment,
        seq(
          choice(
            ...directives.map((name) => $[`${name}_directive`]),
            seq(problem($, "unknown_directive"), repeat($._value)),
            seq($._damaged_word, repeat($._value)),
          ),
          optional($._comment),
        ),
      ),
    _comment: ($) => choice($.comment, issue($, "comment_prefix")),
    comment: ($) =>
      seq("//", repeat(choice($.comment_text, issue($, "invalid_encoding")))),
    module_directive: ($) =>
      directive(
        $,
        "module",
        seq(field("path", $.module_path), extra($)),
        "missing_module_path",
      ),
    go_directive: ($) =>
      unquoted(
        $,
        "go",
        choice(field("version", $.go_version), issue($, "invalid_go_version")),
        "missing_go_version",
      ),
    go_version: ($) => {
      const dot = alias($._go_dot, ".");
      const digits = (token) => alias(token, $.decimal_digits);
      const patch = seq(field("patch", digits($._go_component)), $._go_tail);
      const minor = seq(
        field("minor", digits($._go_component)),
        choice(seq(dot, versionPart($, "patch", patch)), $._go_tail),
      );
      return seq(
        field("major", digits($._go_major)),
        versionPart($, "minor", seq(dot, versionPart($, "minor", minor))),
      );
    },
    _go_tail: ($) =>
      choice(
        seq(
          $.release_kind,
          versionPart(
            $,
            "release_number",
            seq(
              field("number", alias($._release_number, $.decimal_digits)),
              $._go_finish,
            ),
          ),
        ),
        $._go_finish,
      ),
    _go_finish: ($) =>
      choice($._go_end, $._damaged_word, issue($, "invalid_go_version")),
    toolchain_directive: ($) =>
      unquoted(
        $,
        "toolchain",
        choice(
          field("name", $.toolchain_name),
          problem($, "invalid_toolchain_name"),
        ),
        "missing_toolchain_name",
      ),
    godebug_directive: ($) =>
      directive($, "godebug", field("spec", $.godebug_spec), "missing_setting"),
    godebug_spec: ($) => {
      const assignment = seq(
        alias($._equals, "="),
        choice(
          field("value", $.godebug_value),
          $._empty_value,
          $._damaged_word,
          issue($, "invalid_setting"),
        ),
      );
      return seq(
        choice(
          seq(
            field("key", $.godebug_key),
            choice(assignment, problem($, "missing_equals")),
          ),
          assignment,
          seq($._damaged_text, choice(assignment, $._word_end)),
          issue($, "quoted"),
          issue($, "invalid_setting"),
        ),
        extra($),
      );
    },
    require_directive: ($) =>
      versionedDirective($, "require", $._block_versioned_module),
    require_spec: ($) => versionedModule($, false),
    _block_versioned_module: ($) => versionedModule($, true),
    tool_directive: ($) =>
      directive($, "tool", field("spec", $.tool_spec), "missing_package_path"),
    tool_spec: ($) => seq(field("path", $.package_path), extra($)),
    package_path: ($) => $._value,
    ignore_directive: ($) =>
      directive(
        $,
        "ignore",
        field("spec", $.ignore_spec),
        "missing_relative_file_path",
      ),
    ignore_spec: ($) => seq(field("path", $.relative_file_path), extra($)),
    relative_file_path: ($) => $._value,
    exclude_directive: ($) =>
      versionedDirective($, "exclude", $._block_versioned_module),
    exclude_spec: ($) => versionedModule($, false),
    replace_directive: ($) =>
      versionedDirective($, "replace", $._block_replace_spec),
    replace_spec: ($) => replaceSpec($, false),
    _block_replace_spec: ($) => replaceSpec($, true),
    retract_directive: ($) =>
      versionedDirective(
        $,
        "retract",
        $._block_retract_spec,
        "missing_version",
      ),
    retract_spec: ($) => retractSpec($, $.version_interval),
    _block_retract_spec: ($) =>
      retractSpec($, alias($._block_version_interval, $.version_interval)),
    version_interval: ($) => versionInterval($, false),
    _block_version_interval: ($) => versionInterval($, true),
    _unexpected_open: ($) => seq($._misplaced_open, issue($, "extra")),
    file_path: ($) => $._value,
    version: ($) => seq(optional($._literal_version), $._value),
    module_path: ($) => $._value,
    _quoted_issue: ($) => alias($._quoted_outcome, $.invalid_syntax),
    _quoted_outcome: ($) => alias($._quoted_argument, $.quoted_argument),
    _quoted_argument: ($) => $.interpreted_string,
    _extra_issue: ($) => alias($._extra_outcome, $.invalid_syntax),
    _unfinished_extra_issue: ($) =>
      alias($._extra_outcome, $.incomplete_syntax),
    _extra_outcome: ($) => alias($._extra_argument, $.unexpected_argument),
    _extra_argument: ($) => $._value,
    _value: ($) => choice($.identifier, $.interpreted_string),
    identifier: ($) =>
      choice(
        alias($._punctuation_word, $.identifier_text),
        seq(repeat1($._word_piece), $._word_end),
      ),
    _word_piece: ($) =>
      choice(
        $.identifier_text,
        issue($, "invalid_encoding"),
        issue($, "invalid_character"),
        issue($, "invalid_quote"),
      ),
    _damaged_word: ($) => seq($._damaged_text, $._word_end),
    _damaged_text: ($) =>
      seq(
        optional(alias($._damaged_prefix, $.identifier_text)),
        choice(issue($, "invalid_encoding"), issue($, "invalid_character")),
        repeat($._word_piece),
      ),
    interpreted_string: ($) =>
      seq(
        '"',
        repeat(
          choice(
            $.string_text,
            $.simple_escape,
            $.escape_prefix,
            $.numeric_escape,
            problem($, "invalid_escape"),
            issue($, "invalid_encoding"),
          ),
        ),
        choice('"', problem($, "missing_quote")),
      ),
    numeric_escape: ($) =>
      choice(
        seq(
          alias($._octal, "\\"),
          field("digits", alias(/[0-7]{3}/, $.escape_digits)),
        ),
        seq(
          alias($._hex, "\\x"),
          field("digits", alias(/[0-9a-fA-F]{2}/, $.escape_digits)),
        ),
        seq(
          alias($._short_unicode, "\\u"),
          field("digits", alias(/[0-9a-fA-F]{4}/, $.escape_digits)),
        ),
        seq(
          alias($._long_unicode, "\\U"),
          field("digits", alias(/[0-9a-fA-F]{8}/, $.escape_digits)),
        ),
      ),
    ...Object.fromEntries(
      problems.flatMap(([token, outcome, reason]) => [
        [`_${token}_outcome`, ($) => alias($[`_${token}`], $[reason])],
        [`_${token}_issue`, ($) => alias($[`_${token}_outcome`], $[outcome])],
      ]),
    ),
  },
});
