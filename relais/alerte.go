package main

import (
	"bytes"
	"context"
	"io"
	"net"
	"net/http"
	"regexp"
	"strconv"
	"time"
)

const (
	tailleMax     = 16 << 20 // une alerte contient parfois un long texte d'agent
	attenteNormal = 5 * time.Second
	attenteMax    = 2 * time.Hour
	connexionMax  = 2 * time.Second
)

var nomOutil = regexp.MustCompile(`^[a-z][a-z-]{0,30}$`)

type demande struct {
	outil   string
	attente time.Duration
	defaut  string
}

// lireDemande n'utilise pas le paquet flag : il quitte avec le code 2 sur une faute.
func lireDemande(args []string) (demande, bool) {
	d := demande{attente: attenteNormal}
	if len(args) == 0 || !nomOutil.MatchString(args[0]) {
		return d, false
	}
	d.outil = args[0]
	complet := true
	for i := 1; i < len(args); i += 2 {
		if i+1 >= len(args) {
			return d, false
		}
		switch valeur := args[i+1]; args[i] {
		case "--defaut":
			d.defaut = valeur
		case "--attente":
			s, err := strconv.Atoi(valeur)
			if err != nil || s <= 0 || time.Duration(s)*time.Second > attenteMax {
				complet = false
				continue
			}
			d.attente = time.Duration(s) * time.Second
		default:
			complet = false
		}
	}
	return d, complet
}

// alerte écrit soit la réponse complète de l'app, soit la réponse par défaut, jamais un mélange.
func alerte(args []string, entree io.Reader, sortie io.Writer, env func(string) string) {
	d, complet := lireDemande(args)
	reponse, ok := []byte(nil), false
	defer func() {
		if recover() != nil || !ok {
			reponse = []byte(d.defaut)
		}
		_, _ = sortie.Write(reponse)
	}()
	fenetre, port, jeton := env("TDECK_FENETRE"), env("TDECK_PORT"), env("TDECK_JETON")
	if fenetre == "" || jeton == "" || !complet {
		return
	}
	if n, err := strconv.Atoi(port); err != nil || n < 1 || n > 65535 {
		return
	}
	reponse, ok = envoyer(d, fenetre, port, jeton, entree)
}

func envoyer(d demande, fenetre, port, jeton string, entree io.Reader) ([]byte, bool) {
	ctx, fin := context.WithTimeout(context.Background(), d.attente)
	defer fin()

	// La lecture est surveillée : un outil qui ne ferme jamais l'entrée ne bloque pas le relais.
	type lecture struct {
		corps []byte
		err   error
	}
	lu := make(chan lecture, 1)
	go func() {
		corps, err := io.ReadAll(io.LimitReader(entree, tailleMax+1))
		lu <- lecture{corps, err}
	}()
	var corps []byte
	select {
	case l := <-lu:
		if l.err != nil || len(l.corps) > tailleMax {
			return nil, false
		}
		corps = l.corps
	case <-ctx.Done():
		return nil, false
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost,
		"http://127.0.0.1:"+port+"/alerte/"+d.outil, bytes.NewReader(corps))
	if err != nil {
		return nil, false
	}
	req.Header.Set("Authorization", "Bearer "+jeton)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-TDeck-Fenetre", fenetre)

	client := http.Client{
		// Pas de proxy : l'adresse est toujours celle de ce PC. Pas de redirection non plus.
		Transport:     &http.Transport{Proxy: nil, DialContext: (&net.Dialer{Timeout: connexionMax}).DialContext, DisableKeepAlives: true},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	rep, err := client.Do(req)
	if err != nil {
		return nil, false
	}
	defer rep.Body.Close()
	if rep.StatusCode != http.StatusOK {
		return nil, false
	}
	texte, err := io.ReadAll(io.LimitReader(rep.Body, tailleMax+1))
	if err != nil || len(texte) > tailleMax {
		return nil, false
	}
	return texte, true
}
