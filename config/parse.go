package config

import (
	"fmt"
	"math"
	"reflect"
	"slices"
	"strconv"
	"strings"

	"gopkg.in/yaml.v3"
)

// Parse decodes a v2 YAML document. Unknown keys are returned as warnings
// (spec chapter 03: they must not be hard errors).
func Parse(data []byte) (*Config, []string, error) {
	cfg, problems := parse(data)
	if err := firstError(problems); err != nil {
		return nil, nil, err
	}
	return cfg, warningsOf(problems), nil
}

// parse decodes a document into a config, or says why it could not. The
// config is nil when any problem is an error.
func parse(data []byte) (*Config, []Problem) {
	var doc yaml.Node
	if err := yaml.Unmarshal(data, &doc); err != nil {
		return nil, decodeProblems(err, nil, nil, "")
	}
	var root *yaml.Node
	if len(doc.Content) > 0 {
		root = doc.Content[0]
	}
	var cfg Config
	if err := doc.Decode(&cfg); err != nil {
		problems := decodeProblems(err, root, reflect.TypeOf(cfg), "")
		for i := range problems {
			problems[i].Where = locate(root, problems[i].Path)
		}
		return nil, problems
	}
	cfg.doc = root
	var problems []Problem
	if root != nil {
		collectUnknownKeys(root, reflect.TypeOf(Config{}), "", &problems)
	}
	for i := range problems {
		problems[i].Where = locate(root, problems[i].Path)
	}
	return &cfg, problems
}

// knownFields maps yaml key -> field type for a struct type, flattening
// inline structs.
func knownFields(t reflect.Type) map[string]reflect.Type {
	out := map[string]reflect.Type{}
	for i := 0; i < t.NumField(); i++ {
		f := t.Field(i)
		if !f.IsExported() {
			continue
		}
		tag := f.Tag.Get("yaml")
		parts := strings.Split(tag, ",")
		name := parts[0]
		if name == "-" {
			continue
		}
		inline := false
		for _, p := range parts[1:] {
			if p == "inline" {
				inline = true
			}
		}
		if inline {
			for k, v := range knownFields(f.Type) {
				out[k] = v
			}
			continue
		}
		if name == "" {
			name = strings.ToLower(f.Name)
		}
		out[name] = f.Type
	}
	return out
}

// fieldTypes is knownFields with the keys under a change's set, which are
// those of the entry it changes.
func fieldTypes(t reflect.Type) map[string]reflect.Type {
	fields := knownFields(t)
	if c, ok := reflect.New(t).Interface().(interface{ setType() reflect.Type }); ok {
		fields["set"] = c.setType()
	}
	return fields
}

// keyValue is one setting of a mapping.
type keyValue struct{ key, value *yaml.Node }

// pairsOf lists a mapping's settings as decoding reads them: its own, in the
// order written, with those a merge key (<<) brings in its place. A mapping's
// own setting stands before a merged one, and an earlier merged mapping's
// before a later one's.
func pairsOf(node *yaml.Node) []keyValue {
	own := map[string]bool{}
	for i := 0; i+1 < len(node.Content); i += 2 {
		if !isMerge(node.Content[i]) {
			own[node.Content[i].Value] = true
		}
	}
	var out []keyValue
	for i := 0; i+1 < len(node.Content); i += 2 {
		key, val := node.Content[i], node.Content[i+1]
		if !isMerge(key) {
			out = append(out, keyValue{key, val})
			continue
		}
		sources := []*yaml.Node{val}
		if from := resolved(val); from.Kind == yaml.SequenceNode {
			sources = from.Content
		}
		for _, source := range sources {
			from := resolved(source)
			if from == nil || from.Kind != yaml.MappingNode {
				continue
			}
			for _, pair := range pairsOf(from) {
				if !own[pair.key.Value] {
					own[pair.key.Value] = true
					out = append(out, pair)
				}
			}
		}
	}
	return out
}

// isMerge reports whether a key is YAML's merge key, as the decoder does. A
// quoted "<<" is an ordinary one.
func isMerge(n *yaml.Node) bool {
	return n.Kind == yaml.ScalarNode && n.Value == "<<" && n.ShortTag() == "!!merge"
}

// checkReferences refuses, as the decoder does, a merge key under n that names
// no mapping and a value that contains itself, which could be followed without
// end. A type that reads its own node calls it, since the decoder does not look
// inside. within are the values n is written in.
func checkReferences(n *yaml.Node, within ...*yaml.Node) error {
	n = resolved(n)
	if n == nil {
		return nil
	}
	if slices.Contains(within, n) {
		return fmt.Errorf("line %d: this value contains itself", n.Line)
	}
	if n.Kind == yaml.MappingNode {
		for i := 0; i+1 < len(n.Content); i += 2 {
			if !isMerge(n.Content[i]) {
				continue
			}
			sources := []*yaml.Node{n.Content[i+1]}
			if from := resolved(sources[0]); from != nil && from.Kind == yaml.SequenceNode {
				sources = from.Content
			}
			for _, source := range sources {
				if from := resolved(source); from == nil || from.Kind != yaml.MappingNode {
					return fmt.Errorf("line %d: a merge key (<<) takes a mapping or a list of mappings", n.Content[i].Line)
				}
			}
		}
	}
	within = append(within, n)
	for _, c := range n.Content {
		if err := checkReferences(c, within...); err != nil {
			return err
		}
	}
	return nil
}

// misfits walks the document beside the type it could not be decoded into and
// reports each value of the wrong kind at its field. A type that reads its
// own value, and says itself what is wrong with it, is left to do so.
func misfits(node *yaml.Node, t reflect.Type, path string, problems *[]Problem) {
	node = resolved(node)
	if node == nil || isNull(node) {
		return
	}
	for t.Kind() == reflect.Pointer {
		t = t.Elem()
	}
	switch t {
	case reflect.TypeOf(Growth{}), reflect.TypeOf(Select{}), reflect.TypeOf(yaml.Node{}):
		return
	}
	misfit := func() {
		*problems = append(*problems, Problem{Level: LevelError, Path: path, Message: kindSentence(t)})
	}
	switch t.Kind() {
	case reflect.Struct:
		if node.Kind != yaml.MappingNode {
			misfit()
			return
		}
		fields := knownFields(t)
		for _, pair := range pairsOf(node) {
			if ft, ok := fields[pair.key.Value]; ok {
				misfits(pair.value, ft, join(path, pair.key.Value), problems)
			}
		}
	case reflect.Slice:
		if node.Kind != yaml.SequenceNode {
			misfit()
			return
		}
		for i, item := range node.Content {
			misfits(item, t.Elem(), join(path, i), problems)
		}
	default:
		if node.Kind != yaml.ScalarNode || node.Decode(reflect.New(t).Interface()) != nil {
			misfit()
		}
	}
}

// collectUnknownKeys walks the document beside the type it was decoded into
// and reports what decoding lets through in silence: a key the type does not
// have, a fraction where a whole number belongs, and a number that is not
// finite.
func collectUnknownKeys(node *yaml.Node, t reflect.Type, path string, problems *[]Problem) {
	for t.Kind() == reflect.Pointer {
		t = t.Elem()
	}
	// A growth takes any value as written, and Check says what is wrong with it.
	if t == reflect.TypeOf(Growth{}) {
		return
	}
	// A value reached through an alias is the value it stands for, at the
	// place the alias is written.
	if node.Kind == yaml.AliasNode && node.Alias != nil {
		node = node.Alias
	}
	switch node.Kind {
	case yaml.ScalarNode:
		// yaml reads 1.5 into a whole-number field as 1 without a word.
		if t.Kind() == reflect.Int && node.ShortTag() == "!!float" {
			if v, err := strconv.ParseFloat(node.Value, 64); err == nil && v != math.Trunc(v) {
				*problems = append(*problems, Problem{Level: LevelError, Path: path, Message: kindSentence(t)})
			}
		}
		if t.Kind() == reflect.Float64 && node.ShortTag() == "!!float" {
			var v float64
			if node.Decode(&v) == nil && (math.IsNaN(v) || math.IsInf(v, 0)) {
				*problems = append(*problems, Problem{Level: LevelError, Path: path, Message: kindSentence(t)})
			}
		}
	case yaml.MappingNode:
		if t.Kind() != reflect.Struct {
			return
		}
		fields := fieldTypes(t)
		for _, pair := range pairsOf(node) {
			key, valNode := pair.key.Value, pair.value
			ft, ok := fields[key]
			p := join(path, key)
			if !ok {
				*problems = append(*problems, Problem{
					Level:   LevelWarning,
					Path:    p,
					Message: fmt.Sprintf("“%s” is not a setting moneypath knows, so it is ignored.", key),
				})
				continue
			}
			collectUnknownKeys(valNode, ft, p, problems)
		}
	case yaml.SequenceNode:
		if t.Kind() != reflect.Slice && t.Kind() != reflect.Array {
			return
		}
		for i, item := range node.Content {
			collectUnknownKeys(item, t.Elem(), join(path, i), problems)
		}
	}
}
