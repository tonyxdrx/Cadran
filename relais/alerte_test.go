package main

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func environnement(port string) func(string) string {
	valeurs := map[string]string{"TDECK_FENETRE": "f1", "TDECK_JETON": "secret", "TDECK_PORT": port}
	return func(n string) string { return valeurs[n] }
}

func servir(t *testing.T, h http.HandlerFunc) string {
	t.Helper()
	s := httptest.NewServer(h)
	t.Cleanup(s.Close)
	return s.URL[strings.LastIndex(s.URL, ":")+1:]
}

func TestAlerteTransmetEtRend(t *testing.T) {
	port := servir(t, func(w http.ResponseWriter, r *http.Request) {
		corps, _ := io.ReadAll(r.Body)
		if r.Method != "POST" || r.URL.Path != "/alerte/codex" || r.Header.Get("Authorization") != "Bearer secret" ||
			r.Header.Get("X-TDeck-Fenetre") != "f1" || string(corps) != `{"é":"\n%&"}` {
			t.Errorf("reçu %s %s %v %q", r.Method, r.URL.Path, r.Header, corps)
		}
		fmt.Fprint(w, `{"decision":"allow"}`)
	})
	var s bytes.Buffer
	alerte([]string{"codex"}, strings.NewReader(`{"é":"\n%&"}`), &s, environnement(port))
	if s.String() != `{"decision":"allow"}` {
		t.Fatalf("rendu %q", s.String())
	}
}

func TestAlerteDonneLaReponseParDefaut(t *testing.T) {
	refus := servir(t, func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(401); fmt.Fprint(w, "non") })
	coupe := servir(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Length", "100")
		fmt.Fprint(w, `{"decision":`)
	})
	ailleurs := servir(t, func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/autre", 302) })
	for nom, c := range map[string]struct {
		args []string
		env  func(string) string
	}{
		"hors de TDeck":       {nil, func(string) string { return "" }},
		"app fermée":          {nil, environnement("1")},
		"port absurde":        {nil, environnement("80@exemple.fr")},
		"jeton refusé":        {nil, environnement(refus)},
		"réponse coupée":      {nil, environnement(coupe)},
		"redirection":         {nil, environnement(ailleurs)},
		"option inconnue":     {[]string{"--inconnue", "x"}, environnement(refus)},
		"attente non valable": {[]string{"--attente", "-3"}, environnement(refus)},
	} {
		t.Run(nom, func(t *testing.T) {
			var s bytes.Buffer
			alerte(append([]string{"antigravity", "--defaut", `{"decision":"ask"}`}, c.args...), strings.NewReader("{}"), &s, c.env)
			if s.String() != `{"decision":"ask"}` {
				t.Fatalf("rendu %q", s.String())
			}
		})
	}
}

func TestAlerteRespecteSonAttente(t *testing.T) {
	libre := make(chan struct{})
	port := servir(t, func(http.ResponseWriter, *http.Request) { <-libre })
	defer close(libre)
	jamaisFermee, _ := io.Pipe()
	for nom, entree := range map[string]io.Reader{"app muette": strings.NewReader("{}"), "entrée jamais fermée": jamaisFermee} {
		t.Run(nom, func(t *testing.T) {
			debut := time.Now()
			var s bytes.Buffer
			alerte([]string{"claude", "--attente", "1", "--defaut", "d"}, entree, &s, environnement(port))
			if d := time.Since(debut); s.String() != "d" || d < 900*time.Millisecond || d > 3*time.Second {
				t.Fatalf("rendu %q en %v", s.String(), d)
			}
		})
	}
}

func TestAlerteFinitToujoursParZero(t *testing.T) {
	for _, args := range [][]string{{"alerte"}, {"alerte", "../x"}, {"alerte", "codex", "--attente"}, {"alerte", "codex"}} {
		if c := executer(args, strings.NewReader(""), io.Discard, io.Discard); c != 0 {
			t.Errorf("%v : code %d", args, c)
		}
	}
}

func TestUsage(t *testing.T) {
	for _, args := range [][]string{{}, {"lancer"}, {"autre"}, {"lancer", "claude"}} {
		if c := executer(args, strings.NewReader(""), io.Discard, io.Discard); c != codeUsage {
			t.Errorf("%v : code %d", args, c)
		}
	}
}
