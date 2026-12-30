package main

import (
	"os"
	"strings"
	"testing"
)

// The default version (go run, go build without build.sh) matches agent/VERSION, which build.sh stamps in.
func TestVersionMatchesVersionFile(t *testing.T) {
	b, err := os.ReadFile("VERSION")
	if err != nil {
		t.Fatal(err)
	}
	if v := strings.TrimSpace(string(b)); v != version {
		t.Fatalf("main.version %q, VERSION %q", version, v)
	}
}
