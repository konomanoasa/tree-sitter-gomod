package tree_sitter_gomod_test

import (
	"testing"

	grammar "github.com/konomanoasa/tree-sitter-gomod/bindings/go"
	sitter "github.com/tree-sitter/go-tree-sitter"
)

func TestParsesGoModuleDirective(t *testing.T) {
	source := []byte("module example.com/m\n")
	language := sitter.NewLanguage(grammar.Language())
	parser := sitter.NewParser()
	defer parser.Close()
	if err := parser.SetLanguage(language); err != nil {
		t.Fatal(err)
	}
	tree := parser.Parse(source, nil)
	if tree == nil {
		t.Fatal("parser returned no tree")
	}
	defer tree.Close()
	root := tree.RootNode()
	if root.Kind() != "go_mod" || root.HasError() || root.Utf8Text(source) != string(source) {
		t.Fatalf("expected a complete go_mod, got %s", root.ToSexp())
	}
}
