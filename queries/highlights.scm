[
  "module"
  "go"
  "toolchain"
  "godebug"
  "require"
  "tool"
  "ignore"
  "exclude"
  "replace"
  "retract"
] @keyword.directive

[
  "("
  ")"
  "["
  "]"
] @punctuation.bracket

(comment
  "//" @comment)

(comment_text) @comment

(module_path
  (identifier
    (identifier_text) @module))

"\"" @punctuation.delimiter

(version
  (identifier
    (identifier_text) @string.special))

(string_text) @string

[
  (simple_escape)
  (escape_prefix)
] @string.escape

(escape_digits) @string.escape

(numeric_escape
  [
    "\\"
    "\\x"
    "\\u"
    "\\U"
  ] @string.escape)

"=>" @operator

"," @punctuation.delimiter

(file_path
  (identifier
    (identifier_text) @string.special.path))

(decimal_digits) @number

"." @punctuation.delimiter

[
  (release_kind)
  (toolchain_name)
  (godebug_value)
] @string.special

(godebug_key) @property

"=" @operator

(package_path
  (identifier
    (identifier_text) @module))

(relative_file_path
  (identifier
    (identifier_text) @string.special.path))
