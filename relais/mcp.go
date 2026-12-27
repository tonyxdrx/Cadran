package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"sync"
)

// mcp relie un outil qui ne sait parler qu'à un programme (Antigravity) aux outils de l'app.
// L'identité de la fenêtre vient de l'environnement : le réglage de l'outil est donc le même pour toutes,
// et ne contient ni port ni jeton. Hors de TDeck, il répond « aucun outil » et ne gêne personne.
func mcp(entree io.Reader, sortie io.Writer, env func(string) string) {
	port, jeton := env("TDECK_PORT"), env("TDECK_JETON")
	dehors := env("TDECK_FENETRE") == "" || port == "" || jeton == ""
	client := http.Client{Transport: &http.Transport{Proxy: nil, DialContext: (&net.Dialer{Timeout: connexionMax}).DialContext}}

	var ecriture sync.Mutex
	ecrire := func(ligne []byte) {
		ecriture.Lock()
		defer ecriture.Unlock()
		_, _ = sortie.Write(append(ligne, '\n'))
	}
	var enCours sync.WaitGroup
	defer enCours.Wait()
	lignes := bufio.NewScanner(entree)
	lignes.Buffer(make([]byte, 0, 64<<10), tailleMax)
	for lignes.Scan() {
		demande := bytes.TrimSpace(lignes.Bytes())
		if len(demande) == 0 {
			continue
		}
		demande = bytes.Clone(demande)
		if dehors {
			if rep := sansApp(demande); rep != nil {
				ecrire(rep)
			}
			continue
		}
		// Une réponse longue ne retient pas les autres demandes.
		enCours.Add(1)
		go func() {
			defer enCours.Done()
			if rep := transmettre(&client, port, jeton, demande); rep != nil {
				ecrire(rep)
			}
		}()
	}
}

func transmettre(client *http.Client, port, jeton string, demande []byte) []byte {
	req, err := http.NewRequest(http.MethodPost, "http://127.0.0.1:"+port+"/mcp", bytes.NewReader(demande))
	if err != nil {
		return enErreur(demande, "TDeck : demande impossible")
	}
	req.Header.Set("Authorization", "Bearer "+jeton)
	req.Header.Set("Content-Type", "application/json")
	rep, err := client.Do(req)
	if err != nil {
		return enErreur(demande, "TDeck ne répond pas")
	}
	defer rep.Body.Close()
	corps, err := io.ReadAll(io.LimitReader(rep.Body, tailleMax))
	if err != nil || (rep.StatusCode != http.StatusOK && rep.StatusCode != http.StatusAccepted) {
		return enErreur(demande, "TDeck a refusé la demande")
	}
	// Une réponse tient sur une ligne : le protocole les sépare ainsi.
	var net bytes.Buffer
	if len(corps) == 0 || json.Compact(&net, corps) != nil {
		return nil
	}
	return net.Bytes()
}

type demandeMcp struct {
	ID     json.RawMessage `json:"id"`
	Method string          `json:"method"`
	Params struct {
		ProtocolVersion string `json:"protocolVersion"`
	} `json:"params"`
}

func reponse(id json.RawMessage, champ string, valeur any) []byte {
	b, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": id, champ: valeur})
	if err != nil {
		return nil
	}
	return b
}

func enErreur(brut []byte, texte string) []byte {
	var d demandeMcp
	if json.Unmarshal(brut, &d) != nil || len(d.ID) == 0 {
		return nil // une notification n'attend pas de réponse
	}
	return reponse(d.ID, "error", map[string]any{"code": -32000, "message": texte})
}

func sansApp(brut []byte) []byte {
	var d demandeMcp
	if json.Unmarshal(brut, &d) != nil || len(d.ID) == 0 {
		return nil
	}
	switch d.Method {
	case "initialize":
		v := d.Params.ProtocolVersion
		if v == "" {
			v = "2025-06-18"
		}
		return reponse(d.ID, "result", map[string]any{"protocolVersion": v, "capabilities": map[string]any{"tools": map[string]any{}}, "serverInfo": map[string]any{"name": "tdeck", "version": version}})
	case "tools/list":
		return reponse(d.ID, "result", map[string]any{"tools": []any{}})
	case "ping":
		return reponse(d.ID, "result", map[string]any{})
	}
	return reponse(d.ID, "error", map[string]any{"code": -32601, "message": "Outils disponibles seulement dans TDeck"})
}
