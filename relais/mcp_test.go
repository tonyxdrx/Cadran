package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"testing"
	"time"
)

func jouerMcp(t *testing.T, env map[string]string, lignes ...string) []string {
	t.Helper()
	var s bytes.Buffer
	mcp(strings.NewReader(strings.Join(lignes, "\n")+"\n"), &s, func(k string) string { return env[k] })
	r := strings.Split(strings.TrimSpace(s.String()), "\n")
	sort.Strings(r)
	return r
}

func TestMcpHorsDeTDeck(t *testing.T) {
	r := jouerMcp(t, nil,
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/list"}`, `pas du json`, ``)
	if len(r) != 2 || !strings.Contains(r[0], `"protocolVersion":"2025-03-26"`) || !strings.Contains(r[1], `"tools":[]`) {
		t.Fatal(r)
	}
}

func TestMcpTransmet(t *testing.T) {
	serveur := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		if q.Header.Get("Authorization") != "Bearer secret" || q.URL.Path != "/mcp" {
			w.WriteHeader(401)
			return
		}
		corps, _ := io.ReadAll(q.Body)
		var d struct {
			ID     *int   `json:"id"`
			Method string `json:"method"`
		}
		_ = json.Unmarshal(corps, &d)
		if d.ID == nil {
			w.WriteHeader(202)
			return
		}
		if d.Method == "lent" {
			time.Sleep(200 * time.Millisecond)
		}
		_, _ = io.WriteString(w, "{\n \"id\": "+string(rune('0'+*d.ID))+",\n \"result\": {\"m\": \""+d.Method+"\"}\n}")
	}))
	defer serveur.Close()
	port := serveur.URL[strings.LastIndex(serveur.URL, ":")+1:]
	env := map[string]string{"TDECK_FENETRE": "f", "TDECK_PORT": port, "TDECK_JETON": "secret"}
	r := jouerMcp(t, env, `{"id":1,"method":"lent"}`, `{"method":"notifications/x"}`, `{"id":2,"method":"vite"}`)
	if len(r) != 2 || r[0] != `{"id":1,"result":{"m":"lent"}}` || r[1] != `{"id":2,"result":{"m":"vite"}}` {
		t.Fatal(r)
	}
	env["TDECK_JETON"] = "faux"
	if r := jouerMcp(t, env, `{"id":"a","method":"x"}`); !strings.Contains(r[0], `"id":"a"`) || !strings.Contains(r[0], "refusé") {
		t.Fatal(r)
	}
	env["TDECK_PORT"] = "1"
	if r := jouerMcp(t, env, `{"id":7,"method":"x"}`); !strings.Contains(r[0], "ne répond pas") {
		t.Fatal(r)
	}
}
