package config

import (
	"errors"
	"fmt"
	"reflect"
	"strconv"
	"strings"

	"gopkg.in/yaml.v3"
)

// Level says whether a problem stops a plan from running.
type Level string

const (
	LevelError   Level = "error"
	LevelWarning Level = "warning"
)

// Problem is one rule of spec chapter 03 that a plan breaks, or one warning
// about it (spec chapter 02, Problems JSON).
type Problem struct {
	Level Level `json:"level"`
	// Path is the field's place in the config document, such as
	// "common.loans.0.term"; empty for a problem with the whole document.
	Path string `json:"path"`
	// Where is that place in the reader's words; empty when Path names none.
	Where string `json:"where"`
	// Message is one sentence that does not repeat the place.
	Message string `json:"message"`
}

// String is the problem as text on its own: the place, then the sentence.
func (p Problem) String() string {
	if p.Where == "" {
		return p.Message
	}
	return p.Where + ": " + p.Message
}

// Error lets the first error of a plan stand for the refusal to run it.
func (p Problem) Error() string { return p.String() }

// Load parses and validates a plan and returns everything wrong with it. The
// config is nil when the document could not be read at all; it is ready for
// the engine only when no problem is an error.
func Load(data []byte, now Month) (*Config, []Problem) {
	cfg, problems := parse(data)
	if cfg == nil {
		return nil, problems
	}
	// A value of the wrong kind is one mistake. The rules about its size are
	// not held against it too: they would be judging what it was read as.
	misread := map[string]bool{}
	for _, p := range problems {
		if p.Level == LevelError {
			misread[p.Path] = true
		}
	}
	for _, p := range Check(cfg, now) {
		if p.Level == LevelError && misread[p.Path] {
			continue
		}
		problems = append(problems, p)
	}
	return cfg, problems
}

// firstError is the first problem that stops the plan, as an error.
func firstError(problems []Problem) error {
	for _, p := range problems {
		if p.Level == LevelError {
			return p
		}
	}
	return nil
}

// warningsOf is the warnings among problems, each as text on its own.
func warningsOf(problems []Problem) []string {
	var out []string
	for _, p := range problems {
		if p.Level == LevelWarning {
			out = append(out, p.String())
		}
	}
	return out
}

// join extends a path by one key or list position.
func join(path string, parts ...any) string {
	for _, part := range parts {
		s := fmt.Sprint(part)
		if path == "" {
			path = s
		} else {
			path += "." + s
		}
	}
	return path
}

// The reader's word for the entries of each list, by the list's key.
var nouns = map[string]string{
	"scenarios":              "Scenario",
	"choices":                "Choice",
	"guardrails":             "Guardrail",
	"shocks":                 "Shock",
	"effects":                "effect",
	"options":                "option",
	"events":                 "event",
	"loans":                  "loan",
	"investments":            "investment",
	"assets":                 "asset",
	"extraPrincipalPayments": "extra payment",
	"contributions":          "contribution",
	"withdrawals":            "withdrawal",
}

// locate says in words where path is in the document: each entry on the way
// by its name, or by its number from 1 when it has none. doc may be nil, and
// the path may run past what the document holds; entries are then numbered.
func locate(doc *yaml.Node, path string) string {
	if path == "" {
		return ""
	}
	segments := strings.Split(path, ".")
	switch segments[0] {
	case "simulation", "recommendations":
		return "Simulation"
	}
	var parts []string
	node := doc
	noun, verb := "", ""
	for _, seg := range segments {
		index, err := strconv.Atoi(seg)
		if err != nil {
			node = child(node, seg)
			switch seg {
			case "common":
				parts = append(parts, "Baseline")
			case "change":
				verb = "changed "
			case "remove":
				verb = "removed "
			case "select":
				return strings.Join(parts, ", ")
			}
			noun = nouns[seg]
			continue
		}
		node = item(node, index)
		if noun == "" {
			continue
		}
		name := ""
		node = resolved(node)
		if node != nil && node.Kind == yaml.ScalarNode {
			name = node.Value // a removal names its target outright
		} else if n := child(node, "name"); n != nil && n.Kind == yaml.ScalarNode {
			name = n.Value
		}
		if name != "" {
			parts = append(parts, fmt.Sprintf("%s%s “%s”", verb, noun, name))
		} else {
			parts = append(parts, fmt.Sprintf("%s%s %d", verb, noun, index+1))
		}
		noun, verb = "", ""
	}
	return strings.Join(parts, ", ")
}

// resolved is the node an alias stands for, or the node itself.
func resolved(node *yaml.Node) *yaml.Node {
	if node != nil && node.Kind == yaml.AliasNode {
		return node.Alias
	}
	return node
}

func child(node *yaml.Node, key string) *yaml.Node {
	node = resolved(node)
	if node == nil || node.Kind != yaml.MappingNode {
		return nil
	}
	for _, pair := range pairsOf(node) {
		if pair.key.Value == key {
			return pair.value
		}
	}
	return nil
}

func item(node *yaml.Node, index int) *yaml.Node {
	node = resolved(node)
	if node == nil || node.Kind != yaml.SequenceNode || index >= len(node.Content) {
		return nil
	}
	return node.Content[index]
}

// kindSentence says what a field of a Go type takes.
func kindSentence(t reflect.Type) string {
	switch t.Kind() {
	case reflect.Int:
		return "This must be a whole number."
	case reflect.Float64:
		return "This must be a number."
	case reflect.Bool:
		return "This must be either true or false."
	case reflect.String:
		return "This must be text."
	case reflect.Slice:
		return "This must be a list."
	}
	return "This must be a group of settings."
}

// decodeProblems turns a failure to decode root, written at base, into type t
// into problems. A value of the wrong kind is placed at its field; anything
// else is about the document.
func decodeProblems(err error, root *yaml.Node, t reflect.Type, base string) []Problem {
	var typed *yaml.TypeError
	if !errors.As(err, &typed) {
		return []Problem{{Level: LevelError, Message: sentence(strings.TrimPrefix(err.Error(), "yaml: "))}}
	}
	if base == "" && resolved(root).Kind != yaml.MappingNode {
		return []Problem{{Level: LevelError, Message: "This file is not a moneypath plan."}}
	}
	var out []Problem
	misfits(root, t, base, &out)
	placed := len(out) > 0
	for _, line := range typed.Errors {
		if !placed || !strings.Contains(line, "cannot unmarshal") {
			out = append(out, Problem{Level: LevelError, Path: base, Message: sentence(line)})
		}
	}
	return out
}

// sentence makes a library's message read as one: a capital and a full stop.
func sentence(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return "This file could not be read as a plan."
	}
	s = strings.ToUpper(s[:1]) + s[1:]
	if !strings.HasSuffix(s, ".") {
		s += "."
	}
	return "This file could not be read as a plan. " + s
}
